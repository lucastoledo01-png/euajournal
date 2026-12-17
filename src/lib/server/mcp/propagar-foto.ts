import type { SupabaseClient } from "@supabase/supabase-js";
import type { Aprovacao, Ramo } from "@/lib/server/aprovacao/contrato";
import type { DepsDaFila, ProjetoDaFila } from "@/lib/server/aprovacao/fila";
import { avisosComAFoto, gravarComAFila } from "@/lib/server/aprovacao/manutencao";
import type { AssetVisual } from "@/lib/server/visual/tipos";

/**
 * Uma foto por pauta, em todos os canais (08/12/2026).
 *
 * Decisão do dono, com estas palavras: "pediu pra trocar imagem de post, deve
 * trocar na newsletter, no portal em todas outras pautas". Isto DESFAZ a regra
 * de 06/10/2026 ("a foto refeita é da peça, não da pauta"), registrada em
 * `decisoes.md`: o dono mudou de ideia depois de ver o mesmo assunto com fotos
 * diferentes no post, na matéria e no e-mail.
 *
 * Quem pede a troca (o dono pelo `trocar_imagem`, o revisor de arte, a foto
 * entregue de novo) chama esta função, e a foto nova vai para:
 *
 *   imagem_da_pauta   a foto da pauta, que é a que o canal que ainda não
 *                     escreveu vai ler;
 *   post              a capa, e a arte recongelada;
 *   matéria           a capa, com a legenda e o crédito da foto nova;
 *   newsletter        só a foto desta história, e o HTML redesenhado.
 *
 * A aprovação: peça APROVADA e ainda não liberada continua aprovada, com o
 * hash da versão nova (decisão do dono no mesmo dia: a troca foi pedida por
 * ele). Quem confere a peça nova é o revisor de arte do canal, e a reprovação
 * dele devolve a peça a `aguardando`. Peça aguardando continua aguardando,
 * com o hash novo. Peça sendo refeita não é tocada. Newsletter já enviada e
 * post já publicado não mudam.
 */

export type PecaDaPauta = { aprovacao: Aprovacao };

export type DesfechoDaPropagacao = { ramo: Ramo; pecaId: string; ok: boolean; motivo: string };

export type DepsDaPropagacao = {
  /** As peças da pauta na fila, de qualquer canal, já sem a que pediu a troca. */
  pecasDaPauta: (projectId: string, storyId: string) => Promise<Aprovacao[]>;
  gravarFotoDaPauta: (projectId: string, storyId: string, asset: AssetVisual) => Promise<void>;
  /** Grava a foto na peça (capa do post e arte, capa da matéria, foto da história na newsletter). Erro volta como texto. */
  trocarNaPeca: (a: Aprovacao, storyId: string, asset: AssetVisual) => Promise<string | null>;
  fila: Pick<DepsDaFila, "store" | "pecas">;
};

/** Grava respeitando a fila, e mantendo a aprovação do dono quando ela existe. */
export async function gravarMantendoAprovacao(
  projeto: ProjetoDaFila,
  a: Aprovacao,
  fila: Pick<DepsDaFila, "store" | "pecas">,
  gravar: () => Promise<string | null>,
  foto?: AssetVisual,
): Promise<{ ok: boolean; motivo: string }> {
  if (a.estado === "refazendo") return { ok: false, motivo: "a peça está sendo refeita; a foto entra quando a refação voltar" };
  if (a.ramo === "newsletter" && a.liberadoEm) return { ok: false, motivo: "a newsletter já foi enviada" };
  if (a.estado === "aprovada" && !a.liberadoEm) {
    const erro = await gravar();
    if (erro) return { ok: false, motivo: erro };
    const peca = await fila.pecas.ler(a.ramo, a.pecaId);
    if (!peca) return { ok: true, motivo: "foto trocada, mas a peça não foi relida para a fila" };
    const linha = await fila.store.atualizar(a.id, { hashArtefato: peca.hashAtual, avisos: avisosComAFoto(a.avisos, peca, foto) }, ["aprovada"]);
    return linha
      ? { ok: true, motivo: "foto trocada, aprovação mantida (a troca foi pedida pelo dono)" }
      : { ok: true, motivo: "foto trocada; a aprovação mudou de estado no meio, confira no painel" };
  }
  const d = await gravarComAFila({ projeto, ramo: a.ramo, pecaId: a.pecaId, deps: fila, gravar, ...(foto ? { foto } : {}) });
  return { ok: d.gravou, motivo: d.motivo };
}

/** Leva a foto nova da pauta a todas as peças dela, menos a `origem` (que quem chamou já trocou). */
export async function propagarFotoDaPauta(
  projeto: ProjetoDaFila,
  storyId: string,
  asset: AssetVisual,
  deps: DepsDaPropagacao,
  origem?: { ramo: Ramo; pecaId: string },
  opcoes: { fotoJaGravada?: boolean } = {},
): Promise<DesfechoDaPropagacao[]> {
  // A entrega da foto já gravou a pauta com o resultado completo (foco, conferência); não sobrescreve.
  if (!opcoes.fotoJaGravada) await deps.gravarFotoDaPauta(projeto.id, storyId, asset);
  const pecas = (await deps.pecasDaPauta(projeto.id, storyId)).filter(
    (a) => !(origem && a.ramo === origem.ramo && a.pecaId === origem.pecaId),
  );
  const desfechos: DesfechoDaPropagacao[] = [];
  for (const a of pecas) {
    if (a.ramo !== "post" && a.ramo !== "artigo" && a.ramo !== "newsletter") continue;
    if (["cancelada", "descartada", "reprovada"].includes(a.estado)) continue;
    try {
      const r = await gravarMantendoAprovacao(projeto, a, deps.fila, () => deps.trocarNaPeca(a, storyId, asset), a.ramo === "newsletter" ? undefined : asset);
      desfechos.push({ ramo: a.ramo, pecaId: a.pecaId, ...r });
    } catch (e) {
      desfechos.push({ ramo: a.ramo, pecaId: a.pecaId, ok: false, motivo: e instanceof Error ? e.message : String(e) });
    }
  }
  return desfechos;
}

/** As peças da pauta na fila: o post pela `story_id` da linha; matéria e newsletter pelo contexto gravado na fila. */
export function pecasDaPautaNoBanco(client: SupabaseClient, store: Pick<DepsDaFila, "store">["store"]) {
  return async (projectId: string, storyId: string): Promise<Aprovacao[]> => {
    const ids = new Set<string>();
    const { data: posts } = await client
      .from("social_posts")
      .select("id")
      .eq("project_id", projectId)
      .eq("story_id", storyId)
      .neq("status", "published");
    const achadas: Aprovacao[] = [];
    for (const p of (posts ?? []) as Array<{ id: string }>) {
      const a = await store.porPeca(projectId, "post", p.id);
      if (a && !ids.has(a.id)) {
        ids.add(a.id);
        achadas.push(a);
      }
    }
    const { data: linhas } = await client
      .from("aprovacoes")
      .select("id")
      .eq("project_id", projectId)
      .in("ramo", ["artigo", "newsletter"])
      .contains("resumo", { contexto: { pautas: [{ storyId }] } });
    for (const l of (linhas ?? []) as Array<{ id: string }>) {
      if (ids.has(l.id)) continue;
      const a = await store.porId(l.id);
      if (a) {
        ids.add(a.id);
        achadas.push(a);
      }
    }
    return achadas;
  };
}
