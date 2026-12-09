import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

/**
 * O carrossel montado como Reel (09/12/2026, decisão do dono depois da análise
 * do perfil): 80% do Instagram passa a ser Reel, e o post de notícia em "reel"
 * é o MESMO carrossel (capa com o protagonista, passos com foto, fechamento)
 * em vídeo vertical, SEM música. O Reel de foto com trilha saiu de vez.
 *
 * Cada tela 3:4 (1080x1440) fica inteira no centro do 9:16, por cima dela
 * mesma ampliada e desfocada, com um zoom lento para não parecer imagem parada.
 * A capa fica menos tempo que o miolo, que tem texto para ler; o fechamento é
 * o convite da newsletter. Entre as telas, um corte suave.
 *
 * O áudio é uma faixa muda: o Instagram aceita vídeo sem som, mas alguns
 * reprodutores tratam MP4 sem faixa de áudio como arquivo quebrado.
 */

export const LARGURA = 1080;
export const ALTURA = 1920;
const FPS = 30;
export const SEGUNDOS_DA_CAPA = 3;
export const SEGUNDOS_DO_MIOLO = 5;
export const SEGUNDOS_DO_FECHAMENTO = 3;
export const TRANSICAO_S = 0.35;
export const TETO_DO_VIDEO = 9.5 * 1024 * 1024;

/** Pura: quanto tempo cada tela fica na tela, na ordem do carrossel. */
export function duracoesDasTelas(telas: number): number[] {
  if (telas <= 0) return [];
  if (telas === 1) return [SEGUNDOS_DA_CAPA + 2];
  return Array.from({ length: telas }, (_, i) =>
    i === 0 ? SEGUNDOS_DA_CAPA : i === telas - 1 ? SEGUNDOS_DO_FECHAMENTO : SEGUNDOS_DO_MIOLO,
  );
}

/** Pura: a duração do vídeo, com as transições sobrepostas. */
export function duracaoTotal(duracoes: number[]): number {
  if (duracoes.length === 0) return 0;
  return duracoes.reduce((a, b) => a + b, 0) - (duracoes.length - 1) * TRANSICAO_S;
}

/** Pura: o filtro do ffmpeg que monta as telas em 9:16 com zoom e as encadeia. */
export function filtroDasTelas(duracoes: number[]): string {
  const partes: string[] = [];
  duracoes.forEach((d, i) => {
    const quadros = Math.round(d * FPS);
    partes.push(
      `[${i}:v]split=2[f${i}][b${i}];` +
        `[b${i}]scale=${LARGURA}:${ALTURA}:force_original_aspect_ratio=increase,crop=${LARGURA}:${ALTURA},boxblur=28:2,eq=brightness=-0.12[bb${i}];` +
        `[f${i}]scale=${LARGURA}:-2[ff${i}];` +
        `[bb${i}][ff${i}]overlay=(W-w)/2:(H-h)/2,` +
        `zoompan=z='min(1+0.0006*on,1.04)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${quadros}:s=${LARGURA}x${ALTURA}:fps=${FPS},` +
        `trim=duration=${d},setpts=PTS-STARTPTS,scale=out_range=tv,format=yuv420p[t${i}]`,
    );
  });
  if (duracoes.length === 1) {
    partes.push(`[t0]null[v]`);
    return partes.join(";");
  }
  let anterior = "t0";
  let acumulado = duracoes[0];
  for (let i = 1; i < duracoes.length; i++) {
    const saida = i === duracoes.length - 1 ? "v" : `x${i}`;
    const offset = (acumulado - TRANSICAO_S).toFixed(3);
    partes.push(`[${anterior}][t${i}]xfade=transition=fade:duration=${TRANSICAO_S}:offset=${offset}[${saida}]`);
    anterior = saida;
    acumulado = acumulado - TRANSICAO_S + duracoes[i];
  }
  return partes.join(";");
}

export type ReelDoCarrossel = { video: Buffer; quadro: Buffer; segundos: number };

/** Monta o Reel a partir das telas do carrossel (JPEG ou PNG). Precisa de ffmpeg no PATH (ou `FFMPEG_PATH`). */
export async function renderizarReelDoCarrossel(telas: Buffer[], opcoes?: { ffmpeg?: string }): Promise<ReelDoCarrossel> {
  if (telas.length === 0) throw new Error("o carrossel não tem telas para virar Reel");
  const ffmpeg = opcoes?.ffmpeg ?? process.env.FFMPEG_PATH?.trim() ?? "ffmpeg";
  const duracoes = duracoesDasTelas(telas.length);
  const total = duracaoTotal(duracoes);
  const pasta = mkdtempSync(path.join(os.tmpdir(), "reel-do-carrossel-"));
  try {
    const entradas: string[] = [];
    telas.forEach((t, i) => {
      const arq = path.join(pasta, `tela-${String(i).padStart(2, "0")}.img`);
      writeFileSync(arq, t);
      // Uma imagem só por tela: o zoompan gera os quadros dela (com -loop, geraria d quadros por quadro).
      entradas.push("-i", arq);
    });
    const saida = path.join(pasta, "reel.mp4");
    const capa = path.join(pasta, "capa.jpg");
    await exec(
      ffmpeg,
      [
        "-v", "error", "-y",
        ...entradas,
        "-f", "lavfi", "-t", total.toFixed(3), "-i", "anullsrc=r=44100:cl=stereo",
        "-filter_complex", filtroDasTelas(duracoes),
        "-map", "[v]", "-map", `${telas.length}:a`,
        "-t", total.toFixed(3),
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "21", "-preset", "veryfast", "-profile:v", "high", "-r", String(FPS),
        "-c:a", "aac", "-b:a", "64k", "-movflags", "+faststart",
        saida,
      ],
      { timeout: 300_000, maxBuffer: 8 * 1024 * 1024 },
    );
    await exec(ffmpeg, ["-v", "error", "-y", "-ss", "0.5", "-i", saida, "-frames:v", "1", "-q:v", "3", capa], { timeout: 60_000 });
    const video = readFileSync(saida);
    if (video.byteLength > TETO_DO_VIDEO) {
      throw new Error(`o Reel saiu com ${(video.byteLength / 1024 / 1024).toFixed(1)} MB, acima do limite do bucket`);
    }
    return { video, quadro: readFileSync(capa), segundos: total };
  } finally {
    rmSync(pasta, { recursive: true, force: true });
  }
}

export type ArtefatoDoReelDoCarrossel = {
  url: string;
  path: string;
  filename: string;
  mime: string;
  sha256: string;
  bytes: number;
  largura: number;
  altura: number;
  otimizado: boolean;
};

/** O que a linha do post guarda (`content_json.reel_do_carrossel`): a troca de foto e a refação montam o vídeo de novo. */
export type RegistroDoReelDoCarrossel = { telas: number; segundos: number };

/**
 * Desenha as telas do carrossel, monta o Reel e sobe o MP4 no bucket dos
 * Reels, com o hash no nome: a versão refeita é outro arquivo, nunca o mesmo
 * sobrescrito. As telas são as do carrossel de sempre (`renderizarCapas`).
 */
export async function congelarReelDoCarrossel(e: {
  entradas: import("./arte").EntradaDaCapa[];
  /** A pasta no bucket, sem barra no fim. */
  pasta: string;
  subir: (buffer: Buffer, caminho: string, mime: string) => Promise<string | null>;
  renderizarTelas?: (entradas: import("./arte").EntradaDaCapa[]) => Promise<Buffer[]>;
  renderizar?: typeof renderizarReelDoCarrossel;
}): Promise<{ ok: true; artefato: ArtefatoDoReelDoCarrossel; quadro: Buffer; telas: Buffer[]; registro: RegistroDoReelDoCarrossel } | { ok: false; motivo: string }> {
  let telas: Buffer[];
  try {
    telas = e.renderizarTelas
      ? await e.renderizarTelas(e.entradas)
      : (await (await import("./arte")).renderizarCapas(e.entradas)).map((a) => a.jpegPublicavel);
  } catch (erro) {
    return { ok: false, motivo: `as telas não renderizaram: ${erro instanceof Error ? erro.message : String(erro)}` };
  }
  if (telas.length !== e.entradas.length) return { ok: false, motivo: `o render devolveu ${telas.length} de ${e.entradas.length} telas` };
  let reel: ReelDoCarrossel;
  try {
    reel = await (e.renderizar ?? renderizarReelDoCarrossel)(telas);
  } catch (erro) {
    return { ok: false, motivo: `o Reel não fechou: ${erro instanceof Error ? erro.message : String(erro)}` };
  }
  const { createHash } = await import("node:crypto");
  const sha256 = createHash("sha256").update(reel.video).digest("hex");
  const filename = `reel-${sha256.slice(0, 12)}.mp4`;
  const caminho = `${e.pasta}/${filename}`;
  let url: string | null;
  try {
    url = await e.subir(reel.video, caminho, "video/mp4");
  } catch (erro) {
    return { ok: false, motivo: `o Storage recusou o Reel em ${caminho}: ${erro instanceof Error ? erro.message : String(erro)}` };
  }
  if (!url) return { ok: false, motivo: `o Storage recusou o Reel em ${caminho}` };
  return {
    ok: true,
    artefato: { url, path: caminho, filename, mime: "video/mp4", sha256, bytes: reel.video.byteLength, largura: LARGURA, altura: ALTURA, otimizado: false },
    quadro: reel.quadro,
    telas,
    registro: { telas: telas.length, segundos: Math.round(reel.segundos * 10) / 10 },
  };
}
