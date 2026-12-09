import { readFileSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { argsDeCookies, conteudoDosCookies } from "./cookies-do-youtube";

const NETSCAPE = "# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tSID\tvalor";

describe("os cookies do YouTube para o yt-dlp", () => {
  it("sem a variável, nenhum argumento", () => {
    expect(argsDeCookies({})).toEqual([]);
  });

  it("aceita o arquivo cru ou em base64, e recusa lixo", () => {
    expect(conteudoDosCookies(NETSCAPE)).toContain("SID");
    expect(conteudoDosCookies(Buffer.from(NETSCAPE).toString("base64"))).toContain("SID");
    expect(conteudoDosCookies("abc")).toBeNull();
  });

  it("grava o arquivo só para o dono e passa --cookies", () => {
    const args = argsDeCookies({ YTDLP_COOKIES: Buffer.from(NETSCAPE).toString("base64") });
    expect(args[0]).toBe("--cookies");
    expect(readFileSync(args[1], "utf8")).toContain("SID");
    expect(statSync(args[1]).mode & 0o777).toBe(0o600);
  });
});
