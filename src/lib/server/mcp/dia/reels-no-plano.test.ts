import { describe, expect, it } from "vitest";
import { pautaDoVideo, reelsDoPlano } from "./plano";

/*
 * O dia 13/12/2026 saiu sem Reel. A lista do plano cortava os 12 de nota maior,
 * e no banco havia o vídeo da Bloomberg com o título de uma pauta do plano
 * (nota 37) atrás de Reel de curiosidade de perfil de jornal (nota 60) e de
 * programa inteiro (nota 53). Os títulos abaixo são os reais daquele dia.
 */
const base = { projectId: "p", origemId: "o", urlVideo: null, legenda: null, publicadoEm: "2026-12-12T12:00:00Z", estado: "nova", motivo: null, preparo: null, texto: null, socialPostId: null, criadaEm: "", atualizadaEm: "", permalink: "x" };
const bloomberg = { canal: { id: "b", nome: "Bloomberg Television", idioma: "en", credito: "Bloomberg", prioritario: true } };

const pautas = [
  { storyId: "u_nvidia", titulo: "Nvidia’s Business Model Faces Major Overhaul" },
  { storyId: "u_g20", titulo: "Trump-Xi Meeting Set to Dominate Miami G-20 Summit" },
  { storyId: "u_tregua", titulo: "Trump Says Russia, Ukraine Have Agreed to a Holiday Ceasefire" },
  { storyId: "u_shutdown", titulo: "Trump Signs Temporary Spending Bill to Avert Government Shutdown" },
];

describe("o vídeo ligado à pauta pelo título", () => {
  it("liga o título igual e o mesmo fato escrito de outro jeito", () => {
    expect(pautaDoVideo("Nvidia’s Business Model Faces Major Overhaul", pautas)).toBe("u_nvidia");
    expect(pautaDoVideo("Trump says Putin agreed to a holiday ceasefire", pautas)).toBe("u_tregua");
  });
  it("não liga quem só divide o nome do Trump", () => {
    expect(pautaDoVideo("Trump won’t commit to signing Epstein bill; panel & lawmakers react", pautas)).toBeUndefined();
    expect(pautaDoVideo("JUST IN: Trump to HOST Xi Jinping at Mar-a-Lago", pautas)).toBeUndefined();
  });
});

describe("a lista de vídeos do plano", () => {
  const lista = [
    { ...base, id: "up", fonte: "instagram", autor: "uolnoticias", titulo: "Uma casa inspirada no filme Up voou sobre a Califórnia", metricas: {}, nota: 60 },
    { ...base, id: "grinch", fonte: "instagram", autor: "recordnews", titulo: "A polícia de Bogalusa simulou a prisão do Grinch", metricas: {}, nota: 60 },
    { ...base, id: "nbc", fonte: "youtube", autor: "NBC News", titulo: "NBC Nightly News Full Episode - Dec. 11", metricas: {}, nota: 53 },
    { ...base, id: "nvidia", fonte: "youtube", autor: "Bloomberg Television", titulo: "Nvidia’s Business Model Faces Major Overhaul", metricas: bloomberg, nota: 37 },
    { ...base, id: "ia", fonte: "youtube", autor: "Reuters", titulo: "Young mathematicians wonder where they fit in as AI upends their field", metricas: {}, nota: 36 },
  ];
  it("põe o vídeo da pauta na frente e o programa inteiro e a curiosidade atrás", () => {
    const r = reelsDoPlano(lista as never, pautas);
    expect(r[0]).toMatchObject({ id: "nvidia", pauta: "u_nvidia", prioritario: true });
    expect(r[1].id).toBe("ia");
    expect(r.slice(-3).map((x) => x.id).sort()).toEqual(["grinch", "nbc", "up"]);
  });
  it("mostra no máximo o limite pedido", () => {
    expect(reelsDoPlano(lista as never, pautas, 2).map((x) => x.id)).toEqual(["nvidia", "ia"]);
  });
});
