import { describe, expect, it } from "vitest";
import { dataDaLegenda, ordenarPeloEvento } from "./worker-remoto";
import { coletorAindaBuscando } from "@/lib/server/acervo-externo/worker";

const r = (hash: string, legenda: string, credito = "REUTERS/Fulano") => ({
  hash_url: hash, pauta: "Jensen Huang", legenda_completa: legenda, credito, url_materia: "https://x", data_coleta: "", largura: 2400, altura: 1600,
});

describe("as fotos do banco na ordem do acontecimento (04/12/2026)", () => {
  const agora = new Date("2026-12-04T15:00:00Z");
  const pauta = { titulo: "Lawmakers scrutinize Huang on Nvidia's China ties at Senate hearing", manchete: "Jensen Huang admite no Senado contrabando de chips" };

  it("a foto do depoimento, recente, vem antes do retrato antigo e da foto de arquivo", () => {
    const ordem = ordenarPeloEvento(
      [
        r("a", "Nvidia CEO Jensen Huang poses for a portrait in Santa Clara, California, May 2, 2019."),
        r("b", "Nvidia CEO Jensen Huang speaks at Computex in Taipei, June 1, 2025. REUTERS/File Photo", "REUTERS/Ann Wang/File Photo"),
        r("c", "Nvidia CEO Jensen Huang testifies before a Senate hearing on China ties in Washington, December 3, 2026."),
      ],
      pauta,
      "Jensen Huang",
      agora,
    ).map((x) => x.hash_url);
    expect(ordem[0]).toBe("c");
    expect(ordem.at(-1)).not.toBe("c");
  });

  it("lê a data da legenda da agência", () => {
    expect(dataDaLegenda("in Washington, December 3, 2026. REUTERS")?.toISOString().slice(0, 10)).toBe("2026-12-03");
    expect(dataDaLegenda("sem data")).toBeNull();
  });
});

describe("a foto espera o coletor", () => {
  const agora = new Date("2026-12-04T15:00:00Z");
  const niveis = (estado: string, atualizada: string, online = true) => ({
    termo: "x",
    nivel1_coletor: { online, pauta: { estado, fotos: 0, motivo: null, atualizada } },
    nivel2_banco: { exatas: 0, reserva: 0, mais_recente: null },
    nivel3_apify: { configurado: false, gasto_hoje: 0, teto: 0, disponivel: false },
  });
  it("espera com a pauta pendente ou coletando há menos de 30 minutos", () => {
    expect(coletorAindaBuscando(niveis("coletando", "2026-12-04T14:50:00Z"), agora)).toBe(true);
    expect(coletorAindaBuscando(niveis("pendente", "2026-12-04T14:40:00Z"), agora)).toBe(true);
  });
  it("não espera com o coletor desligado, estado final, prazo vencido ou erro", () => {
    expect(coletorAindaBuscando(niveis("coletando", "2026-12-04T14:50:00Z", false), agora)).toBe(false);
    expect(coletorAindaBuscando(niveis("ok", "2026-12-04T14:59:00Z"), agora)).toBe(false);
    expect(coletorAindaBuscando(niveis("captcha", "2026-12-04T14:59:00Z"), agora)).toBe(false);
    expect(coletorAindaBuscando(niveis("coletando", "2026-12-04T14:00:00Z"), agora)).toBe(false);
    expect(coletorAindaBuscando({ erro: "fora" }, agora)).toBe(false);
  });
});
