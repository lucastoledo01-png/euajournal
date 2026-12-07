import { describe, expect, it } from "vitest";
import { normalizePageview, normalizeSignupEvent } from "./platform-events";

describe("platform events", () => {
  it("normaliza pageviews sem aceitar caminho externo", () => {
    expect(normalizePageview({ path: "/artigos/ia-semana-sem-hype", referrer: "https://google.com" })).toEqual({
      path: "/artigos/ia-semana-sem-hype",
      referrer: "https://google.com",
    });

    expect(() => normalizePageview({ path: "https://evil.test" })).toThrow("path invalido");
  });

  it("normaliza leads de newsletter em lowercase", () => {
    expect(normalizeSignupEvent({ email: "OI@CASALOTI.IA.BR", source: "artigos" })).toEqual({
      email: "oi@casaloti.ia.br",
      source: "artigos",
    });
  });
});

describe("nome e telefone da inscrição (07/12/2026)", () => {
  it("telefone sem DDI vira +55, com DDI fica, e lixo some", async () => {
    const { normalizarTelefone, normalizeSignupEvent } = await import("./platform-events");
    expect(normalizarTelefone("(11) 98765-4321")).toBe("+5511987654321");
    expect(normalizarTelefone("+1 (305) 555-0100")).toBe("+13055550100");
    expect(normalizarTelefone("98765-4321")).toBe("");
    expect(normalizarTelefone(undefined)).toBe("");
    expect(normalizeSignupEvent({ email: "A@B.com", nome: "  Maria   Silva ", telefone: "11987654321", source: "x" })).toEqual({
      email: "a@b.com",
      source: "x",
      nome: "Maria Silva",
      telefone: "+5511987654321",
    });
    expect(normalizeSignupEvent({ email: "a@b.com" })).toEqual({ email: "a@b.com", source: "site" });
  });
});
