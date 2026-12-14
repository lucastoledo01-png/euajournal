import { describe, expect, it } from "vitest";
import { conferirComplemento, type Complemento, type MaterialDoComplemento } from "./complemento";

/* 14/12/2026: cancelar os posts da manhã e refazer o dia travava no teto de carrosséis. */
describe("o teto de carrosséis do complemento", () => {
  const material = { data: "2026-12-14", planoId: "p", rodada: 2, faltam: 5, pautas: [], reels: [], noDia: ["a", "b", "c", "d"], jaUsadasNoInstagram: [], tetoDeCarrosseis: 4 } as unknown as MaterialDoComplemento;
  const c = { posts: ["x"], reels: [], formatos: { x: "carrossel" }, cenas: {}, porque: {}, angulos: {} } as unknown as Complemento;
  const doTeto = (m: string[]) => m.filter((x) => x.includes("carrossel(éis)"));
  it("com os 4 vivos, recusa o quinto", () => {
    expect(doTeto(conferirComplemento(c, material))).toHaveLength(1);
  });
  it("com 2 cancelados, aceita", () => {
    expect(doTeto(conferirComplemento(c, { ...material, carrosseisNoDia: 2 }))).toHaveLength(0);
  });
});
