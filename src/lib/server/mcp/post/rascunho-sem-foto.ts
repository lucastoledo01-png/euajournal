import type { SupabaseClient } from "@supabase/supabase-js";
import type { Project } from "@/lib/server/projects";
import { FALTA_A_FOTO, ehRascunhoSemFoto, hashDoRascunhoSemFoto, rascunhoEmAberto } from "@/lib/server/aprovacao/falta-a-foto";
import { cancelar, enfileirar } from "@/lib/server/aprovacao/fila";
import { depsDaFila, projetoDaFila } from "@/lib/server/aprovacao/integracao";
import type { ContextoDeProducao } from "@/lib/server/aprovacao/contrato";

/** Grava e encerra o rascunho sem foto. Ver `aprovacao/falta-a-foto.ts`. */

export type RascunhoSemFoto = {
  storyId: string;
  data: string;
  candidateId: string | null;
  copy: unknown;
  manchete: string;
  legenda: string;
  motivo?: string;
  contexto: ContextoDeProducao;
};

async function linhasDaPauta(client: SupabaseClient, projectId: string, storyId: string) {
  const { data, error } = await client
    .from("social_posts")
    .select("id, status, error_message, content_json")
    .eq("project_id", projectId)
    .eq("story_id", storyId)
    .eq("status", "draft")
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) throw new Error(`os rascunhos da pauta não puderam ser lidos: ${error.message}`);
  return ((data ?? []) as Array<{ id: string; status: string; error_message: string | null; content_json: unknown }>).filter(ehRascunhoSemFoto);
}

/** O rascunho sem foto da pauta que ainda espera, ou null. */
export async function rascunhoDaPauta(client: SupabaseClient, projectId: string, storyId: string): Promise<string | null> {
  return (await linhasDaPauta(client, projectId, storyId)).find(rascunhoEmAberto)?.id ?? null;
}

export async function guardarRascunhoSemFoto(client: SupabaseClient, projeto: Project, r: RascunhoSemFoto): Promise<{ ok: true; postId: string } | { ok: false; error: string }> {
  const p = projetoDaFila(projeto, projeto.id);
  if (!p) return { ok: false, error: "projeto ilegível para a fila" };
  const jaExiste = await rascunhoDaPauta(client, projeto.id, r.storyId);
  if (jaExiste) return { ok: true, postId: jaExiste };
  const { data, error } = await client
    .from("social_posts")
    .insert({
      project_id: projeto.id,
      edition_date: r.data,
      platform: "instagram",
      post_type: "carousel",
      // `draft` e sem horário: o worker não o enxerga, e ele não ocupa vaga do dia.
      status: "draft",
      scheduled_at: null,
      dry_run: false,
      title: r.manchete.slice(0, 300),
      caption: r.legenda,
      slides_manifest: [],
      asset_paths: [],
      story_id: r.storyId,
      candidate_id: r.candidateId,
      generation_version: "social-v2",
      error_message: `${FALTA_A_FOTO}: ${r.motivo ?? "nenhuma candidata serviu"}`,
      content_json: { format: "noticia", falta_a_foto: true, copy: r.copy, contexto_da_refacao: r.contexto },
      updated_at: new Date().toISOString(),
    })
    .select("id")
    .single();
  if (error || !data) return { ok: false, error: `o rascunho sem foto não foi gravado: ${error?.message ?? "sem linha"}` };
  const postId = String((data as { id: string }).id);
  await enfileirar(
    p,
    {
      ramo: "post",
      pecaId: postId,
      hash: hashDoRascunhoSemFoto(r.legenda),
      publicarEm: null,
      avisos: [{ codigo: "FALTA_A_FOTO", detalhe: r.motivo ?? "nenhuma candidata serviu" }],
      resumo: { titulo: r.manchete, texto: r.legenda, imagens: [], contexto: r.contexto } as never,
    },
    depsDaFila(client, p),
  );
  return { ok: true, postId };
}

/** A foto chegou e o post nasceu: o rascunho sai da revisão, cancelado e não apagado. */
export async function encerrarRascunhoSemFoto(client: SupabaseClient, projeto: Project, storyId: string): Promise<void> {
  const p = projetoDaFila(projeto, projeto.id);
  if (!p) return;
  const deps = depsDaFila(client, p);
  for (const l of (await linhasDaPauta(client, projeto.id, storyId)).filter(rascunhoEmAberto)) {
    const motivo = "a foto chegou, e o post completo entrou na fila no lugar deste rascunho";
    const a = await deps.store.porPeca(projeto.id, "post", l.id);
    if (a) await cancelar(p, a.id, motivo, "plataforma", deps);
    else await deps.pecas.retirar("post", l.id, "cancelada", motivo);
  }
}
