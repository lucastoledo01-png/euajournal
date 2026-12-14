import { describe, expect, it } from "vitest";
import { motivosDaPonte } from "./plano";
import type { Angulo } from "./angulo";

/*
 * A porta da relevância (12/12/2026). Os textos são os títulos reais do dia:
 * se o Reel de Trump e Warsh passar aqui, a porta não faz nada.
 */
const TRUMP = "Trump says Fed Chair Warsh 'doesn't want to take on the board' a day after a rate hike";
const CRAMER = "Jim Cramer says the Fed should hold rates steady through the spring";
const ELLISON = "Larry Ellison defends $27 billion contract before House committee";
const OCULOS = "Google unveils Android XR smart glasses with Gemini built in";
const EMBRAER = "Embraer wins US order for 40 jets as American regional carriers expand";
const ALUGUEL = "Rents in Miami rise 9% as inventory shrinks";

const textos = new Map([
  ["trump", TRUMP],
  ["cramer", CRAMER],
  ["ellison", ELLISON],
  ["oculos", OCULOS],
  ["embraer", EMBRAER],
  ["aluguel", ALUGUEL],
]);

const angulo = (o: Partial<Angulo>): Angulo => ({
  fato: "Fato com quem, o quê e quanto, longo o bastante",
  interessa: "Mexe com o dólar e com o bolso de quem planeja a vida nos EUA",
  pergunta: "nenhuma",
  ...o,
});

describe("a porta da relevância", () => {
  it("recusa Trump e Warsh com o interessa bem escrito e a cadeia de consequência", () => {
    const m = motivosDaPonte(["trump"], { trump: angulo({ ponte: "custo_de_vida", prova: "a day after a rate hike" }) }, textos);
    expect(m.join(" ")).toContain("não mostra a ponte");
    expect(m.join(" ")).toContain("troque a pauta");
  });

  it("recusa Trump e Warsh pela fama, pelo Fed como assunto de massa e pela prova inventada", () => {
    expect(motivosDaPonte(["trump"], { trump: angulo({ ponte: "empresa_ou_produto", prova: "Trump says Fed Chair Warsh" }) }, textos)).toHaveLength(1);
    expect(motivosDaPonte(["trump"], { trump: angulo({ ponte: "brasil", prova: "o dólar sobe" }) }, textos).join(" ")).toContain("não está no texto");
    expect(motivosDaPonte(["trump"], { trump: angulo({}) }, textos).join(" ")).toContain(".ponte");
  });

  it("recusa Cramer sobre o Fed e Ellison sem prova", () => {
    expect(motivosDaPonte(["cramer"], { cramer: angulo({ ponte: "custo_de_vida", prova: "hold rates steady" }) }, textos)).toHaveLength(1);
    expect(motivosDaPonte(["ellison"], { ellison: angulo({ ponte: "empresa_ou_produto", prova: "Larry Ellison" }) }, textos)).toHaveLength(1);
  });

  it("aceita os óculos do Google, a Embraer e o aluguel em Miami", () => {
    const a = {
      oculos: angulo({ ponte: "empresa_ou_produto", prova: "Google unveils Android XR smart glasses" }),
      embraer: angulo({ ponte: "brasil", prova: "Embraer wins US order for 40 jets" }),
      aluguel: angulo({ ponte: "custo_de_vida", prova: "“Rents in Miami rise 9%”" }),
    } as Record<string, Angulo>;
    expect(motivosDaPonte(["oculos", "embraer", "aluguel"], a, textos)).toEqual([]);
  });

  it("não cobra o briefing que falta (já é motivo do ângulo)", () => {
    expect(motivosDaPonte(["trump"], {}, textos)).toEqual([]);
  });
});

describe("a ponte de 14/12/2026", () => {
  it("o real com cifrão prova a ponte Brasil", () => {
    const textos = new Map([["az", "A AstraZeneca está perto de fechar um acordo de cerca de US$ 10 bilhões (R$ 57,4 bilhões) para comprar a Rhythm"]]);
    expect(motivosDaPonte(["az"], { az: angulo({ ponte: "brasil", prova: "R$ 57,4 bilhões" }) }, textos)).toEqual([]);
  });

  it("os aplicativos da Meta provam a ponte de produto", () => {
    const textos = new Map([["meta", "Instagram, Facebook, WhatsApp Recovering From Global Outage"]]);
    expect(motivosDaPonte(["meta"], { meta: angulo({ ponte: "empresa_ou_produto", prova: "Instagram, Facebook, WhatsApp" }) }, textos)).toEqual([]);
  });
});
