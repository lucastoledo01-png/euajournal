import { describe, expect, it } from "vitest";
import { realComDuasCasas } from "./dolar-em-portugues";
import { extrairNumeros, numeroCompativel, numerosDoMaterial } from "./numeros-com-sentido";
import { limparVicios } from "../newsroom/anti-vicios";

describe("o real com duas casas (10/12/2026)", () => {
  it("arredonda a cotação de quatro casas", () => {
    expect(realComDuasCasas("O dólar marcava R$ 5,7320 às 13h15")).toBe("O dólar marcava R$ 5,73 às 13h15");
    expect(realComDuasCasas("a R$ 5,7360")).toBe("a R$ 5,74");
    expect(realComDuasCasas("R$ 1.234,5678")).toBe("R$ 1.234,57");
    expect(realComDuasCasas("R$ 5,73 e US$ 1,1693")).toBe("R$ 5,73 e US$ 1,1693");
  });
  it("vale em toda copy, pelo limparVicios", () => {
    expect(limparVicios({ h: "Dólar sobe 0,95%, a R$ 5,7320" }).h).toBe("Dólar sobe 0,95%, a R$ 5,73");
  });
});

describe("a conferência aceita o arredondado e a fração por extenso (10/12/2026)", () => {
  it("R$ 5,73 tem lastro em 5.7320", () => {
    const [g] = extrairNumeros("o dólar fechou a R$ 5,73");
    expect(numeroCompativel(g, numerosDoMaterial(["the dollar traded at 5.7320 reais"])).ok).toBe(true);
  });
  it("arredondamento errado continua sem lastro", () => {
    const [g] = extrairNumeros("o dólar fechou a R$ 5,75");
    expect(numeroCompativel(g, numerosDoMaterial(["the dollar traded at 5.7320 reais"])).ok).toBe(false);
  });
  it("0,25 ponto tem lastro em quarter-point", () => {
    const [g] = extrairNumeros("o Fed sobe os juros em 0,25 ponto");
    expect(numeroCompativel(g, numerosDoMaterial(["Fed Chair Warsh announces quarter-point interest hike"])).ok).toBe(true);
  });
});

import { capaRepeteSlide } from "../mcp/imagem";

describe("a capa trocada não repete um slide (10/12/2026)", () => {
  it("acha o slide com a mesma foto, a mesma foto do slide 1", () => {
    const cj = { carrossel: { fotos: [{ imageUrl: "https://x.com/api/acervo-worker/imagem/bc7832" }, { imageUrl: "https://x.com/b.jpg" }] } };
    expect(capaRepeteSlide(cj, "https://x.com/api/acervo-worker/imagem/bc7832")).toBe(1);
    expect(capaRepeteSlide(cj, "https://x.com/c.jpg")).toBeNull();
    expect(capaRepeteSlide({}, "https://x.com/c.jpg")).toBeNull();
  });
});

import { semEuaDeEnchimento } from "../newsroom/anti-vicios";

describe("sem o 'dos EUA' de enchimento (10/12/2026)", () => {
  it("tira o aposto colado na empresa americana conhecida", () => {
    expect(semEuaDeEnchimento("Alexa sai de casa: Amazon, dos EUA, prepara aparelhos móveis")).toBe("Alexa sai de casa: Amazon prepara aparelhos móveis");
    expect(semEuaDeEnchimento("Óculos inteligentes do Google, dos EUA, custam a partir de US$ 399")).toBe("Óculos inteligentes do Google custam a partir de US$ 399");
  });
  it("não mexe no país que é parte do fato", () => {
    expect(semEuaDeEnchimento("Audi aprova fábrica na Geórgia, nos EUA")).toBe("Audi aprova fábrica na Geórgia, nos EUA");
    expect(semEuaDeEnchimento("Juros dos EUA sobem")).toBe("Juros dos EUA sobem");
  });
});

import { nomeQueAssina } from "../social/legenda-final";

describe("o nome que assina a foto (10/12/2026)", () => {
  it("agência vira instituição; o país sai; o apelido do Commons fica (a licença pede)", () => {
    expect(nomeQueAssina("REUTERS")).toBe("Reuters");
    expect(nomeQueAssina("United States of America")).toBe("");
    expect(nomeQueAssina("Coolcaesar")).toBe("Coolcaesar");
    expect(nomeQueAssina("Carlos Barria")).toBe("Carlos Barria");
    expect(nomeQueAssina("NASA")).toBe("NASA");
    expect(nomeQueAssina("Federal Reserve")).toBe("Federal Reserve");
  });
});
