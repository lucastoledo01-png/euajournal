import { describe, expect, it } from "vitest";
import { hashtagsDoReel } from "./reels/trabalho";
import { hashtagsDaPauta } from "./legenda";

describe("visto do verbo ver (16/12/2026)", () => {
  it("o Reel real do Trump e da Nvidia não é de imigração", () => {
    const tags = hashtagsDoReel({
      manchete: "Trump defende o CEO da Nvidia e vê risco de Jensen Huang ir trabalhar para a China",
      legenda: "Um dos motivos, segundo ele, foi ter visto o Lehman Brothers derrubar a bolsa.",
      categoria: "Tecnologia",
    });
    expect(tags.join(" ")).not.toMatch(/visto|imigra/i);
  });
  it("visto de verdade continua marcando", () => {
    for (const titulo of ["EUA mudam a regra do visto de trabalho", "Fila do visto americano cai", "Quem tem visto de trabalho ganha prazo maior", "Pedido de visto O-1 fica mais caro"])
      expect(hashtagsDaPauta({ titulo } as never).join(" ")).toMatch(/VistoAmericano|O1/i);
  });
});
