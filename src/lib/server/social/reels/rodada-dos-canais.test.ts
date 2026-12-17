import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Project } from "@/lib/server/projects";
import { canaisDaRodada, chaveDoTitulo, rodadaAgendadaDosCanais, semRepetidos } from "./rodada-dos-canais";
import { deveRodar, vagaDaRodada } from "@/lib/server/rodada-agendada";
import type { VideoOrdenado } from "./ordem";

const AGORA = Date.parse("2026-12-17T13:20:00Z");
const VAGA = "2026-12-17T12:00:00.000Z";
const linha = (minutosAtras: number, estado: string, vaga = VAGA) => ({
  created_at: new Date(AGORA - minutosAtras * 60_000).toISOString(),
  payload: { vaga, estado },
});

describe("a vaga de 3 em 3 horas", () => {
  it("roda uma vez por vaga", () => {
    expect(vagaDaRodada(AGORA)).toBe(VAGA);
    expect(deveRodar([], AGORA)).toBe(true);
    expect(deveRodar([linha(60, "ok")], AGORA)).toBe(false);
    expect(deveRodar([linha(200, "ok", "2026-12-17T09:00:00.000Z")], AGORA)).toBe(true);
  });
  it("não começa por cima da que está rodando, e retoma a que morreu no deploy", () => {
    expect(deveRodar([linha(2, "iniciada")], AGORA)).toBe(false);
    expect(deveRodar([linha(12, "iniciada")], AGORA)).toBe(true);
  });
  it("para depois de três falhas na mesma vaga", () => {
    expect(deveRodar([linha(12, "falhou")], AGORA)).toBe(true);
    expect(deveRodar([linha(12, "falhou"), linha(30, "falhou"), linha(50, "falhou")], AGORA)).toBe(false);
  });
});

const video = (titulo: string, credito = "Reuters"): VideoOrdenado => ({
  fonte: "youtube", origemId: titulo, permalink: "", urlVideo: null, autor: credito, titulo, legenda: "", publicadoEm: "",
  metricas: { canal: { nome: credito, idioma: "en", credito, id: null } }, notaDaFonte: 1, nota: 1, calorDoAssunto: 0, historia: null,
});

describe("o mesmo vídeo no site e no YouTube", () => {
  it("não entra duas vezes, e o de outro veículo entra", () => {
    const doSite = new Set([chaveDoTitulo("Reuters", "Nvidia cuts Huang's pay to $1")]);
    const r = semRepetidos([video("Nvidia cuts Huang’s pay to $1 | REUTERS"), video("Nvidia cuts Huang's pay to $1", "CNBC"), video("Outro fato")], doSite);
    expect(r.novos.map((v) => v.titulo)).toEqual(["Nvidia cuts Huang's pay to $1", "Outro fato"]);
    expect(r.repetidos).toBe(1);
  });
});

it("a AP fica com o coletor da VPS, que lê o site dela", () => {
  const canal = (credito: string) => ({ id: null, handle: "@x", nome: credito, idioma: "en" as const, credito });
  expect(canaisDaRodada([canal("AP"), canal("Reuters")]).map((c) => c.credito)).toEqual(["Reuters"]);
});

/** O banco de mentira guarda os eventos, como o de verdade. */
function banco() {
  const eventos: Array<{ id: string; created_at: string; payload: Record<string, unknown> }> = [];
  const client = {
    from: () => ({
      select: () => {
        const q = { eq: () => q, gte: () => q, order: () => q, limit: async () => ({ data: [...eventos], error: null }) };
        return q;
      },
      insert: (l: { payload: Record<string, unknown> }) => ({
        select: () => ({
          single: async () => {
            const id = String(eventos.length);
            eventos.push({ id, created_at: new Date(AGORA).toISOString(), payload: l.payload });
            return { data: { id }, error: null };
          },
        }),
      }),
      update: (l: { payload: Record<string, unknown> }) => ({
        eq: async (_c: string, id: string) => {
          eventos[Number(id)].payload = l.payload;
          return { error: null };
        },
      }),
    }),
  } as unknown as SupabaseClient;
  return { client, eventos };
}
const projeto = (reels: string) =>
  ({ id: "p", settings: { capacidades: { reels }, reels: { canais_youtube: [{ handle: "@Reuters", nome: "Reuters", idioma: "en" }] } } }) as unknown as Project;
const desfecho = { achados: 1, foraDoNicho: 0, repetidos: 0, gravados: 1, unidadesDoYoutube: 2, canais: [], avisos: [] };

describe("a rodada agendada", () => {
  it("roda uma vez e grava o desfecho; a chamada do minuto seguinte não repete", async () => {
    const { client, eventos } = banco();
    let vezes = 0;
    const rodar = async () => (vezes++, desfecho);
    expect(await rodadaAgendadaDosCanais(projeto("enforce"), client, { agoraMs: AGORA, rodar })).toBe("rodou");
    expect(await rodadaAgendadaDosCanais(projeto("enforce"), client, { agoraMs: AGORA + 60_000, rodar })).toBe("fora da hora");
    expect(vezes).toBe(1);
    expect(eventos[0].payload).toMatchObject({ vaga: VAGA, estado: "ok", gravados: 1 });
  });
  it("grava o motivo quando falha, e não roda desligada", async () => {
    const { client, eventos } = banco();
    const rodar = async () => Promise.reject(new Error("cota"));
    expect(await rodadaAgendadaDosCanais(projeto("enforce"), client, { agoraMs: AGORA, rodar })).toBe("falhou");
    expect(eventos[0].payload).toMatchObject({ estado: "falhou", erro: "cota" });
    expect(await rodadaAgendadaDosCanais(projeto("off"), client, { agoraMs: AGORA, rodar })).toBe("desligada");
  });
});
