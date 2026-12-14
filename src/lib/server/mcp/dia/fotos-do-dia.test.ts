import { describe, expect, it } from "vitest";
import { fotosDosSlides } from "./fotos";
import { identidadeDaImagem } from "@/lib/imagem-da-capa";

describe("a mesma foto em dois carrosséis do dia (04/12/2026)", () => {
  it("recusa o slide cuja foto já está em outro post do dia, e aceita o resto", async () => {
    const stanford = "https://upload.wikimedia.org/wikipedia/commons/c/c8/Jensen_Huang_Stanford_2026-04-30_010_%28cropped%29.jpg?utm_source=x";
    const audiencia = "https://euajournal.com/api/acervo-worker/imagem/aaaaaaaaaaaaaaaa";
    const material = {
      storyId: "musk",
      assets: [
        { imageUrl: stanford, attribution: "Commons" },
        { imageUrl: audiencia, attribution: "REUTERS" },
      ],
    } as never;
    const r = await fotosDosSlides(material, { escolha: 0, descricao: "", confianca: 90, extras: [{ escolha: 0, foco: { x: 0.5, y: 0.3 } }, { escolha: 1, foco: { x: 0.5, y: 0.3 } }] }, "https://capa", undefined, new Set([identidadeDaImagem(stanford)]));
    expect(r.fotos.map((f) => f.imageUrl)).toEqual([audiencia]);
    expect(r.recusas.join(" ")).toMatch(/já saiu em outro post ou matéria nos últimos 30 dias/);
  });
});

describe("o rosto do slide fica acima do texto (04/12/2026)", () => {
  const material = {
    storyId: "musk",
    assets: [
      { imageUrl: "https://x/capitolio.jpg", attribution: "R" },
      { imageUrl: "https://x/bone.jpg", attribution: "R" },
      { imageUrl: "https://x/salao-oval.jpg", attribution: "R" },
    ],
  } as never;

  it("recusa rosto na metade de baixo e foto sem foco, e grava o foco da que passa", async () => {
    const r = await fotosDosSlides(
      material,
      {
        escolha: 0,
        descricao: "",
        confianca: 90,
        extras: [
          { escolha: 0, foco: { x: 0.8, y: 0.85 } },
          { escolha: 1 },
          { escolha: 2, foco: { x: 0.4, y: 0.3 } },
        ],
      },
      "https://capa",
    );
    expect(r.fotos).toEqual([{ imageUrl: "https://x/salao-oval.jpg", attribution: "R", foco: { x: 0.4, y: 0.3 } }]);
    expect(r.recusas[0]).toMatch(/metade de baixo/);
    expect(r.recusas[1]).toMatch(/falta o `foco`/);
  });
});

/*
 * A troca da foto de UM slide chega ao carrossel (14/12/2026). Até aqui só a
 * troca da capa era propagada: com a mesma capa, o slide ficava com a foto velha.
 */
describe("a escolha da foto entrega as fotos dos slides ao post", () => {
  it("chama trocarFotosDosSlides com as fotos resolvidas, e não segura a entrega quando ela falha", async () => {
    const { entregarFoto } = await import("./fotos");
    const { tarefasEmMemoria } = await import("../tarefas-store");
    const tarefas = tarefasEmMemoria();
    const material = {
      storyId: "s1",
      titulo: "Bessent fala",
      resumo: "",
      categoria: "economia",
      candidatas: [],
      fotosDoCarrossel: 1,
      assets: [
        { imageUrl: "https://x/capa.jpg", attribution: "R", author: "A", license: "x" },
        { imageUrl: "https://x/slide.jpg", attribution: "R2" },
      ],
    } as never;
    const t = await tarefas.abrir({ projectId: "p1", editionDate: "2026-12-14", tipo: "escolher_foto", chave: "s1", instrucao: {}, material, esquema: {} });
    const trocar = async (...args: unknown[]) => {
      chamadas.push(args);
      return "o post não está na fila";
    };
    const chamadas: unknown[][] = [];
    const r = await entregarFoto(
      t,
      { escolha: 0, descricao: "Bessent", confianca: 90, foco: { x: 0.5, y: 0.3 }, motivo: "close", extras: [{ escolha: 1, foco: { x: 0.5, y: 0.3 } }] },
      "teste",
      { tarefas, gravarFoto: async () => {}, trocarFotosDosSlides: trocar },
    );
    expect(r.desfecho).toBe("foto");
    expect(chamadas).toHaveLength(1);
    expect(chamadas[0].slice(0, 3)).toEqual(["p1", "2026-12-14", "s1"]);
    expect((chamadas[0][3] as Array<{ imageUrl: string }>).map((f) => f.imageUrl)).toEqual(["https://x/slide.jpg"]);
  });
});
