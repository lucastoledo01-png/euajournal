import { describe, expect, it } from "vitest";
import type { NextRequest } from "next/server";
import { tokenDoColetorValido } from "./api-auth";

const pedido = (auth?: string) => ({ headers: new Headers(auth ? { authorization: auth } : {}) }) as unknown as NextRequest;
const TOKEN = "a".repeat(40);

describe("o token do coletor só vale com a variável configurada e o valor exato", () => {
  it("aceita o token certo", () => {
    expect(tokenDoColetorValido(pedido(`Bearer ${TOKEN}`), { ACERVO_COLETOR_TOKEN: TOKEN } as never)).toBe(true);
  });
  it("recusa token errado, ausente, ou variável curta ou vazia", () => {
    expect(tokenDoColetorValido(pedido(`Bearer ${"b".repeat(40)}`), { ACERVO_COLETOR_TOKEN: TOKEN } as never)).toBe(false);
    expect(tokenDoColetorValido(pedido(), { ACERVO_COLETOR_TOKEN: TOKEN } as never)).toBe(false);
    expect(tokenDoColetorValido(pedido("Bearer curto"), { ACERVO_COLETOR_TOKEN: "curto" } as never)).toBe(false);
    expect(tokenDoColetorValido(pedido("Bearer "), {} as never)).toBe(false);
  });
});
