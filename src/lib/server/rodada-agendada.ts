import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * A rodada de 3 em 3 horas que o relógio da publicação dispara (17/12/2026).
 *
 * Saiu de `rodada-dos-canais.ts` quando a coleta de notícias passou a ter a
 * mesma agenda. A linha em `platform_events` é gravada ANTES do trabalho: é ela
 * que impede a segunda chamada de começar a mesma rodada, e é ela que a retoma
 * depois de um deploy.
 */
export const HORAS_ENTRE_RODADAS = 3;
const MS_DA_RODADA = HORAS_ENTRE_RODADAS * 3_600_000;
const TENTATIVAS = 3;
/** Rodada iniciada e sem desfecho depois disto morreu com o processo (deploy no meio). */
const MS_PARA_REPETIR = 10 * 60_000;

export type LinhaDaRodada = { created_at: string; payload: { vaga?: string; estado?: string } | null };

/** A vaga da rodada: 0h, 3h, 6h... em UTC, que são 21h, 0h, 3h... em Brasília. */
export function vagaDaRodada(agoraMs: number): string {
  return new Date(Math.floor(agoraMs / MS_DA_RODADA) * MS_DA_RODADA).toISOString();
}

/** Pura: a rodada desta vaga deve começar agora? */
export function deveRodar(linhas: LinhaDaRodada[], agoraMs: number): boolean {
  const daVaga = linhas.filter((l) => l.payload?.vaga === vagaDaRodada(agoraMs));
  if (daVaga.some((l) => l.payload?.estado === "ok")) return false;
  if (daVaga.length >= TENTATIVAS) return false;
  return daVaga.every((l) => agoraMs - Date.parse(l.created_at) >= MS_PARA_REPETIR);
}

/** Começa a rodada da vaga, se ninguém começou. Nunca levanta. */
export async function rodarNaVaga(
  client: SupabaseClient,
  evento: string,
  projectId: string,
  trabalho: () => Promise<Record<string, unknown>>,
  agoraMs = Date.now(),
): Promise<"rodou" | "falhou" | "fora da hora"> {
  const vaga = vagaDaRodada(agoraMs);
  try {
    const { data, error } = await client
      .from("platform_events")
      .select("created_at, payload")
      .eq("event_type", evento)
      .eq("project_id", projectId)
      .gte("created_at", vaga)
      .order("created_at", { ascending: false })
      .limit(10);
    if (error) throw new Error(error.message);
    if (!deveRodar((data ?? []) as LinhaDaRodada[], agoraMs)) return "fora da hora";

    const inicio = await client
      .from("platform_events")
      .insert({ event_type: evento, project_id: projectId, payload: { vaga, estado: "iniciada" } })
      .select("id")
      .single();
    if (inicio.error) throw new Error(inicio.error.message);
    const fechar = (payload: Record<string, unknown>) =>
      client.from("platform_events").update({ payload: { vaga, ...payload } }).eq("id", (inicio.data as { id: string }).id);
    try {
      const desfecho = await trabalho();
      const { error: erroAoFechar } = await fechar({ estado: "ok", ...desfecho });
      if (erroAoFechar) throw new Error(erroAoFechar.message);
      return "rodou";
    } catch (e) {
      await fechar({ estado: "falhou", erro: e instanceof Error ? e.message : String(e) });
      return "falhou";
    }
  } catch (e) {
    console.error(`[RODADA] ${evento}:`, e instanceof Error ? e.message : e);
    return "falhou";
  }
}
