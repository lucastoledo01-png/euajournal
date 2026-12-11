import { describe, expect, it } from "vitest";
import { antiexemploDaLinha } from "../aprendizado/antiexemplos";
import { ANTIEXEMPLOS_FIXOS, blocoDaFundacao, blocoDosAntiexemplos } from "./fundacao";

describe("a fundação do perfil (11/12/2026)", () => {
  it("o bloco de antiexemplos traz os marcados no painel antes dos fixos", () => {
    const marcado = antiexemploDaLinha({ ramo: "post", etapa: "texto", motivo: "não explica o contrato", texto_reprovado: "Ellison defende contrato", created_at: "2026-12-12T10:00:00Z" });
    const bloco = blocoDosAntiexemplos([marcado]);
    expect(bloco.indexOf("não explica o contrato")).toBeLessThan(bloco.indexOf(ANTIEXEMPLOS_FIXOS[0].peca));
    expect(blocoDosAntiexemplos()).toContain("óculos do Google");
  });

  it("os óculos do Google são pauta boa: o erro foi a foto e o jeito de contar", () => {
    const oculos = ANTIEXEMPLOS_FIXOS.find((a) => a.peca.includes("óculos"))!;
    expect(oculos.erro).toContain("a pauta era boa");
  });

  it("sem travessão e estável", () => {
    expect(blocoDaFundacao()).toBe(blocoDaFundacao());
    expect(`${blocoDaFundacao()}${blocoDosAntiexemplos()}`).not.toContain("—");
  });
});
