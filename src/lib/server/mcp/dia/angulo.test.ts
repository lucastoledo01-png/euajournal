import { describe, expect, it } from "vitest";
import { blocoDoAngulo, linhaDaPergunta, motivosDoAngulo } from "./angulo";

// Os casos reais que o dono reprovou em 11/12/2026, escritos como o plano os escreveria.
const titulos = new Map([
  ["ellison", "Larry Ellison, fundador da Oracle, defende na Câmara dos EUA contrato cujo custo subiu para 27 bilhões"],
  ["cramer", "Cramer: o Fed quer os preços caindo, inclusive na bolsa"],
  ["huang", "Jensen Huang, da Nvidia, recebe salário de US$ 1 e fica com ações de US$ 150 bilhões"],
]);

describe("o briefing de ângulo", () => {
  it("recusa a peça sem briefing", () => {
    expect(motivosDoAngulo(["ellison"], {}, titulos).join(" ")).toContain("falta o briefing de ellison");
  });

  it("recusa o Ellison como foi planejado: o interessa repete a manchete", () => {
    const m = motivosDoAngulo(
      ["ellison"],
      {
        ellison: {
          fato: "Larry Ellison defende na Câmara um contrato cujo custo subiu para 27 bilhões",
          interessa: "Larry Ellison defende contrato de 27 bilhões na Câmara",
          pergunta: "nenhuma",
        },
      },
      titulos,
    );
    expect(m.join(" ")).toContain("repete o fato ou a manchete");
  });

  it("recusa o Cramer como foi planejado: interessa genérico", () => {
    const m = motivosDoAngulo(
      ["cramer"],
      { cramer: { fato: "Jim Cramer diz na CNBC que o Fed quer os preços caindo, inclusive na bolsa", interessa: "É importante porque fala do Fed.", pergunta: "nenhuma" } },
      titulos,
    );
    expect(m.join(" ")).toContain("\"é importante\" não serve");
  });

  it("recusa o contexto escrito como resposta, e não como pergunta", () => {
    const m = motivosDoAngulo(
      ["ellison"],
      {
        ellison: {
          fato: "Larry Ellison defende na Câmara um contrato cujo custo subiu para 27 bilhões",
          interessa: "a Oracle guarda dados de saúde de milhões de americanos, e o dinheiro sai do imposto",
          pergunta: "O contrato é o dos prontuários dos veteranos.",
        },
      },
      titulos,
    );
    expect(m.join(" ")).toContain("como pergunta");
  });

  it("aceita o briefing que diz por que o brasileiro se interessa e pergunta o que falta", () => {
    const m = motivosDoAngulo(
      ["huang", "ellison"],
      {
        huang: {
          fato: "Jensen Huang recebe US$ 1 de salário e fica com ações de US$ 150 bilhões",
          interessa: "mostra como o dono de uma big tech fica rico sem salário, pelas ações, o que muda a conta de quem negocia emprego lá",
          pergunta: "nenhuma",
        },
        ellison: {
          fato: "Larry Ellison defende na Câmara um contrato cujo custo subiu para 27 bilhões",
          interessa: "o homem mais rico do setor de software está explicando onde foi parar o dinheiro de um projeto público",
          pergunta: "que contrato é esse, para que serve e por que o custo subiu?",
        },
      },
      titulos,
    );
    expect(m).toEqual([]);
  });

  it("leva a pergunta à apuração e o briefing a quem escreve; sem briefing, nada", () => {
    const a = { fato: "x", interessa: "y", pergunta: "que contrato é esse?" };
    expect(linhaDaPergunta(a)).toContain("PERGUNTA DO EDITOR-CHEFE: que contrato é esse?");
    expect(linhaDaPergunta({ ...a, pergunta: "nenhuma" })).toBe("");
    expect(blocoDoAngulo(a)).toContain("Se não responde, não invente");
    expect(blocoDoAngulo(undefined)).toBe("");
  });
});
