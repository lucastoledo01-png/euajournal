import { describe, expect, it, vi } from "vitest";
import { collectFromSource } from "./collector";
import { linksDaLista } from "./lista-de-noticias";

const YAHOO = `
  <a data-x="1" href="https://tech.yahoo.com/phones/breaking-news/article/apple-settlement-170808297.html" class="y">Apple</a>
  <a class="z" href="https://tech.yahoo.com/phones/breaking-news/article/apple-settlement-170808297.html?fr=x">Apple</a>
  <a href="https://tech.yahoo.com/deals/breaking-news/article/cyber-monday-211305041.html">oferta</a>
  <a href="https://tech.yahoo.com/streaming/deals/breaking-news/article/streaming-110008162.html">oferta</a>
  <a href="https://tech.yahoo.com/phones/article/best-phones-1.html">lista</a>
  <a href="https://tech.yahoo.com/phones/breaking-news/article/the-best-phones-of-2026-1.html">lista</a>`;
const BT = `
  <a href="/imigracao/ice-prende-quase-15-mil-imigrantes-no-tennessee">ICE</a>
  <a href="/politica/maura-healey-cobra-devolucao-de-us-15-bilhao">Healey</a>
  <a href="/business/empresa-brasileira-abre-loja-em-boston">promo</a>
  <a href="/politica-privacidade">x</a>`;

describe("lista de notícias de site sem feed", () => {
  it("no Yahoo Tech só a notícia entra, sem oferta nem lista de melhores", () => {
    expect(linksDaLista(YAHOO, "https://tech.yahoo.com/")).toEqual(["https://tech.yahoo.com/phones/breaking-news/article/apple-settlement-170808297.html"]);
  });

  it("no Brazilian Times só a seção da fonte entra", () => {
    expect(linksDaLista(BT, "https://braziliantimes.com/categoria/imigracao")).toEqual(["https://braziliantimes.com/imigracao/ice-prende-quase-15-mil-imigrantes-no-tennessee"]);
    expect(linksDaLista(BT, "https://braziliantimes.com/categoria/politica")).toEqual(["https://braziliantimes.com/politica/maura-healey-cobra-devolucao-de-us-15-bilhao"]);
  });

  it("site sem regra não devolve nada", () => {
    expect(linksDaLista(BT, "https://exemplo.com/categoria/imigracao")).toEqual([]);
  });

  it("a fonte html vira candidata com a data da página, e a sem data fica de fora", async () => {
    const paginas: Record<string, string> = {
      "https://braziliantimes.com/categoria/imigracao": `<a href="/imigracao/ice-prende-quase-15-mil-imigrantes">a</a><a href="/imigracao/noticia-sem-data-nenhuma-aqui">b</a><a href="/imigracao/noticia-que-nao-abre-hoje">c</a>`,
      "https://braziliantimes.com/imigracao/ice-prende-quase-15-mil-imigrantes": `<meta property="og:title" content="ICE &amp; Tennessee"/><meta property="og:description" content="Resumo d&#x27;hoje"/><script>{"datePublished":"2026-12-16T13:01:33.120Z"}</script>`,
      "https://braziliantimes.com/imigracao/noticia-sem-data-nenhuma-aqui": `<meta property="og:title" content="Sem data"/>`,
    };
    const fetcher = vi.fn(async (u: string | URL | Request) => {
      const corpo = paginas[String(u)];
      return new Response(corpo ?? "", { status: corpo ? 200 : 404, headers: { "content-type": "text/html; charset=utf-8" } });
    });
    const r = await collectFromSource(
      { id: "bt", name: "Brazilian Times", companyName: "Brazilian Times", type: "html", url: "https://braziliantimes.com/categoria/imigracao", enabled: true, priority: 2, category: "imigracao" } as never,
      fetcher as unknown as typeof fetch,
    );
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ title: "ICE & Tennessee", description: "Resumo d'hoje", published_at: "2026-12-16T13:01:33.120Z", url: "https://braziliantimes.com/imigracao/ice-prende-quase-15-mil-imigrantes" });
  });
});
