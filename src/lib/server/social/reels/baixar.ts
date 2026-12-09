import { execFileSync } from "node:child_process";
import { argsDeCookies } from "./cookies-do-youtube";
import { copyFileSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { medidasDoVideo } from "./corte";
import type { FonteDoReel } from "./gravar";

/**
 * Baixar o vídeo escolhido e deixá-lo no tamanho do Reel (28/10/2026).
 *
 * Instagram: a Business Discovery entrega o arquivo (`media_url`), e o download
 * é um fetch. YouTube e link colado: o yt-dlp, que existe no contêiner do
 * worker (`Dockerfile.worker`). Arquivo local (`file://`) serve para ensaio.
 *
 * Depois, o ffmpeg corta nos primeiros `segundos` (60 por padrão): o Reel tem
 * teto de 90 s e o que segura a pessoa é o começo.
 */

export type VideoBaixado = { arquivo: string; largura: number; altura: number; segundos: number };

export async function baixarVideo(
  origem: { fonte: FonteDoReel; urlVideo: string | null; permalink: string | null },
  pasta: string,
  opcoes: { segundos?: number; fetcher?: typeof fetch; crf?: number } = {},
): Promise<VideoBaixado> {
  const bruto = path.join(pasta, "origem.mp4");
  const url = origem.urlVideo || origem.permalink || "";
  if (!url) throw new Error("o candidato não tem endereço de vídeo");

  if (url.startsWith("file://") || url.startsWith("/")) {
    const local = url.replace(/^file:\/\//, "");
    if (!existsSync(local)) throw new Error(`arquivo local não existe: ${local}`);
    copyFileSync(local, bruto);
  } else if (/^https:\/\/[^?#]+\.(m3u8|mp4)(\?|#|$)/i.test(url)) {
    /*
     * O vídeo do site da Reuters e da Bloomberg (09/12/2026): o coletor manda
     * o endereço do HLS ou do MP4, e o ffmpeg baixa direto, sem yt-dlp. Sem
     * "-map": a escolha padrão do ffmpeg é a variante de maior resolução; com
     * "-map 0:v:0" ele pegava a primeira da lista, 320x180 na Reuters.
     */
    execFileSync(
      "ffmpeg",
      ["-v", "error", "-y", "-i", url, "-t", String((opcoes.segundos ?? 60) + 5), "-sn", "-c", "copy", bruto],
      { stdio: "pipe", timeout: 300_000 },
    );
  } else if (origem.fonte === "instagram" && origem.urlVideo) {
    const resposta = await (opcoes.fetcher ?? fetch)(origem.urlVideo, { signal: AbortSignal.timeout(120_000) });
    if (!resposta.ok) throw new Error(`o Instagram recusou o download do vídeo (${resposta.status}); o link expira, rode a descoberta de novo`);
    writeFileSync(bruto, Buffer.from(await resposta.arrayBuffer()));
  } else {
    /*
     * MP4 até 1080p e 200 MB. A versão do yt-dlp é a do `Dockerfile.worker`, e
     * precisa acompanhar o YouTube. O YouTube exige um interpretador de JS para
     * liberar os formatos; o node do contêiner serve (`--js-runtimes node`).
     */
    execFileSync(
      "yt-dlp",
      [
        "--no-playlist", "--no-progress", "--max-filesize", "200M",
        "--js-runtimes", "node",
        ...argsDeCookies(),
        "-f", "bv*[ext=mp4][height<=1080]+ba[ext=m4a]/b[ext=mp4][height<=1080]/b",
        "--merge-output-format", "mp4",
        "-o", path.join(pasta, "yt.%(ext)s"),
        url,
      ],
      { stdio: "pipe", timeout: 300_000 },
    );
    const baixado = readdirSync(pasta).find((f) => f.startsWith("yt."));
    if (!baixado) throw new Error("o yt-dlp terminou sem arquivo");
    copyFileSync(path.join(pasta, baixado), bruto);
  }

  const cortado = path.join(pasta, "video.mp4");
  const limite = opcoes.segundos ?? 60;
  const duracao = Math.min(limite, medidasDoVideo(bruto).segundos || limite);
  execFileSync("ffmpeg", [
    "-v", "error", "-y", "-i", bruto, "-t", String(limite),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", String(opcoes.crf ?? 18),
    ...tetoDeBitrate(duracao),
    "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", cortado,
  ]);
  return { arquivo: cortado, ...medidasDoVideo(cortado) };
}

/*
 * O Storage recusa arquivo grande (09/12/2026: os 240 s em 1080p do "Market
 * Talk" da Reuters). O teto de bitrate sai da duração, para o arquivo ficar
 * abaixo de MEGAS_DO_ARQUIVO: vídeo curto segue com 4 Mbps, o longo desce, e
 * a resolução não muda, porque o corte do Reel amplia o pedaço do quadro.
 */
export const MEGAS_DO_ARQUIVO = 45;
export function tetoDeBitrate(segundos: number): string[] {
  const totalKbps = Math.floor((MEGAS_DO_ARQUIVO * 8 * 1000) / Math.max(1, segundos));
  const video = Math.max(600, Math.min(4000, totalKbps - 160));
  return ["-maxrate", `${video}k`, "-bufsize", `${video * 2}k`];
}
