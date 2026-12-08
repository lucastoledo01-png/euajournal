import { describe, expect, it } from "vitest";
import { montarUserDeClaims } from "./claims-semanticas";

describe("montarUserDeClaims com pacoteUmaVez", () => {
  const pacote = { verified_facts: ["fato"], people: [], organizations: [], places: [], dates: [], numbers: [], gaps: [] };
  const itens = [
    { indice: 0, titulo: "slide 2", texto: "a", pacote },
    { indice: 1, titulo: "slide 3", texto: "b", pacote },
  ] as unknown as Parameters<typeof montarUserDeClaims>[0];

  it("escreve o pacote repetido uma vez só e aponta para ele", () => {
    const texto = montarUserDeClaims(itens, { pacoteUmaVez: true });
    expect(texto.match(/verified_facts/g)).toHaveLength(1);
    expect(texto).toContain("Pacote factual: o mesmo da PAUTA 0.");
  });

  it("sem a opção, repete como antes", () => {
    expect(montarUserDeClaims(itens).match(/verified_facts/g)).toHaveLength(2);
  });
});
