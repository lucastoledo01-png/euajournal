import type { SupabaseClient } from "@supabase/supabase-js";
import { pautasDoPlano, type ItensDoPlano } from "@/lib/server/mcp/dia/plano-store";
import { acrescentarConsultas, termoDaPauta, type ResultadoDasConsultas } from "./consultas";
import { enfileirarNoWorker, workerConfigurado } from "./worker";

export type PautaDoAcervo = { storyId: string; titulo: string; termo: string };

/** As pautas do plano com o termo de busca de cada uma, lidas de `news_candidates`. */
export async function pautasComTermo(
  client: SupabaseClient,
  projectId: string,
  itens: Partial<ItensDoPlano>,
): Promise<PautaDoAcervo[]> {
  const completos: ItensDoPlano = { newsletter: [], artigos: [], posts: [], reels: [], porque: {}, cenas: {}, ...itens };
  const ids = pautasDoPlano(completos);
  if (!ids.length) return [];
  const { data, error } = await client
    .from("news_candidates")
    .select("story_id, title, actors")
    .eq("project_id", projectId)
    .in("story_id", ids);
  if (error) throw new Error(`as pautas do plano não puderam ser lidas: ${error.message}`);
  const porId = new Map((data ?? []).map((l) => [String(l.story_id), l]));
  return ids.map((id) => {
    const l = porId.get(id);
    const atores = Array.isArray(l?.actors) ? (l.actors as unknown[]).map(String) : [];
    return {
      storyId: id,
      titulo: String(l?.title ?? id),
      termo: termoDaPauta({ storyId: id, atores, cena: completos.cenas[id]?.consulta, titulo: String(l?.title ?? "") }),
    };
  });
}

/**
 * O que a aprovação do plano chama: põe os termos na fila do Acervo Worker
 * e, com ACERVO_PATH, no `queries.txt` do acervo. Nunca derruba a aprovação: sem ACERVO_PATH ou com falha, devolve o
 * motivo e o plano segue aprovado.
 */
export async function registrarConsultasDoPlano(
  client: SupabaseClient,
  projectId: string,
  itens: Partial<ItensDoPlano>,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ResultadoDasConsultas> {
  const temPasta = Boolean((env.ACERVO_PATH ?? "").trim());
  if (!temPasta && !workerConfigurado(env)) return { ok: false, motivo: "ACERVO_PATH e ACERVO_WORKER_URL não configurados" };
  try {
    const pautas = await pautasComTermo(client, projectId, itens);
    /*
     * Nível 1 dos quatro (03/12/2026): as pautas aprovadas vão para a fila do
     * coletor no Acervo Worker, que o computador de quem produz o dia lê.
     */
    if (workerConfigurado(env)) {
      const fila = await enfileirarNoWorker(pautas.map((p) => ({ termo: p.termo, storyId: p.storyId })), env);
      if (!temPasta) {
        return fila.ok
          ? { ok: true, acrescentados: pautas.map((p) => p.termo).filter(Boolean), arquivo: "fila do Acervo Worker" }
          : { ok: false, motivo: `a fila do Acervo Worker falhou: ${fila.motivo}` };
      }
    }
    return await acrescentarConsultas(
      pautas.map((p) => p.termo),
      env,
    );
  } catch (erro) {
    return { ok: false, motivo: erro instanceof Error ? erro.message : String(erro) };
  }
}
