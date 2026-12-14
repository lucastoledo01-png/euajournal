import { describe, expect, it } from "vitest";
import { escolherComPrioridade } from "./descoberta";

const v = (id: string, canal: string, prioritario = false) => ({
  id,
  metricas: { canal: { id: canal, nome: canal, idioma: "en", credito: canal, ...(prioritario ? { prioritario: true } : {}) } },
});

/* 14/12/2026: os canais dos sete territórios achavam vídeo e não entravam na rodada. */
describe("a rodada de vídeos alterna os canais", () => {
  it("o melhor vídeo da ESPN entra antes do quarto da Fox", () => {
    const ordenados = [v("f1", "fox"), v("f2", "fox"), v("f3", "fox"), v("f4", "fox"), v("e1", "espn")];
    expect(escolherComPrioridade(ordenados, 2).map((x) => x.id)).toEqual(["f1", "e1"]);
  });
  it("o prioritário continua com a reserva dele", () => {
    const ordenados = [v("f1", "fox"), v("b1", "bloomberg", true), v("e1", "espn")];
    expect(escolherComPrioridade(ordenados, 2).map((x) => x.id)).toEqual(["b1", "f1"]);
  });
});
