import { describe, expect, it } from "vitest";
import { assuntoDesde, marcasDaPauta, REGRA_DA_RELEVANCIA, REGRA_DO_ASSUNTO_ANTIGO } from "./plano";

describe("desde quando o assunto corre (04/12/2026)", () => {
  const agora = new Date("2026-12-04T15:00:00Z");
  const historico = [
    { titulo: "Legendary investor Warren Buffett dies", publicadoEm: "2026-12-01T23:20:00Z" },
    { titulo: "Warren Buffett morre aos 96 anos", publicadoEm: "2026-12-01T23:22:00Z" },
    { titulo: "Senado ouve Jensen Huang sobre chips", publicadoEm: "2026-12-04T09:00:00Z" },
  ];

  it("o perfil de hoje sobre Warren Buffett leva a marca do assunto de 01/12", () => {
    const desde = assuntoDesde("Casa de 1958, Cadillac e Coca-Cola: a vida simples do bilionário Warren Buffett", historico, agora);
    expect(desde).toBe("2026-12-01T23:20:00Z");
    expect(marcasDaPauta({ storyId: "b", titulo: "", fonte: null, publicadoEm: null, eixo: null, pais: null, relevancia: null, veiculos: 0, resumo: "", assuntoDesde: desde! })).toContain(
      "ASSUNTO DESDE 01/12",
    );
  });

  it("assunto que começou hoje não leva marca, nem título sem nome próprio", () => {
    expect(assuntoDesde("Jensen Huang admite contrabando no Senado", historico, agora)).toBeNull();
    expect(assuntoDesde("juros sobem de novo", historico, agora)).toBeNull();
  });

  it("as duas regras do dono estão escritas com os casos reais", () => {
    expect(REGRA_DA_RELEVANCIA).toMatch(/Pé-Grande/);
    expect(REGRA_DA_RELEVANCIA).toMatch(/Rockstar/);
    expect(REGRA_DO_ASSUNTO_ANTIGO).toMatch(/Buffett/);
  });
});
