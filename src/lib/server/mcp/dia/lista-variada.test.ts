import { describe, expect, it } from "vitest";
import { listaVariada } from "./plano";

const pauta = (id: string, prioritaria: number, eixo: string) =>
  ({ storyId: id, titulo: id, resumo: "", fonte: "x", eixo, pais: "EUA", relevancia: 7, veiculos: 1, prioritaria }) as never;

describe("o plano vê mais que as fontes preferidas (16/12/2026)", () => {
  const bloomberg = Array.from({ length: 60 }, (_, i) => pauta(`b${i}`, 2, "economia"));
  it("metade da lista alterna os assuntos das outras fontes", () => {
    const outras = ["cultura", "esporte", "ciencia", "custo_de_vida"].flatMap((e) => Array.from({ length: 10 }, (_, i) => pauta(`${e}${i}`, 0, e)));
    const r = listaVariada([...bloomberg, ...outras], 40);
    expect(r).toHaveLength(40);
    expect(r.filter((p) => p.prioritaria)).toHaveLength(20);
    for (const e of ["cultura", "esporte", "ciencia", "custo_de_vida"]) expect(r.filter((p) => p.eixo === e)).toHaveLength(5);
  });
  it("sem outras fontes, as preferidas completam", () => {
    expect(listaVariada(bloomberg, 40)).toHaveLength(40);
  });
});
