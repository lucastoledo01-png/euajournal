import { describe, expect, it } from "vitest";
import { pesoDaFontePrioritaria } from "./fontes-prioritarias";
import { preFiltrar } from "./triagem";

const LISTA = ["bloomberg.com", "reuters.com", "notjournal.com.br"];

describe("a ordem das fontes prioritárias (07/12/2026)", () => {
  it("a primeira da lista vale mais, subdomínio incluso, e quem está fora vale zero", () => {
    expect(pesoDaFontePrioritaria("www.bloomberg.com", LISTA)).toBe(3);
    expect(pesoDaFontePrioritaria("reuters.com", LISTA)).toBe(2);
    expect(pesoDaFontePrioritaria("notjournal.com.br", LISTA)).toBe(1);
    expect(pesoDaFontePrioritaria("g1.globo.com", LISTA)).toBe(0);
    expect(pesoDaFontePrioritaria(null, LISTA)).toBe(0);
  });

  it("na triagem, a Bloomberg vem antes do Not Journal, mesmo mais velha", () => {
    const agoraMs = Date.parse("2026-12-07T18:00:00Z");
    const c = (url: string, dominio: string, hora: string, title: string) => ({
      url,
      title,
      sourceDomain: dominio,
      publishedAt: `2026-12-07T${hora}:00Z`,
    });
    const lista = preFiltrar(
      [
        c("https://notjournal.com.br/a", "notjournal.com.br", "17:00", "Not Journal conta o fato"),
        c("https://www.bloomberg.com/b", "www.bloomberg.com", "09:00", "Bloomberg conta outro fato"),
        c("https://g1.globo.com/c", "g1.globo.com", "17:30", "G1 conta um terceiro fato"),
      ] as never,
      new Set(),
      { agoraMs, prioritaria: (d) => pesoDaFontePrioritaria(d, LISTA) },
    );
    expect(lista.map((x) => x.sourceDomain)).toEqual(["www.bloomberg.com", "notjournal.com.br", "g1.globo.com"]);
  });
});
