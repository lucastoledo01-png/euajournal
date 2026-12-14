import { describe, expect, it } from "vitest";
import { preFiltrar, type Coletada } from "./triagem";

const agora = Date.parse("2026-12-14T20:00:00Z");
const c = (id: string, dominio: string, titulo: string): Coletada => ({
  storyId: id, url: `https://${dominio}/${id}`, title: titulo, summary: "", sourceDomain: dominio, status: "collected", publishedAt: "2026-12-14T18:00:00Z",
});

/* 14/12/2026: as fontes dos sete territórios eram coletadas e cortadas pelo teto. */
describe("a triagem alterna as fontes", () => {
  it("a notícia única de uma fonte nova entra antes da décima versão do assunto quente", () => {
    const quentes = Array.from({ length: 10 }, (_, i) => c(`q${i}`, "cnnbrasil.com.br", `Trump reune lideres no G20 em Miami versao numero ${i} hoje`));
    const lista = [...quentes, c("pipoca", "pipocamoderna.com.br", "Bilheteria recorde do novo filme da Marvel nos Estados Unidos")];
    const calor = (x: { storyId: string }) => (x.storyId.startsWith("q") ? 10 : 0);
    const saida = preFiltrar(lista, new Set(), { agoraMs: agora, teto: 3, calor });
    expect(saida.map((x) => x.storyId)).toContain("pipoca");
  });
});
