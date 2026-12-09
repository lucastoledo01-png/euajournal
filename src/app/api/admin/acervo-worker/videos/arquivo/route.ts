import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { requireColetorOrAdmin } from "@/lib/server/api-auth";
import { subirArquivoComMotivo } from "@/lib/server/social/instagram/armazenamento";
/** O bucket dos Reels (`social/reels/trabalho.ts`); sem importar o trabalho inteiro na rota. */
const BUCKET_DOS_REELS = "reels";

export const dynamic = "force-dynamic";

/** O clip da C-SPAN tem de 30 s a uns 5 min; acima disso não é clip, e o arquivo pesa. */
const MEGAS_MAXIMOS = 80;
const SEGUNDOS_MAXIMOS = 360;

/**
 * O vídeo que só baixa pelo navegador (09/12/2026, C-SPAN): o CDN responde 403
 * a quem pede de fora do player, então o worker na VPS não conseguiria baixar.
 * O coletor baixa no Chrome de quem produz o dia o vídeo e o áudio, que a
 * C-SPAN serve separados (CMAF), e sobe os dois aqui. A rota junta com o
 * ffmpeg, sem recodificar, guarda o MP4 no bucket dos Reels e devolve o
 * endereço, que o coletor manda depois em `/videos` como qualquer vídeo de site.
 *
 * Formulário: `chave` (o id do clip), `video` (arquivo) e `audio` (arquivo, opcional).
 */
export async function POST(req: NextRequest) {
  const negado = await requireColetorOrAdmin(req);
  if (negado) return negado;
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ ok: false, motivo: "formulário inválido" }, { status: 400 });
  }
  const chave = String(form.get("chave") ?? "");
  const video = form.get("video");
  const audio = form.get("audio");
  if (!/^[a-z0-9-]{3,60}$/.test(chave)) return NextResponse.json({ ok: false, motivo: "chave inválida" }, { status: 400 });
  if (!(video instanceof File) || !video.size) return NextResponse.json({ ok: false, motivo: "sem vídeo" }, { status: 400 });
  const total = video.size + (audio instanceof File ? audio.size : 0);
  if (total > MEGAS_MAXIMOS * 1024 * 1024) return NextResponse.json({ ok: false, motivo: `arquivo acima de ${MEGAS_MAXIMOS} MB` }, { status: 413 });

  const dir = mkdtempSync(path.join(tmpdir(), "clip-"));
  try {
    const v = path.join(dir, "v.mp4");
    writeFileSync(v, Buffer.from(await video.arrayBuffer()));
    const entradas = ["-i", v];
    const mapas = ["-map", "0:v:0"];
    if (audio instanceof File && audio.size) {
      const a = path.join(dir, "a.mp4");
      writeFileSync(a, Buffer.from(await audio.arrayBuffer()));
      entradas.push("-i", a);
      mapas.push("-map", "1:a:0");
    } else {
      mapas.push("-map", "0:a:0?");
    }
    const saida = path.join(dir, "clip.mp4");
    try {
      execFileSync("ffmpeg", ["-v", "error", "-y", ...entradas, ...mapas, "-c", "copy", "-movflags", "+faststart", saida], { stdio: "pipe", timeout: 120_000 });
    } catch (e) {
      const texto = e instanceof Error && "stderr" in e ? String((e as { stderr?: Buffer }).stderr ?? "") : String(e);
      return NextResponse.json({ ok: false, motivo: `o ffmpeg não juntou o vídeo: ${texto.slice(0, 300)}` }, { status: 422 });
    }
    const segundos = Number(
      execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", saida], { stdio: "pipe" }).toString().trim(),
    );
    if (!Number.isFinite(segundos) || segundos <= 0) return NextResponse.json({ ok: false, motivo: "vídeo sem duração" }, { status: 422 });
    if (segundos > SEGUNDOS_MAXIMOS) return NextResponse.json({ ok: false, motivo: `vídeo de ${Math.round(segundos)} s, acima de ${SEGUNDOS_MAXIMOS}` }, { status: 422 });
    const r = await subirArquivoComMotivo(readFileSync(saida), `sites/${chave}.mp4`, "video/mp4", BUCKET_DOS_REELS);
    if ("erro" in r) return NextResponse.json({ ok: false, motivo: `o Storage recusou: ${r.erro}` }, { status: 502 });
    return NextResponse.json({ ok: true, video_url: r.url, segundos: Math.round(segundos * 10) / 10 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
