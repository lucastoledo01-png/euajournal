import { describe, expect, it } from "vitest";
import { julgarLeitura, LeituraFriaSchema, postVisivel, reelVisivel, trechoNaPeca } from "./leitor-frio";

/*
 * Calibragem de 11/12/2026: as peças reais, lidas por um leitor sem o pacote.
 * As três que o dono reprovou (Ellison, Cramer, Huang chegando) caem; os óculos
 * do Google, que ele achou pauta boa, passam com aviso do que faltou.
 */
const ellison = postVisivel(
  {
    headline: "Larry Ellison, fundador da Oracle, defende na Câmara dos EUA contrato cujo custo subiu para US$ 27 bilhões",
    slides: [{ corpo: "O custo previsto do sistema de prontuários dos veteranos era de US$ 10 bilhões e subiu para US$ 27 bilhões." }],
  },
  "Larry Ellison, fundador da Oracle, foi intimado pelo comitê de assuntos de veteranos da Câmara dos EUA e defendeu o contrato de prontuários eletrônicos dos veteranos, cujo custo subiu de US$ 10 bilhões para US$ 27 bilhões.",
);
const huang = reelVisivel({
  manchete: "HUANG CHEGA A UMA AUDIÊNCIA SIGILOSA SOBRE CHIPS NA CHINA",
  narracao: { modo: "narrado", texto: "[sério] Jensen Huang, da Nvidia, chegou para uma audiência sigilosa. Os repórteres perguntaram se a Megaspeed desviou chips da Nvidia para a China. E se fazer negócio com ela foi um erro." },
});
const oculos = postVisivel(
  {
    headline: "Óculos do Google e da Samsung chegam a partir de US$ 395 contra o Ray-Ban da Meta",
    slides: [{ corpo: "Os modelos da Warby Parker custam a partir de US$ 395, e os da Gentle Monster, de US$ 449 a US$ 489." }],
  },
  "Os óculos inteligentes do Google e da Samsung, chamados Intelligent Eyewear, estão à venda nos EUA, com preços a partir de US$ 395 nos modelos da Warby Parker.",
);

const leitura = (x: unknown) => LeituraFriaSchema.parse(x);

describe("o leitor frio", () => {
  it("confere o trecho na peça, sem caixa, acento nem aspas; menos de 3 palavras não vale", () => {
    expect(trechoNaPeca("larry ellison, fundador da oracle", ellison)).toBe(true);
    expect(trechoNaPeca("contrato de prontuários dos veteranos do Ellison", ellison)).toBe(false);
    expect(trechoNaPeca("Ellison", ellison)).toBe(false);
  });

  it("Ellison cai: a capa deixa o contrato vago, e o desinteresse vira aviso, não reescrita", () => {
    const v = julgarLeitura(
      leitura({
        quem: { trecho: "Larry Ellison, fundador da Oracle", sei_quem_e: true },
        o_que: { trecho: "defendeu o contrato de prontuários eletrônicos dos veteranos" },
        so_a_capa: { sei_do_que_se_trata: false, o_que_ficou_vago: "contrato" },
        interessa: { sim: false, por_que: "briga de contrato do governo" },
        o_que_falta: ["o que a Oracle faz"],
      }),
      ellison,
      null,
    );
    expect(v.naoEntendeu.join(" ")).toContain('ficou vago "contrato"');
    expect(v.avisos.join(" ")).toContain("não se interessou");
  });

  it("Huang chegando cai: a fala fica na pergunta sem resposta", () => {
    const v = julgarLeitura(
      leitura({
        quem: { trecho: "Jensen Huang, da Nvidia", sei_quem_e: false },
        o_que: { trecho: "Jensen Huang, da Nvidia, chegou para uma audiência sigilosa." },
        so_a_capa: { sei_do_que_se_trata: false, o_que_ficou_vago: "chips na China" },
        fecha: { trecho: "E se fazer negócio com ela foi um erro.", completo: false },
        interessa: { sim: false, por_que: "e daí?" },
      }),
      huang,
      null,
    );
    expect(v.naoEntendeu.some((m) => m.includes("termina no meio"))).toBe(true);
    expect(v.naoEntendeu.some((m) => m.includes("quem é a pessoa"))).toBe(true);
  });

  it("resposta inventada de memória não vale: o trecho tem de estar na peça (e a pergunta sem resposta é aviso)", () => {
    const v = julgarLeitura(
      leitura({
        quem: { trecho: "Larry Ellison, fundador da Oracle", sei_quem_e: true },
        o_que: { trecho: "defendeu o contrato de prontuários eletrônicos dos veteranos" },
        pergunta: { trecho: "o contrato é o sistema de saúde dos veteranos de guerra" },
        so_a_capa: { sei_do_que_se_trata: true },
        interessa: { sim: true },
      }),
      ellison,
      "que contrato é esse?",
    );
    expect(v.naoEntendeu).toEqual([]);
    expect(v.avisos.join(" ")).toContain("não responde à pergunta de contexto");
  });

  it("os óculos passam, com o que faltou no aviso", () => {
    const v = julgarLeitura(
      leitura({
        quem: { trecho: "Os óculos inteligentes do Google e da Samsung", sei_quem_e: true },
        o_que: { trecho: "estão à venda nos EUA, com preços a partir de US$ 395" },
        so_a_capa: { sei_do_que_se_trata: true },
        interessa: { sim: true, por_que: "gadget novo" },
        o_que_falta: ["o que os óculos fazem na prática"],
      }),
      oculos,
      null,
    );
    expect(v.naoEntendeu).toEqual([]);
    expect(v.avisos.join(" ")).toContain("o que os óculos fazem");
  });
});
