import { ArtigoSchema, montarSystemDoArtigo } from "@/lib/server/ramos/artigo";
import { REGRAS_DO_DONO_PARA_A_MANCHETE } from "@/lib/server/social/manchete";
import { describe, expect, it } from "vitest";
import { paisDeEnchimento, semVeiculoNoTitulo } from "@/lib/server/newsroom/anti-vicios";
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

describe("as mesmas regras no portal (16/12/2026)", () => {
  it("tira a fonte sem nome do fim e deixa a que informa", () => {
    expect(semVeiculoNoTitulo("IA do ChatGPT descobre a senha do celular sem ver a tela em 4 de 5 testes, diz startup dos EUA")).toBe(
      "IA do ChatGPT descobre a senha do celular sem ver a tela em 4 de 5 testes",
    );
    expect(semVeiculoNoTitulo("Café reduz risco de infarto, diz estudo")).toBe("Café reduz risco de infarto, diz estudo");
  });
  it("aponta o país de enchimento e respeita o Brasil no fato", () => {
    expect(paisDeEnchimento("Amazon leva entrega a mais de 300 cidades dos EUA")).toBe("dos EUA");
    expect(paisDeEnchimento("Ganho da bolsa americana quase some em 2026")).toBe("americana");
    expect(paisDeEnchimento("Vingadores chega ao Brasil dois dias antes dos EUA")).toBeNull();
    expect(paisDeEnchimento("Fed sobe os juros")).toBeNull();
  });
  it("o contrato da matéria carrega as regras do dono e o esquema limpa o título", () => {
    const system = montarSystemDoArtigo({ nome: "eua.journal", nicho: "", briefing: "", voz: "" } as never);
    expect(system).toContain(REGRAS_DO_DONO_PARA_A_MANCHETE);
    expect(ArtigoSchema.shape.titulo.parse("Apple adia recurso do relógio, diz startup dos EUA")).toBe("Apple adia recurso do relógio");
  });
});
