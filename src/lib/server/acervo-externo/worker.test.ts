import { describe, expect, it } from "vitest";
import { textoDosNiveis, type EstadoDosNiveis } from "./worker";

const base = (coletor: EstadoDosNiveis["nivel1_coletor"]): EstadoDosNiveis => ({
  termo: "Jensen Huang",
  nivel1_coletor: coletor,
  nivel2_banco: { exatas: 3, reserva: 1, mais_recente: "2026-12-03T10:00:00" },
  nivel3_apify: { configurado: true, gasto_hoje: 10, teto: 10, disponivel: false },
});

describe("o texto dos quatro níveis que o Claude lê na tarefa da foto", () => {
  it("coletor offline e Apify esgotado aparecem como tal, com a regra da descida", () => {
    const t = textoDosNiveis("Jensen Huang", base({ online: false, segundos_desde_o_ultimo_sinal: 900, pauta: null }));
    expect(t).toContain("OFFLINE (último sinal há 900 s)");
    expect(t).toContain("3 foto(s) da pauta, 1 de reserva, a mais recente de 2026-12-03");
    expect(t).toContain("ESGOTADO");
    expect(t).toContain("VOCÊ DECIDE A DESCIDA");
  });

  it("captcha relatado pelo coletor chega com o motivo", () => {
    const t = textoDosNiveis(
      "Jensen Huang",
      base({ online: true, nome: "mac-bruna", pauta: { estado: "captcha", fotos: 0, motivo: "DataDome", atualizada: "" } }),
    );
    expect(t).toContain("online (mac-bruna); pauta captcha, motivo: DataDome");
  });

  it("worker fora do ar manda seguir pelo nível 4", () => {
    expect(textoDosNiveis("x", { erro: "worker inalcançável" })).toContain("nível 4");
  });
});

describe("a recusa do worker na rota pública", () => {
  it("4xx do worker passa adiante; falha de rede e 5xx viram 502", async () => {
    const { statusDaRecusa } = await import("./worker");
    expect(statusDaRecusa({ status: 400 })).toBe(400);
    expect(statusDaRecusa({ status: 500 })).toBe(502);
    expect(statusDaRecusa({})).toBe(502);
  });
});
