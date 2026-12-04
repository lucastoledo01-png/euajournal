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
    const r = await fotosDosSlides(material, { escolha: 0, descricao: "", confianca: 90, extras: [{ escolha: 0 }, { escolha: 1 }] }, "https://capa", undefined, new Set([identidadeDaImagem(stanford)]));
    expect(r.fotos.map((f) => f.imageUrl)).toEqual([audiencia]);
    expect(r.recusas.join(" ")).toMatch(/já está em outro post do dia/);
  });
});
