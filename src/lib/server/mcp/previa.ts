/*
 * A prévia que vai ao Claude como imagem (09/12/2026).
 *
 * A tarefa `escolher_foto` de 09/12 trazia 8 candidatas, quatro do acervo
 * worker (1,3 MB cada) e quatro da Casa Branca (2,4 a 3,8 MB), embutidas
 * inteiras: a resposta do `proxima_tarefa` passou de 16 MB e o Claude Desktop
 * recusou ler, travando o dia na primeira tarefa. O Claude só precisa VER a
 * foto para escolher; o arquivo original continua sendo o que a plataforma
 * grava e publica.
 */
export type ImagemDaPrevia = { mime: string; base64: string };

/** Lado maior da prévia, em pixels. */
export const LADO_DA_PREVIA = 1280;

/** Abaixo disto a imagem passa como veio quando o sharp não a abre. */
const TETO_SEM_REDUCAO = 1_500_000;

export async function previaParaOClaude(buffer: Buffer, mime: string): Promise<ImagemDaPrevia | null> {
  try {
    const sharp = (await import("sharp")).default;
    const saida = await sharp(buffer)
      .rotate()
      .resize({ width: LADO_DA_PREVIA, height: LADO_DA_PREVIA, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 78 })
      .toBuffer();
    return { mime: "image/jpeg", base64: saida.toString("base64") };
  } catch {
    return buffer.byteLength <= TETO_SEM_REDUCAO ? { mime, base64: buffer.toString("base64") } : null;
  }
}
