import { describe, expect, it } from "vitest";
import { interesseDoPublico, marcasDaPauta, ordemDasPautas, type PautaDoPlano } from "./plano";

/*
 * Auditoria do Instagram de 02/12/2026: o Brasil nos EUA e a gente conhecida
 * rendiam 2 mil views de mediana; a notícia de empresa americana sem rosto,
 * 265. Os títulos abaixo são posts reais do perfil.
 */
describe("interesseDoPublico", () => {
  it("marca o Brasil ligado aos EUA e a gente conhecida", () => {
    expect(interesseDoPublico("Dos EUA, Flávio diz que vai contestar na Justiça a vitória de Lula")).toEqual({
      brasil: true,
      soBrasil: false,
      famoso: true,
    });
    expect(interesseDoPublico("Dólar cai 1,25% e bolsa brasileira sobe 6,07% com Trabuco, do Bradesco, aceitando a Fazenda").brasil).toBe(true);
    expect(interesseDoPublico("Trump quer o governo americano como sócio da Nvidia, e a Casa Branca leva a sério")).toEqual({
      brasil: false,
      soBrasil: false,
      famoso: true,
    });
  });

  it("notícia sem os EUA à vista não é BRASIL E EUA, e leva o alerta", () => {
    expect(interesseDoPublico("STF analisa mensagens entre Moraes e Vorcaro")).toEqual({
      brasil: false,
      soBrasil: true,
      famoso: true,
    });
    // O resumo traz os EUA que o título não traz.
    expect(interesseDoPublico("Flávio Bolsonaro abraça Jim Caviezel", "O encontro foi em Mar-a-Lago, na Flórida.").brasil).toBe(true);
  });

  it("não marca a notícia de empresa sem rosto e sem Brasil", () => {
    expect(interesseDoPublico("Walmart vê vendas online nos EUA subirem 23% e eleva a previsão de vendas do ano")).toEqual({
      brasil: false,
      soBrasil: false,
      famoso: false,
    });
    expect(interesseDoPublico("Seguradora de 4 bilhões de dólares mantém café aberto 24 horas para fundadores em São Francisco")).toEqual({
      brasil: false,
      soBrasil: false,
      famoso: false,
    });
  });
});

const pauta = (p: Partial<PautaDoPlano>): PautaDoPlano => ({
  storyId: "x",
  titulo: "t",
  fonte: null,
  publicadoEm: null,
  eixo: null,
  pais: null,
  relevancia: 50,
  veiculos: 0,
  resumo: "",
  ...p,
});

describe("ordemDasPautas", () => {
  it("põe o Brasil nos EUA na frente da notícia de mercado que todo veículo deu", () => {
    const mercado = pauta({ storyId: "mercado", veiculos: 5 });
    const brasil = pauta({ storyId: "brasil", veiculos: 1, brasil: true, famoso: true });
    expect([mercado, brasil].sort(ordemDasPautas).map((p) => p.storyId)).toEqual(["brasil", "mercado"]);
  });

  it("a fonte prioritária continua na frente", () => {
    const prioritaria = pauta({ storyId: "p", prioritaria: true });
    const brasil = pauta({ storyId: "b", brasil: true, famoso: true, veiculos: 6 });
    expect([brasil, prioritaria].sort(ordemDasPautas)[0].storyId).toBe("p");
  });

  it("desce o fato sem os EUA à vista, mesmo quente", () => {
    const soBrasil = pauta({ storyId: "stf", veiculos: 3, soBrasil: true });
    const eua = pauta({ storyId: "eua", veiculos: 1 });
    expect([soBrasil, eua].sort(ordemDasPautas)[0].storyId).toBe("eua");
  });

  it("mostra as marcas ao Claude", () => {
    expect(marcasDaPauta(pauta({ quente: true, brasil: true, famoso: true }))).toBe(" | QUENTE | BRASIL E EUA | GENTE CONHECIDA");
    expect(marcasDaPauta(pauta({ soBrasil: true }))).toBe(" | SÓ BRASIL");
  });
});
