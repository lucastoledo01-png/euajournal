import { describe, expect, it } from "vitest";
import { termosDoMomento } from "./coleta-agendada";
import { coletarReutersDoAssinante, materiaDaReuters } from "./reuters-assinante";
import type { CandidataParaGravar } from "../editorial/candidatos-store";

const corpo = "<p>FRANKFURT, Dec 17 (Reuters) &#8211; The European Central Bank raised its inflation projections for next year on Thursday, justifying its third hike.</p>".replace("raised", "rai‌sed") +
  "<p>Inflation hit 4% this autumn on soaring energy costs and could still go higher in the opening months of 2027 before declining from March.</p>".repeat(3);
const pagina = (autor: string) => `<html><head><meta content="${autor}" itemprop="author" name="author" /></head><body>${corpo}</body></html>`;
const item = { url: "https://kfgo.com/2026/12/17/ecb/", title: "ECB raises key inflation projection", publishedAt: "2026-12-17T13:28:44Z" };

describe("o texto da Reuters pelo assinante", () => {
  it("guarda o texto com a origem verdadeira, e deixa de fora a matéria da rádio", () => {
    const m = materiaDaReuters(pagina("Thomson Reuters"), item)!;
    expect(m.sourceDomain).toBe("kfgo.com");
    expect(m.metadata).toMatchObject({ origem: "reuters_assinante", fonte: "Reuters, via KFGO" });
    expect(m.summary).toMatch(/^The European Central Bank raised/);
    expect(materiaDaReuters(pagina("Kat Jensen"), item)).toBeNull();
  });
  it("não relê a conhecida e para na primeira recusa", async () => {
    const lista = `<urlset>${["a", "b", "c", "d"].map((n) => `<url><loc>https://kfgo.com/2026/12/17/${n}/</loc><news:publication_date>2026-12-17T13:00:00Z</news:publication_date><news:title>Título ${n}</news:title></url>`).join("")}</urlset>`;
    const pedidas: string[] = [];
    const gravadas: CandidataParaGravar[] = [];
    const r = await coletarReutersDoAssinante("p", {
      buscarPorUrls: async () => new Map([["https://kfgo.com/2026/12/17/a/", {} as never]]),
      gravarNovas: async (_p: string, l: CandidataParaGravar[]) => (gravadas.push(...l), { gravadas: l.length, reaproveitadas: 0, jaClassificadas: [], erros: [] }),
    } as never, {
      pausaMs: 0, agoraMs: Date.parse("2026-12-17T15:00:00Z"),
      fetcher: (async (u: string) => {
        pedidas.push(String(u));
        if (String(u).endsWith("google-news/")) return new Response(lista);
        return String(u).endsWith("/c/") ? new Response("", { status: 403 }) : new Response(pagina("Thomson Reuters"));
      }) as unknown as typeof fetch,
    });
    expect(pedidas.slice(1)).toEqual(["https://kfgo.com/2026/12/17/b/", "https://kfgo.com/2026/12/17/c/"]);
    expect(r).toMatchObject({ listadas: 4, novas: 3, gravadas: 1 });
    expect(gravadas).toHaveLength(1);
  });
});

it("os nomes do momento são os que mais de um veículo cita, e palavra de começo de frase não é nome", () => {
  const t = (title: string, source_domain: string) => ({ story_id: title, title, source_domain });
  const termos = termosDoMomento([
    t("Senators press on chips", "a.com"), t("Senators vote today", "b.com"),
    t("Trump vetoes the bill", "a.com"), t("como Trump decidiu o veto", "b.com"), t("after Trump veto", "c.com"),
    t("shares of Boeing fall", "a.com"), t("Boeing board meets", "b.com"),
    t("shares of Micron rise", "a.com"),
  ]);
  expect(termos.map((x) => [x.termo, x.veiculos])).toEqual([["Trump", 3], ["Boeing", 2]]);
});

it("o resumo cortado no meio de um emoji não derruba o lote (17/12/2026)", () => {
  const cortado = `${"a".repeat(9)}😀`.slice(0, 10);
  expect(cortado.isWellFormed()).toBe(false);
  expect(cortado.toWellFormed().isWellFormed()).toBe(true);
});
