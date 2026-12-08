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
