import { describe, expect, it } from "vitest";
import { semVeiculoNoTitulo } from "@/lib/server/newsroom/anti-vicios";
import { conferirLinguagemDeUmTexto } from "@/lib/server/newsroom/leitor";

/* 15/12/2026, regras do dono: sem "nos EUA" de enchimento e sem o veículo na manchete. */
describe("a manchete sem enchimento", () => {
  it("tira o veículo do fim do título", () => {
    expect(semVeiculoNoTitulo("Apple prepara até oito iPhones novos para 2027, com redesenho para os 20 anos do aparelho, diz Bloomberg")).toBe(
      "Apple prepara até oito iPhones novos para 2027, com redesenho para os 20 anos do aparelho",
    );
    expect(semVeiculoNoTitulo("Fed deve subir os juros, segundo a Reuters")).toBe("Fed deve subir os juros");
  });
  it("não mexe na fala de uma pessoa nem na frase da legenda", () => {
    expect(semVeiculoNoTitulo("Musk diz que a Tesla vai dobrar")).toBe("Musk diz que a Tesla vai dobrar");
    expect(semVeiculoNoTitulo("O plano foi revelado nesta terça, diz Bloomberg.")).toBe("O plano foi revelado nesta terça, diz Bloomberg.");
  });
  it("notícia americana não precisa dizer o país; a do Brasil continua precisando", () => {
    const base = { campos: ["texto"], titulo: "Renda familiar bate recorde, e o avanço se concentrou no topo", relevancia: "" };
    expect(conferirLinguagemDeUmTexto({ ...base, paisDaPauta: "EUA" }).some((a) => a.motivo === "COUNTRY_UNCLEAR")).toBe(false);
    expect(conferirLinguagemDeUmTexto({ ...base, paisDaPauta: "Brasil" }).some((a) => a.motivo === "COUNTRY_UNCLEAR")).toBe(true);
  });
});
