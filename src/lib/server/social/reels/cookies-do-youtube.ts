import { chmodSync, existsSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/*
 * O YouTube bloqueia o IP do servidor (09/12/2026: "Sign in to confirm you're
 * not a bot" em todo Reel de canal desde 30/11). Com os cookies de uma conta
 * do YouTube, o yt-dlp passa. A conta deve ser secundária: o YouTube pode
 * marcar a conta usada por robô.
 *
 * YTDLP_COOKIES leva o arquivo cookies.txt (formato Netscape), cru ou em
 * base64. O arquivo é escrito uma vez por processo, só legível pelo dono.
 */
let caminhoGravado: string | null = null;

export function conteudoDosCookies(valor: string): string | null {
  const v = valor.trim();
  if (!v) return null;
  if (v.includes("\t") || v.startsWith("# ")) return v.endsWith("\n") ? v : `${v}\n`;
  try {
    const texto = Buffer.from(v, "base64").toString("utf8");
    return texto.includes("\t") ? (texto.endsWith("\n") ? texto : `${texto}\n`) : null;
  } catch {
    return null;
  }
}

/** Os argumentos do yt-dlp para usar os cookies, ou nada quando não há cookies configurados. */
export function argsDeCookies(env: Record<string, string | undefined> = process.env): string[] {
  const conteudo = conteudoDosCookies(env.YTDLP_COOKIES ?? "");
  if (!conteudo) return [];
  if (!caminhoGravado || !existsSync(caminhoGravado)) {
    caminhoGravado = path.join(os.tmpdir(), `yt-cookies-${process.pid}.txt`);
    writeFileSync(caminhoGravado, conteudo, { mode: 0o600 });
    chmodSync(caminhoGravado, 0o600);
  }
  return ["--cookies", caminhoGravado];
}
