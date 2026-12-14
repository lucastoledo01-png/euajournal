import { describe, expect, it } from "vitest";
import { motivosDeImigracao } from "./plano";

/* A imigração voltou como notícia em 14/12/2026, e não é foco: uma por dia. */
describe("o teto de imigração do plano", () => {
  const pautas = [
    { storyId: "a", eixo: "imigracao" },
    { storyId: "b", eixo: "imigracao" },
    { storyId: "c", eixo: "economia" },
  ];
  it("aceita uma pauta de imigração", () => {
    expect(motivosDeImigracao(["a", "c"], pautas)).toEqual([]);
  });
  it("recusa a segunda", () => {
    expect(motivosDeImigracao(["a", "b", "c"], pautas)[0]).toMatch(/2 pautas de imigração.*no máximo 1/);
  });
});
