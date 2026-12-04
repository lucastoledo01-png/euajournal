import { describe, expect, it } from "vitest";
import { enderecoDaFonte } from "./contexto-de-producao";

describe("o endereço da fonte da matéria", () => {
  it("usa o link com esquema, e nunca a chave canônica sem https (02/12/2026)", () => {
    expect(
      enderecoDaFonte({
        url: "https://political.org/2026/11/30/trump-says/",
        canonicalUrl: "political.org/2026/11/30/trump-says",
      }),
    ).toBe("https://political.org/2026/11/30/trump-says/");
  });

  it("troca o agregador pelo endereço que o pacote factual resolveu", () => {
    expect(
      enderecoDaFonte({
        url: "https://news.google.com/rss/articles/CBMi",
        canonicalUrl: "news.google.com/rss/articles/CBMi",
        factualPackage: { source_urls: ["https://www.cnbc.com/2026/12/01/x.html"] },
      }),
    ).toBe("https://www.cnbc.com/2026/12/01/x.html");
  });

  it("sem link nenhum, põe o esquema na chave canônica", () => {
    expect(enderecoDaFonte({ url: "", canonicalUrl: "axios.com/2026/12/01/x" })).toBe("https://axios.com/2026/12/01/x");
  });
});
