import { describe, expect, it } from "vitest";
import { duracaoTotal, duracoesDasTelas, filtroDasTelas, SEGUNDOS_DA_CAPA, SEGUNDOS_DO_FECHAMENTO, SEGUNDOS_DO_MIOLO, TRANSICAO_S } from "./reel-do-carrossel";

describe("o carrossel montado como Reel (09/12/2026)", () => {
  it("a capa e o fechamento ficam menos tempo que o miolo, que tem texto para ler", () => {
    expect(duracoesDasTelas(4)).toEqual([SEGUNDOS_DA_CAPA, SEGUNDOS_DO_MIOLO, SEGUNDOS_DO_MIOLO, SEGUNDOS_DO_FECHAMENTO]);
    expect(duracoesDasTelas(0)).toEqual([]);
    expect(duracoesDasTelas(1)).toHaveLength(1);
  });

  it("a duração desconta as transições sobrepostas", () => {
    const d = duracoesDasTelas(4);
    expect(duracaoTotal(d)).toBeCloseTo(d.reduce((a, b) => a + b, 0) - 3 * TRANSICAO_S);
  });

  it("o filtro encadeia uma transição entre cada par de telas e sai em [v]", () => {
    const f = filtroDasTelas(duracoesDasTelas(4));
    expect(f.match(/xfade=/g)).toHaveLength(3);
    expect(f.endsWith("[v]")).toBe(true);
    // Sem trilha: nenhuma entrada de áudio no filtro de vídeo.
    expect(f).not.toContain(":a]");
  });
});
