import { describe, expect, it } from "vitest";
import { motivosDoDiaRedundante } from "./plano";
import { chavesDosAtores } from "./redundancia";

/* 14/12/2026: o post das corretoras da Anthropic e o Reel do CEO da Anthropic no mesmo dia de 5 peças. */
describe("o dia sem redundância", () => {
  const pautas = [
    { storyId: "anth", titulo: "Pelo menos nove corretoras recomendam comprar ações da Anthropic", atores: ["Anthropic"] },
    { storyId: "gem", titulo: "Google Launches Gemini AI Agent", atores: ["Google", "Gemini"] },
    { storyId: "gem2", titulo: "Gemini AI is getting a makeover", atores: ["Gemini"] },
    { storyId: "iph", titulo: "Apple Readies iPhone", atores: ["Apple", "iPhone"] },
  ];
  const videos = [{ id: "v1", titulo: "Anthropic’s Amodei Says US Must Overtake China on AI" }, { id: "v2", titulo: "Launches Says Must Get Overtake" }];

  it("num dia magro, o Reel do CEO da Anthropic não entra junto do post da Anthropic", () => {
    expect(motivosDoDiaRedundante(["anth", "gem"], ["v1"], pautas, videos, [])[0]).toMatch(/anthropic/);
  });
  it("palavra comum do título em inglês não vira assunto", () => {
    expect(motivosDoDiaRedundante(["gem"], ["v2"], pautas, videos, [])).toEqual([]);
  });
  it("conta o que o dia já tem", () => {
    expect(motivosDoDiaRedundante(["gem"], [], pautas, videos, [{ id: "velho", chaves: chavesDosAtores(["Gemini"]) }])).toHaveLength(1);
  });
  it("com 10 ou mais peças, o segundo do mesmo assunto passa e o terceiro não", () => {
    const outros = Array.from({ length: 8 }, (_, i) => ({ id: `o${i}`, chaves: [`x${i}`] }));
    expect(motivosDoDiaRedundante(["gem", "gem2"], [], pautas, videos, outros)).toEqual([]);
    expect(motivosDoDiaRedundante(["gem", "gem2"], [], pautas, videos, [...outros, { id: "g0", chaves: ["gemini"] }])).toHaveLength(1);
  });
});
