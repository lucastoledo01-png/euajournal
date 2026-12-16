import { describe, expect, it } from "vitest";
import { dataDoReel } from "@/lib/server/social/reels/trabalho";
import { contarCarrosseisVivos } from "./deps";

/* 16/12/2026: os posts do plano de 17/12 foram levados para o dia 16, e o dia 17 travou no teto. */
describe("o post que mudou de dia", () => {
  const linha = (story_id: string, edition_date: string, status = "draft", error_message: string | null = null) => ({ story_id, edition_date, status, error_message });
  it("não ocupa a vaga do dia que deixou, e o cancelado também não", () => {
    const linhas = [linha("a", "2026-12-16", "published"), linha("b", "2026-12-17", "cancelled"), linha("c", "2026-12-17", "draft", "CANCELADO: velho"), linha("d", "2026-12-17")];
    expect(contarCarrosseisVivos(linhas, ["a", "b", "c", "d"], "2026-12-17")).toBe(1);
  });
  it("a pauta que ainda não virou post conta", () => {
    expect(contarCarrosseisVivos([], ["a", "b"], "2026-12-17")).toBe(2);
  });
});

describe("a data do Reel", () => {
  it("é a do plano que o escolheu, e hoje quando ela falta ou passou", () => {
    expect(dataDoReel({ metricas: { data_do_plano: "2026-12-17" } }, "2026-12-16")).toBe("2026-12-17");
    expect(dataDoReel({ metricas: {} }, "2026-12-16")).toBe("2026-12-16");
    expect(dataDoReel({ metricas: { data_do_plano: "2026-12-10" } }, "2026-12-16")).toBe("2026-12-16");
    expect(dataDoReel({ metricas: { data_do_plano: "amanhã" } }, "2026-12-16")).toBe("2026-12-16");
  });
});
