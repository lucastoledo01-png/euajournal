import type { SupabaseClient } from "@supabase/supabase-js";
import type { Aprovacao } from "@/lib/server/aprovacao/contrato";
import { DECISOR_AUTOMATICO } from "@/lib/server/aprovacao/contrato";
import { traduzirAviso } from "@/lib/server/aprovacao/avisos-legiveis";
import { aprovar, type DepsDaFila, type ProjetoDaFila } from "@/lib/server/aprovacao/fila";
import { automaticoDesde, modoDaFila, modoDoRamo } from "@/lib/server/aprovacao/modo";
import { ehMotorClaude } from "../motor";
import { pecaParaRevisar } from "./deps";
import { RevisaoDaArteSchema, TIPO_DA_REVISAO, type CanalDaRevisao } from "./revisao-da-arte";
import { TIPO_DA_REVISAO_DO_REEL } from "../reels/revisor";

/**
 * A aprovação automática no motor Claude (17/12/2026, decisão do dono).
 *
 * Aprova sozinha a peça que não tem aviso a conferir e que o revisor aprovou NESTA
 * versão. A peça entra na fila antes de o revisor olhar, então aprovar na
 * entrada publicaria arte sem revisão. Sem prova, espera: revisão aberta,
 * versão trocada depois da revisão, leitura que falhou.
 *
 * Aviso não segura mais (21/12/2026, decisão do dono no recesso de férias): foto
 * sem licença, notícia velha e arte reprovada três vezes ficavam esperando o
 * dono, e nove peças se perderam em quatro dias. A peça sai com o aviso gravado
 * na linha da fila, para o dono ler depois. A arte reprovada três vezes sai sem
 * a prova do revisor, porque a terceira reprovação já é o fim da refação.
 */

/** O que falta para aprovar, ou null quando a peça está provada. */
export type ProvaDosRevisores = (a: Aprovacao) => Promise<string | null>;

type LinhaDeTarefa = { estado: string; material: Record<string, unknown> | null; resultado: unknown };

/** Pura: a última revisão aprova esta versão? */
export function faltaNaArte(ultima: LinhaDeTarefa | null, versao: string): string | null {
  if (!ultima) return "o revisor de arte ainda não olhou";
  if (ultima.estado !== "entregue") return "a revisão de arte está aberta";
  const r = RevisaoDaArteSchema.safeParse(ultima.resultado);
  if (!r.success || !r.data.aprovada) return "o revisor de arte reprovou";
  return String(ultima.material?.versao ?? "") === versao && versao ? null : "a peça mudou depois da revisão de arte";
}

/** Pura: a revisão do vídeo pronto terminou sem falha? */
export function faltaNoReel(ultima: LinhaDeTarefa): string | null {
  if (ultima.estado !== "entregue") return "a revisão do vídeo está aberta";
  const falhas = (ultima.resultado as { falhas?: unknown } | null)?.falhas;
  return Array.isArray(falhas) && falhas.length === 0 ? null : "o revisor de vídeo reprovou";
}

export function provaDosRevisores(client: SupabaseClient, projectId: string): ProvaDosRevisores {
  const ultima = async (tipo: string, chave: string): Promise<LinhaDeTarefa | null> => {
    const { data, error } = await client
      .from("tarefas_do_claude")
      .select("estado, material, resultado")
      .eq("project_id", projectId)
      .eq("tipo", tipo)
      .like("chave", chave)
      .neq("estado", "cancelada")
      .order("criada_em", { ascending: false })
      .limit(1);
    if (error) throw new Error(error.message);
    return ((data ?? [])[0] as LinhaDeTarefa | undefined) ?? null;
  };
  const arte = async (storyId: string, canal: CanalDaRevisao, data: string) => {
    const peca = await pecaParaRevisar(client, projectId, data, storyId, canal, true);
    return peca ? faltaNaArte(await ultima(TIPO_DA_REVISAO, `${storyId}#arte-${canal}#%`), peca.versao) : "não há arte para conferir";
  };

  return async (a) => {
    // O plano só chega à fila depois do revisor de pauta.
    if (a.ramo === "plano") return null;
    if (a.ramo === "post") {
      const { data, error } = await client.from("social_posts").select("story_id, edition_date").eq("id", a.pecaId).maybeSingle();
      if (error) throw new Error(error.message);
      const reel = await ultima(TIPO_DA_REVISAO_DO_REEL, `%#revisor#${a.pecaId}`);
      if (reel) return faltaNoReel(reel);
      const l = data as { story_id: string | null; edition_date: string | null } | null;
      return l?.story_id && l.edition_date ? arte(l.story_id, "post", l.edition_date) : "o post não diz de que pauta é";
    }
    const pautas = ((a.resumo as { contexto?: { pautas?: Array<{ storyId?: string }> } }).contexto?.pautas ?? []).map((p) => p.storyId).filter((id): id is string => Boolean(id));
    if (!pautas.length) return "a peça não diz de que pauta é";
    for (const id of pautas) {
      const falta = await arte(id, a.ramo, "");
      if (falta) return falta;
    }
    return null;
  };
}

/**
 * Pura: este aviso precisa do dono? O que a plataforma já resolveu (trecho
 * apagado, assunto descartado) não precisa. "Nome não conferido" de UMA palavra
 * também não: em 12 dias foram quase só palavras comuns em começo de frase
 * ("Quanto", "Foram", "Item"), e ele retinha quase toda matéria.
 */
export function avisoRetem(v: Aprovacao["avisos"][number], ramo: Aprovacao["ramo"]): boolean {
  if (/^nome não conferido:\s*"[^\s"]+"$/.test(v.detalhe.trim())) return false;
  return traduzirAviso(v, ramo).gravidade === "confira";
}

/** Pura: o revisor de arte já reprovou a peça três vezes e a mandou ao dono. */
export function artePassouDoLimite(a: Pick<Aprovacao, "avisos">): boolean {
  return a.avisos.some((v) => v.codigo === "REVISAO_DA_ARTE");
}

export type DesfechoAutomatico = { aprovadas: string[]; esperando: Array<{ id: string; motivo: string }> };

export async function aprovarPelosRevisores(projeto: ProjetoDaFila, deps: DepsDaFila, prova: ProvaDosRevisores): Promise<DesfechoAutomatico> {
  const r: DesfechoAutomatico = { aprovadas: [], esperando: [] };
  if (modoDaFila(projeto) !== "enforce" || !ehMotorClaude(projeto)) return r;
  const desde = automaticoDesde(projeto);
  if (!Number.isFinite(desde)) return r;
  const agora = deps.agora ? deps.agora() : Date.now();
  /** Um aviso por peça. A newsletter tem o dela no ciclo da fila, na hora do envio. */
  const reter = async (a: Aprovacao, motivo: string, avisar: boolean) => {
    r.esperando.push({ id: a.id, motivo });
    if (!avisar || a.ramo === "newsletter" || a.avisadoEm) return;
    await deps.alertar?.("warning", "Peça retida: precisa de você", `${a.resumo.titulo ?? a.ramo} (${a.ramo}) não foi aprovada sozinha: ${motivo}. Decida no painel.`);
    await deps.store.atualizar(a.id, { avisadoEm: new Date(agora).toISOString() }, ["aguardando"]);
  };
  for (const a of await deps.store.abertas(projeto.id)) {
    if (a.estado !== "aguardando" || modoDoRamo(projeto, a.ramo) !== "automatico" || !(Date.parse(a.createdAt) >= desde)) continue;
    // Sem prova o Claude ainda pode estar revisando: só vira aviso quando a hora de sair chegou.
    const naHora = Boolean(a.publicarEm) && Date.parse(a.publicarEm!) <= agora;
    try {
      const falta = artePassouDoLimite(a) ? null : await prova(a);
      if (falta) {
        await reter(a, falta, naHora);
        continue;
      }
      const d = await aprovar(projeto, a.id, DECISOR_AUTOMATICO, deps, { automatica: true });
      if (d.ok) r.aprovadas.push(a.id);
      else await reter(a, d.motivo, naHora);
    } catch (e) {
      r.esperando.push({ id: a.id, motivo: `não deu para conferir: ${e instanceof Error ? e.message : String(e)}` });
    }
  }
  return r;
}
