import { describe, expect, it } from "vitest";
import { semPausasLongas, trechosSemPausas } from "./pausas";

describe("pausas longas", () => {
  // A fala do Musk, da legenda da Reuters: 8.99 a 10.59 é uma pausa de 1,6 s.
  const fala = [
    { inicio: 0.03, fim: 8.99 },
    { inicio: 10.59, fim: 17.83 },
    { inicio: 18.2, fim: 22 },
  ];

  it("corta a pausa longa e mantém a curta", () => {
    expect(trechosSemPausas([{ inicio: 0, fim: 22 }], fala)).toEqual([
      { inicio: 0, fim: 9.24 },
      { inicio: 10.34, fim: 22 },
    ]);
  });

  it("leva as legendas para o tempo novo", () => {
    const r = semPausasLongas([{ inicio: 0, fim: 22 }], [{ inicio: 11, fim: 13, texto: "depois da pausa" }], fala);
    expect(r.cortes).toBe(1);
    // 1,1 s de silêncio saiu: 11 vira 9,9.
    expect(r.legendas).toEqual([{ inicio: 9.9, fim: 11.9, texto: "depois da pausa" }]);
  });

  it("sem fala com tempo, nada muda", () => {
    const trechos = [{ inicio: 0, fim: 22 }];
    expect(semPausasLongas(trechos, undefined, null).trechos).toBe(trechos);
  });
});

import { hashtagsDoReel } from "./trabalho";

describe("hashtags do Reel de vídeo", () => {
  it("vaga no Senado não é mercado de trabalho", () => {
    const tags = hashtagsDoReel({
      manchete: "AOC vai disputar o Senado em 2028 e não a Casa Branca",
      legenda: "Alexandria Ocasio-Cortez vai disputar uma vaga no Senado.",
      categoria: "POLÍTICA",
    });
    expect(tags).not.toContain("#MercadoDeTrabalho");
    expect(tags.length).toBeGreaterThanOrEqual(3);
    expect(tags.length).toBeLessThanOrEqual(5);
  });
});
