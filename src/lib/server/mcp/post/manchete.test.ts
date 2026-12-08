import { describe, expect, it } from "vitest";
import { candidatasParaAvaliar, destaqueParaAManchete, lerVariacoes, ordemDasCandidatas, type AvaliacaoDaManchete } from "./manchete";
import { montarCalibracao } from "./calibracao";

/*
 * O agente da manchete do post (08/12/2026): seis variações por ângulo, uma
 * avaliação separada que não sabe qual é a original, e a fidelidade como
 * portão. Adaptado de hook-generator e post-scorer (charlie947, MIT).
 */

const nota = (indice: number, fiel: boolean, n: number) => ({
  indice,
  fiel,
  clareza: n,
  gancho: n,
  regras_do_dono: n,
  publico: n,
  motivo: "",
});

describe("as variações da manchete", () => {
  it("limpa, descarta repetida e a igual à manchete, e para em seis", () => {
    const v = lerVariacoes(
      {
        variacoes_de_manchete: [
          { angulo: "numero", texto: "Tesla perde US$ 150 bilhões em valor de mercado num dia" },
          { angulo: "pessoa", texto: "Tesla perde US$ 150 bilhões em valor de mercado num dia!" },
          { angulo: "conflito", texto: "Musk e Trump brigam, e a Tesla perde US$ 150 bilhões" },
          { angulo: "x", texto: "A manchete original do post" },
          ...Array.from({ length: 6 }, (_, i) => ({ angulo: "c", texto: `Variação de teste número ${i} com texto` })),
        ],
      },
      "A manchete original do post",
    );
    expect(v.map((x) => x.angulo).slice(0, 2)).toEqual(["numero", "conflito"]);
    expect(v).toHaveLength(6);
  });

  it("sem o campo, nenhuma variação: o post segue como antes", () => {
    expect(lerVariacoes({ headline: "x" }, "x")).toEqual([]);
  });
});

describe("a avaliação", () => {
  it("o avaliador não sabe qual é a original: a ordem é alfabética", () => {
    const { candidatas, indiceDaOriginal } = candidatasParaAvaliar("Zeta original", [
      { angulo: "numero", texto: "Alfa variação" },
      { angulo: "pessoa", texto: "Beta variação" },
    ]);
    expect(candidatas.map((c) => c.texto)).toEqual(["Alfa variação", "Beta variação", "Zeta original"]);
    expect(indiceDaOriginal).toBe(2);
  });

  it("a infiel sai antes da soma, por maior que seja a nota", () => {
    const candidatas = [0, 1, 2].map((i) => ({ indice: i, texto: `c${i}`, angulo: "x" }));
    const av: AvaliacaoDaManchete = { notas: [nota(0, false, 10), nota(1, true, 6), nota(2, true, 8)] };
    expect(ordemDasCandidatas(candidatas, av, 1).map((c) => c.indice)).toEqual([2, 1]);
  });

  it("no empate, fica a original", () => {
    const candidatas = [0, 1].map((i) => ({ indice: i, texto: `c${i}`, angulo: "x" }));
    const av: AvaliacaoDaManchete = { notas: [nota(0, true, 7), nota(1, true, 7)] };
    expect(ordemDasCandidatas(candidatas, av, 1)[0].indice).toBe(1);
  });
});

describe("o destaque acompanha a manchete escolhida", () => {
  it("mantém quando ainda é trecho da manchete", () => {
    expect(destaqueParaAManchete("US$ 81 bilhões", "Jensen Huang pode ter de dividir US$ 81 bilhões")).toBe("US$ 81 bilhões");
  });

  it("troca pelo valor mais forte da nova, ou fica vazio", () => {
    expect(destaqueParaAManchete("540 dias", "Tesla perde US$ 150 bilhões em um dia")).toBe("US$ 150 bilhões");
    expect(destaqueParaAManchete("540 dias", "Inflação nos EUA sobe 0,4% em outubro")).toBe("0,4%");
    expect(destaqueParaAManchete("540 dias", "Musk e Trump brigam em público")).toBe("");
  });
});

describe("a calibração pelo perfil", () => {
  const agora = Date.parse("2026-12-08T12:00:00Z");
  const midia = (id: string, dias: number, curtidas: number, comentarios = 0) => ({
    id,
    timestamp: new Date(agora - dias * 86_400_000).toISOString(),
    like_count: curtidas,
    comments_count: comentarios,
    media_type: "VIDEO",
  });

  it("ordena pelo engajamento, com comentário valendo três curtidas, e deixa de fora o post novo e o sem manchete", () => {
    const midias = [
      ...Array.from({ length: 14 }, (_, i) => midia(`m${i}`, 5 + i, i * 10)),
      midia("novo", 1, 9999),
      midia("sem-manchete", 10, 9999),
      midia("comentado", 6, 100, 100),
    ];
    const manchetes = new Map([...midias.map((m) => [m.id, `manchete ${m.id}`] as const)].filter(([id]) => id !== "sem-manchete"));
    const c = montarCalibracao(midias, manchetes, agora)!;
    expect(c.melhores[0]).toMatchObject({ manchete: "manchete comentado", engajamento: 400 });
    expect(c.melhores.some((x) => x.manchete === "manchete novo")).toBe(false);
    expect(c.piores[0].engajamento).toBe(0);
  });

  it("com poucos posts, não há calibração", () => {
    expect(montarCalibracao([midia("a", 5, 1)], new Map([["a", "x"]]), agora)).toBeNull();
  });
});
