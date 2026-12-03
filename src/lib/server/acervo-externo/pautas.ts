import type { SupabaseClient } from "@supabase/supabase-js";
import { pautasDoPlano, type ItensDoPlano } from "@/lib/server/mcp/dia/plano-store";
import { acrescentarConsultas, termoDaPauta, type ResultadoDasConsultas } from "./consultas";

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
      termo: termoDaPauta({ storyId: id, atores, cena: completos.cenas[id]?.consulta }),
    };
  });
}

/**
 * O que a aprovação do plano chama: escreve os termos no `queries.txt` do
 * acervo. Nunca derruba a aprovação: sem ACERVO_PATH ou com falha, devolve o
 * motivo e o plano segue aprovado.
 */
export async function registrarConsultasDoPlano(
  client: SupabaseClient,
  projectId: string,
  itens: Partial<ItensDoPlano>,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ResultadoDasConsultas> {
  if (!(env.ACERVO_PATH ?? "").trim()) return { ok: false, motivo: "ACERVO_PATH não configurado" };
  try {
    const pautas = await pautasComTermo(client, projectId, itens);
    return await acrescentarConsultas(
      pautas.map((p) => p.termo),
      env,
    );
  } catch (erro) {
    return { ok: false, motivo: erro instanceof Error ? erro.message : String(erro) };
  }
}
