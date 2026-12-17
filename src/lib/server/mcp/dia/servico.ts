import type { SupabaseClient } from "@supabase/supabase-js";
import { previaParaOClaude } from "../previa";
import { projectToday } from "@/lib/server/projects";
import { criarCandidatosStore } from "@/lib/server/editorial/candidatos-store";
import { gravarImagemDaPauta } from "@/lib/server/visual/acervo/imagem-da-pauta";
import { enfileirar } from "@/lib/server/aprovacao/fila";
import { depsDaFila, projetoDaFila } from "@/lib/server/aprovacao/integracao";
import { hashDoPlano } from "@/lib/server/aprovacao/hash";
import { candidatosSupabase } from "@/lib/server/social/reels/candidatos";
import { linkDoPainel } from "../dia";
import { entregarEscritaDoReel, TIPO_DA_ESCRITA_DO_REEL } from "../reels/tarefa";
import { TIPOS_DO_DIA_QUE_EXPIRAM, tarefasSupabase, type Tarefa } from "../tarefas-store";
import type { AcessoDoMcp } from "../tokens";
import { entregarTarefaDoArtigo } from "../artigo/fluxo";
import { entregarTarefaDaNewsletter, TIPOS_DA_NEWSLETTER } from "../newsletter/fluxo";
import { depsDaNewsletter, depsDoArtigo, depsDoDiretor } from "./deps";
import { pautaDaTarefa, pedirComplemento, proximoPassoDoDia, type PassoDoDia } from "./diretor";
import { entregarComplemento, TIPO_DO_COMPLEMENTO } from "./complemento";
import { adicionarLinkAoDia, candidataDoLinkSupabase, lerPedidoDoLink } from "./link";
import { entregarFoto, TIPO_DA_FOTO, type MaterialDaFoto } from "./fotos";
import { entregarPacote, TIPO_DO_PACOTE } from "./pacotes";
import { entregarPlano, TIPO_DO_PLANO, type DepsDoPlano } from "./plano";
import { entregarPerecidade, passarPelaPerecidade, TIPO_DA_PERECIDADE } from "./perecidade";
import { perecidadeSupabase } from "./perecidade-store";
import { fatiaDeVidaNosEua } from "./relevancia";
import { resolverCapacidade } from "@/lib/server/capacidades";
import { planosSupabase } from "./plano-store";
import { abrirLeituraDoReel, entregarLeituraFria } from "./leitura";
import { TIPO_DA_LEITURA_FRIA } from "../leitor-frio";
import { entregarRevisaoDoReel, TIPO_DA_REVISAO_DO_REEL } from "../reels/revisor";
import { entregarTriagem, TIPO_DA_TRIAGEM } from "./triagem";
import { entregarRevisao, TIPO_DA_REVISAO, type CanalDaRevisao, type DepsDaEntregaDaRevisao, type MaterialDaRevisao } from "./revisao-da-arte";
import type { Aprovacao } from "@/lib/server/aprovacao/contrato";
import { DIAS_PARA_ACHAR_VAGA, somarDias } from "@/lib/server/social/proxima-vaga";
import { comInstrucoesDoProjeto } from "@/lib/server/instrucoes";

/**
 * O dia pelo Claude no MCP (29/10/2026): `fazer_o_dia`, `aguardar` e a entrega
 * de qualquer tarefa do dia. Toda resposta traz o próximo passo, para o Claude
 * seguir sozinho até o fim: tarefa, aguardar ou pronto.
 */

const DIAS_SEM_REPETIR_FOTO = 30;

async function lerImagemDaPautaAtual(client: SupabaseClient, projectId: string, storyId: string): Promise<string | null> {
  const { lerImagemDaPauta } = await import("@/lib/server/visual/acervo/imagem-da-pauta");
  const { identidadeDaImagem } = await import("@/lib/imagem-da-capa");
  const r = await lerImagemDaPauta(client, projectId, storyId).catch(() => null);
  return r?.asset?.imageUrl ? identidadeDaImagem(r.asset.imageUrl) : null;
}

type Resposta = { ok: true; [chave: string]: unknown } | { ok: false; error: string; status: number };
type Imagem = { mime: string; base64: string };

function dataOuHoje(data: unknown, acesso: AcessoDoMcp): string | null {
  if (data === undefined || data === null || data === "") return projectToday(acesso.projeto);
  return typeof data === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data) ? data : null;
}

async function baixarImagem(url: string): Promise<Imagem | null> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) return null;
    const buffer = Buffer.from(await r.arrayBuffer());
    // Reduzida a 1280 px: oito originais inteiros passaram de 16 MB em 09/12.
    return await previaParaOClaude(buffer, r.headers.get("content-type")?.split(";")[0] ?? "image/jpeg");
  } catch {
    return null;
  }
}

/** A tarefa como o Claude a recebe: sem o peso que só a plataforma usa, e com as fotos como imagem. */
export async function tarefaParaOClaude(t: Tarefa): Promise<{ tarefa: Record<string, unknown>; imagens: Imagem[] }> {
  let material: unknown = t.material;
  const imagens: Imagem[] = [];
  if (t.tipo === TIPO_DA_FOTO) {
    const m = t.material as unknown as MaterialDaFoto;
    material = { storyId: m.storyId, titulo: m.titulo, candidatas: m.candidatas.map(({ indice, papel, fonte, credito }) => ({ indice, papel, fonte, credito })) };
    for (const c of m.candidatas) {
      const img = await baixarImagem(c.previa);
      if (img) imagens.push(img);
    }
  } else if (t.tipo === "escrever_artigo") {
    material = { storyId: (t.material as { storyId?: string }).storyId };
  } else if (t.tipo === TIPO_DA_REVISAO) {
    const m = t.material as unknown as MaterialDaRevisao;
    material = { storyId: m.storyId, canal: m.canal, rodada: m.rodada, imagens: m.imagens.map((i, n) => `[${n}] ${i.rotulo}`) };
    imagens.push(...(await imagensDaRevisao(m)));
  }
  return {
    tarefa: { id: t.id, tipo: t.tipo, estado: t.estado, motivos: t.motivos, instrucao: t.instrucao, material, esquema: t.esquema },
    imagens,
  };
}

/** O que ficou de fora do dia, com o motivo: nada some em silêncio (06/11/2026). */
function avisosDo(passo: PassoDoDia): { avisos?: string[] } {
  return passo.avisos?.length ? { avisos: passo.avisos } : {};
}

async function passoParaOClaude(passo: PassoDoDia, acesso: AcessoDoMcp): Promise<Record<string, unknown>> {
  if (passo.tipo === "tarefa") {
    const { tarefa, imagens } = await tarefaParaOClaude(passo.tarefa);
    return { passo: "tarefa", etapa: passo.etapa, resumo: passo.resumo, tarefa, imagens, ...avisosDo(passo) };
  }
  if (passo.tipo === "aguardar") {
    return { passo: "aguardar", etapa: passo.etapa, motivo: passo.motivo, painel: linkDoPainel(acesso.projeto.slug), ...avisosDo(passo) };
  }
  return { passo: "pronto", resumo: passo.resumo, painel: linkDoPainel(acesso.projeto.slug), ...avisosDo(passo) };
}

export async function fazerODia(acesso: AcessoDoMcp, args: { data?: unknown }, client: SupabaseClient): Promise<Resposta> {
  const data = dataOuHoje(args.data, acesso);
  if (!data) return { ok: false, status: 400, error: "data inválida: use AAAA-MM-DD" };
  /*
   * A triagem, o plano e a newsletter abandonados de dias que passaram são
   * encerrados (02/12/2026): a triagem de 29/11 voltou no dia 02/12 com
   * notícias velhas e misturou os dois dias. Só dias ANTES de hoje: o dia de
   * amanhã pedido hoje não encerra nada do dia de hoje.
   */
  const hoje = projectToday(acesso.projeto);
  await tarefasSupabase(client)
    .cancelarAbandonadas(acesso.projeto.id, data < hoje ? data : hoje, TIPOS_DO_DIA_QUE_EXPIRAM, "dia que passou: tarefa abandonada encerrada pelo fazer_o_dia")
    .catch((e: unknown) => console.error("[MCP DIA] limpeza das tarefas abandonadas:", e instanceof Error ? e.message : e));
  const passo = await proximoPassoDoDia(acesso.projeto, data, depsDoDiretor(client));
  return { ok: true, data, ...(await passoParaOClaude(passo, acesso)) };
}

/** Espera o plano sair de `aguardando` no servidor, até `segundos` (no máximo 50), e devolve o próximo passo. */
export async function aguardar(acesso: AcessoDoMcp, args: { data?: unknown; segundos?: unknown }, client: SupabaseClient): Promise<Resposta> {
  const data = dataOuHoje(args.data, acesso);
  if (!data) return { ok: false, status: 400, error: "data inválida: use AAAA-MM-DD" };
  const teto = Math.min(50, Math.max(5, Number(args.segundos ?? 45) || 45)) * 1000;
  const planos = planosSupabase(client);
  const inicio = Date.now();
  while (Date.now() - inicio < teto) {
    const plano = await planos.doDia(acesso.projeto.id, data);
    if (plano.estado !== "aguardando") break;
    await new Promise((r) => setTimeout(r, 5000));
  }
  return fazerODia(acesso, { data }, client);
}

/** O plano e o complemento, com o revisor de perecidade na frente (16/12/2026). */
async function entregarPlanoOuComplemento(
  projeto: AcessoDoMcp["projeto"],
  tarefa: Tarefa,
  resultado: unknown,
  quem: string,
  client: SupabaseClient,
  tarefas: ReturnType<typeof tarefasSupabase>,
): Promise<Record<string, unknown>> {
  const perecidade: DepsDoPlano["perecidade"] =
    resolverCapacidade("perecidade", () => "off", projeto as never) === "enforce"
      ? (origem, data, ids, instagram) =>
          passarPelaPerecidade(
            projeto,
            origem,
            data,
            ids,
            { ...perecidadeSupabase(client, projeto.id), tarefas },
            instagram ? { ...instagram, fatia: fatiaDeVidaNosEua(projeto.settings) } : undefined,
          )
      : undefined;
  if (tarefa.tipo === TIPO_DO_PLANO) {
    const planos = planosSupabase(client);
    return entregarPlano(tarefa, resultado, quem, {
      tarefas,
      planos,
      perecidade,
      async enfileirar(plano) {
        const p = projetoDaFila(projeto, projeto.id);
        if (!p) throw new Error("projeto ilegível para a fila");
        const linha = await enfileirar(
          p,
          {
            ramo: "plano",
            pecaId: plano.id,
            hash: hashDoPlano(plano.itens),
            publicarEm: null,
            avisos: [],
            resumo: { titulo: `Plano do dia ${plano.data}`, texto: JSON.stringify(plano.itens) } as never,
          },
          depsDaFila(client, p),
        );
        if (!linha) throw new Error("a fila de aprovação está desligada: o plano precisa dela em enforce");
      },
    });
  }
  const doComplemento = await entregarComplemento(tarefa, resultado, quem, { tarefas, planos: planosSupabase(client), perecidade });
  // O briefing dos Reels do complemento vai para o candidato (11/12/2026).
  if (doComplemento.desfecho === "complemento_no_dia" && doComplemento.reels.length) {
    const angulos = ((resultado as { angulos?: Record<string, unknown> } | null)?.angulos ?? {}) as Record<string, unknown>;
    for (const id of doComplemento.reels) {
      if (!angulos[id]) continue;
      const { data: linha } = await client.from("reels_candidatos").select("metricas").eq("id", id).maybeSingle();
      if (linha) await client.from("reels_candidatos").update({ metricas: { ...((linha.metricas ?? {}) as Record<string, unknown>), angulo: angulos[id] } }).eq("id", id);
    }
  }
  return doComplemento;
}

/** A entrega de uma tarefa do dia, roteada pelo tipo, e o próximo passo junto. */
export async function entregarDoDia(
  acesso: AcessoDoMcp,
  tarefa: Tarefa,
  resultado: unknown,
  client: SupabaseClient,
): Promise<Resposta | null> {
  const tarefas = tarefasSupabase(client);
  const projeto = acesso.projeto;
  const quem = acesso.quem;
  let desfecho: Record<string, unknown>;

  if (tarefa.tipo === TIPO_DA_TRIAGEM) {
    desfecho = await entregarTriagem(projeto, tarefa, resultado, quem, {
      tarefas,
      candidatos: criarCandidatosStore(client),
      comInstrucoes: (p, fn) => comInstrucoesDoProjeto(p, fn),
    });
  } else if (tarefa.tipo === TIPO_DO_PLANO || tarefa.tipo === TIPO_DO_COMPLEMENTO) {
    desfecho = await entregarPlanoOuComplemento(projeto, tarefa, resultado, quem, client, tarefas);
  } else if (tarefa.tipo === TIPO_DA_PERECIDADE) {
    const r = await entregarPerecidade(tarefa, resultado, quem, { ...perecidadeSupabase(client, projeto.id), tarefas });
    desfecho = r;
    // Com as datas gravadas, o plano (ou o complemento) que esperava é retomado de onde parou.
    const origem = r.desfecho === "revisto" ? await tarefas.porId(r.origemId) : null;
    if (origem?.estado === "entregue") desfecho = { fatos: (r as { fatos: unknown }).fatos, ...(await entregarPlanoOuComplemento(projeto, origem, origem.resultado, quem, client, tarefas)) };
  } else if (tarefa.tipo === TIPO_DO_PACOTE) {
    desfecho = await entregarPacote(tarefa, resultado, quem, {
      tarefas,
      async gravarPacote(projectId, storyId, pacote) {
        const { error } = await client
          .from("news_candidates")
          .update({ factual_package: pacote, updated_at: new Date().toISOString() })
          .eq("project_id", projectId)
          .eq("story_id", storyId);
        if (error) throw new Error(`pacote não gravado: ${error.message}`);
      },
    });
  } else if (tarefa.tipo === TIPO_DA_FOTO) {
    const { fotoIndicadaPeloClaude } = await import("../imagem");
    desfecho = await entregarFoto(tarefa, resultado, quem, {
      tarefas,
      fotoDaWeb: fotoIndicadaPeloClaude(projeto.id),
      medir: (await import("@/lib/server/social/foto-do-carrossel")).medirFoto,
      gravarFoto: async (projectId, r) => {
        // Foto NOVA numa pauta que já tem peças (o revisor de arte pediu outra): vai para todos os canais (08/12/2026).
        const { lerImagemDaPauta } = await import("@/lib/server/visual/acervo/imagem-da-pauta");
        const { identidadeDaImagem } = await import("@/lib/imagem-da-capa");
        const antes = await lerImagemDaPauta(client, projectId, r.storyId).catch(() => null);
        await gravarImagemDaPauta(client, projectId, r, true);
        const nova = r.status === "SELECTED" ? r.asset : null;
        if (!nova || !antes?.asset || identidadeDaImagem(antes.asset.imageUrl) === identidadeDaImagem(nova.imageUrl)) return;
        const p = projetoDaFila(projeto, projeto.id);
        if (!p) return;
        const { depsDaPropagacao } = await import("../imagem");
        const { propagarFotoDaPauta } = await import("../propagar-foto");
        const desfechos = await propagarFotoDaPauta(p, r.storyId, nova, depsDaPropagacao(client, p), undefined, { fotoJaGravada: true });
        for (const d of desfechos) if (!d.ok) console.warn(`[MCP FOTO] ${r.storyId} ${d.ramo}: ${d.motivo}`);
      },
      trocarFotosDosSlides: async (projectId, data, storyId, fotos) => trocarFotosDosSlidesDoPost(client, projeto, projectId, data, storyId, fotos),
      fotosDoDia: async (projectId, data, storyId) => {
        const { identidadeDaImagem } = await import("@/lib/imagem-da-capa");
        /*
         * 30 dias, e não só o dia (08/12/2026): o dono reclamou de foto repetida
         * entre dias, e a régua do MCP só olhava o mesmo dia. A capa das
         * matérias entra junto, porque a foto é uma por pauta em todos os canais.
         */
        const desde = new Date(Date.parse(`${data}T12:00:00Z`) - DIAS_SEM_REPETIR_FOTO * 86_400_000).toISOString().slice(0, 10);
        const { data: linhas } = await client
          .from("social_posts")
          .select("story_id, content_json")
          .eq("project_id", projectId)
          .gte("edition_date", desde)
          .neq("story_id", storyId);
        const { data: materias } = await client
          .from("articles")
          .select("cover_image, published_at")
          .eq("project_id", projectId)
          .gte("published_at", `${desde}T00:00:00Z`)
          .in("status", ["published", "scheduled"]);
        const minhaCapa = await lerImagemDaPautaAtual(client, projectId, storyId);
        const usadas = new Set<string>();
        for (const l of (linhas ?? []) as Array<{ content_json: Record<string, unknown> | null }>) {
          const c = l.content_json ?? {};
          const v = c.visual as { imageUrl?: string } | undefined;
          if (v?.imageUrl) usadas.add(identidadeDaImagem(v.imageUrl));
          const fotos = ((c.carrossel as { fotos?: unknown[] } | undefined)?.fotos ?? []) as Array<{ imageUrl?: string } | null>;
          for (const f of fotos) if (f?.imageUrl) usadas.add(identidadeDaImagem(f.imageUrl));
        }
        for (const m of (materias ?? []) as Array<{ cover_image: string | null }>) if (m.cover_image) usadas.add(identidadeDaImagem(m.cover_image));
        // A matéria desta mesma pauta usa a foto desta pauta: não conta como repetição.
        if (minhaCapa) usadas.delete(minhaCapa);
        return usadas;
      },
    });
  } else if (tarefa.tipo === TIPO_DA_REVISAO) {
    desfecho = await entregarRevisao(tarefa, resultado, quem, depsDaEntregaDaRevisao(client, acesso));
  } else if (tarefa.tipo === "escrever_artigo" || tarefa.tipo === "auditar_artigo") {
    desfecho = await entregarTarefaDoArtigo(projeto, tarefa, resultado, quem, depsDoArtigo(client, tarefas));
  } else if ((TIPOS_DA_NEWSLETTER as readonly string[]).includes(tarefa.tipo)) {
    desfecho = await entregarTarefaDaNewsletter(projeto, tarefa, resultado, quem, depsDaNewsletter(client, tarefas));
  } else if (tarefa.tipo === TIPO_DA_ESCRITA_DO_REEL) {
    const doReel = await entregarEscritaDoReel(tarefa, resultado, quem, { tarefas, candidatos: candidatosSupabase(client) });
    desfecho = doReel;
    // O leitor frio lê o texto aceito (11/12/2026); em ensaio, não segura o render.
    if (doReel.desfecho === "pronto") await abrirLeituraDoReel(projeto, tarefa.editionDate, doReel.candidatoId, client, tarefas);
  } else if (tarefa.tipo === TIPO_DA_LEITURA_FRIA) {
    desfecho = await entregarLeituraFria(projeto, tarefa, resultado, quem, client, tarefas);
  } else if (tarefa.tipo === TIPO_DA_REVISAO_DO_REEL) {
    desfecho = await entregarRevisaoDoReel(projeto, tarefa, resultado, quem, client, tarefas);
  } else {
    return null;
  }

  // A tarefa de reparo volta com as fotos, quando é foto; o resto, como o diretor mandar.
  const { tarefa: _t, ...semTarefa } = desfecho as { tarefa?: Tarefa };
  /*
   * A entrega não começa um dia que não começou: o post do link termina em
   * "pronto" (10/11/2026). E a pauta da tarefa entregue continua andando
   * primeiro (02/12/2026): depois da foto vem o post dela, depois a matéria,
   * sem que outra tarefa aberta do dia passe na frente.
   */
  const proximo = await proximoPassoDoDia(projeto, tarefa.editionDate, depsDoDiretor(client), {
    comecarODia: false,
    prioridade: prioridadeDaEntrega(tarefa),
  });
  return { ok: true, ...semTarefa, proximo: await passoParaOClaude(proximo, acesso) };
}

/**
 * O próximo passo do dia, só quando há um dia em produção (plano aprovado) ou
 * pauta avulsa andando: a entrega do post manual não puxa a triagem.
 */
export async function proximoSeHouverDia(
  acesso: AcessoDoMcp,
  data: string,
  client: SupabaseClient,
  tarefa?: Tarefa,
): Promise<Record<string, unknown> | null> {
  const plano = await planosSupabase(client).doDia(acesso.projeto.id, data);
  if (plano.estado !== "aprovado" && !(plano.itens.extras ?? []).length) return null;
  const prioridade = tarefa ? prioridadeDaEntrega(tarefa) : undefined;
  return passoParaOClaude(await proximoPassoDoDia(acesso.projeto, data, depsDoDiretor(client), { comecarODia: false, prioridade }), acesso);
}

/** A pauta que segue primeiro depois de uma entrega: a das tarefas de uma pauta só (foto, fatos, post, matéria, Reel). */
const TIPOS_DE_UMA_PAUTA = new Set(["escolher_foto", "extrair_pacote", "escrever_post", "auditar_post", "avaliar_manchete", "revisar_arte", "escrever_artigo", "auditar_artigo"]);

export function prioridadeDaEntrega(tarefa: Pick<Tarefa, "tipo" | "chave">): string[] | undefined {
  return TIPOS_DE_UMA_PAUTA.has(tarefa.tipo) ? [pautaDaTarefa(tarefa)] : undefined;
}

/**
 * `complementar_o_dia` (10/11/2026): mais pautas para um dia já aprovado, em
 * qualquer etapa, inclusive o que estava pronto. Sem nova aprovação de plano.
 */
export async function complementarODia(
  acesso: AcessoDoMcp,
  args: { data?: unknown; quantas?: unknown; pedido?: unknown },
  client: SupabaseClient,
): Promise<Resposta> {
  const data = dataOuHoje(args.data, acesso);
  if (!data) return { ok: false, status: 400, error: "data inválida: use AAAA-MM-DD" };
  const quantas = Number(args.quantas);
  const r = await pedirComplemento(acesso.projeto, data, depsDoDiretor(client), {
    ...(Number.isFinite(quantas) && quantas > 0 ? { quantas: Math.round(quantas) } : {}),
    ...(typeof args.pedido === "string" && args.pedido.trim() ? { texto: args.pedido.trim().slice(0, 500) } : {}),
  });
  if ("erro" in r) return { ok: false, status: 409, error: r.erro };
  return { ok: true, data, ...(await passoParaOClaude(r, acesso)) };
}

/**
 * `pauta_do_link` (10/11/2026): a notícia que o dono mandou, ou que o Claude
 * achou na web a pedido dele, vira post, matéria e newsletter do dia, fora do
 * plano. Devolve o primeiro passo da produção dela.
 */
export async function pautaDoLink(acesso: AcessoDoMcp, args: Record<string, unknown>, client: SupabaseClient): Promise<Resposta> {
  const data = dataOuHoje(args.data, acesso);
  if (!data) return { ok: false, status: 400, error: "data inválida: use AAAA-MM-DD" };
  const pedido = lerPedidoDoLink(args);
  if ("erro" in pedido) return { ok: false, status: 400, error: pedido.erro };
  const r = await adicionarLinkAoDia(acesso.projeto, data, pedido, { planos: planosSupabase(client), candidataDoLink: candidataDoLinkSupabase(client) });
  // O link anda primeiro (02/12/2026): nenhuma tarefa aberta do dia passa na frente dele.
  const passo = await proximoPassoDoDia(acesso.projeto, data, depsDoDiretor(client), { comecarODia: false, prioridade: [r.storyId] });
  return {
    ok: true,
    data,
    story_id: r.storyId,
    formato: pedido.formato,
    nota: r.jaEstava
      ? "a pauta já estava nos posts do dia: segue a produção dela"
      : "a pauta entrou no dia como extra: vira post, matéria e, se couber, newsletter. Siga o passo abaixo até \"pronto\"",
    ...(await passoParaOClaude(passo, acesso)),
  };
}

/** A linha da fila da peça deste canal e desta pauta, a mais recente (08/12/2026). */
async function aprovacaoDaPeca(
  client: SupabaseClient,
  store: ReturnType<typeof depsDaFila>["store"],
  projectId: string,
  data: string,
  storyId: string,
  canal: CanalDaRevisao,
): Promise<Aprovacao | null> {
  if (canal === "post") {
    const { data: linhas } = await client
      .from("social_posts")
      .select("id")
      .eq("project_id", projectId)
      .gte("edition_date", data)
      .lte("edition_date", somarDias(data, DIAS_PARA_ACHAR_VAGA))
      .eq("story_id", storyId)
      .order("created_at", { ascending: false })
      .limit(1);
    const id = ((linhas ?? [])[0] as { id?: string } | undefined)?.id;
    return id ? store.porPeca(projectId, "post", id) : null;
  }
  const { data: linhas } = await client
    .from("aprovacoes")
    .select("id")
    .eq("project_id", projectId)
    .eq("ramo", canal)
    .contains("resumo", { contexto: { pautas: [{ storyId }] } })
    .order("created_at", { ascending: false })
    .limit(1);
  const id = ((linhas ?? [])[0] as { id?: string } | undefined)?.id;
  return id ? store.porId(id) : null;
}

/**
 * As fotos novas dos slides chegam ao carrossel já gravado (14/12/2026): grava
 * `content_json.carrossel.fotos`, remonta a linha do crédito com as fotos que
 * vão ao ar e recongela as telas pela refação da arte, mantendo a aprovação
 * (a troca foi pedida pelo revisor). Fotos iguais às gravadas: nada.
 */
async function trocarFotosDosSlidesDoPost(
  client: SupabaseClient,
  projeto: AcessoDoMcp["projeto"],
  projectId: string,
  data: string,
  storyId: string,
  fotos: Array<{ imageUrl: string; attribution: string; foco?: { x: number; y: number } }>,
): Promise<string | null> {
  const p = projetoDaFila(projeto, projeto.id);
  if (!p) return null;
  const fila = depsDaFila(client, p);
  const a = await aprovacaoDaPeca(client, fila.store, projectId, data, storyId, "post");
  if (!a || a.liberadoEm || ["cancelada", "descartada", "reprovada"].includes(a.estado)) return null;
  const { data: linha } = await client.from("social_posts").select("caption, content_json").eq("id", a.pecaId).maybeSingle();
  const l = (linha ?? {}) as { caption?: string | null; content_json?: Record<string, unknown> | null };
  const cj = (l.content_json ?? {}) as Record<string, unknown>;
  const forma = (cj.carrossel ?? null) as { fotos?: Array<{ imageUrl?: string } | null> } | null;
  if (!forma || !Array.isArray(forma.fotos)) return null;
  const { identidadeDaImagem } = await import("@/lib/imagem-da-capa");
  const antes = forma.fotos.map((f) => identidadeDaImagem(f?.imageUrl ?? ""));
  // O carrossel tem um número fixo de slides: só troca quem tem foto nova, na mesma posição.
  const novas = forma.fotos.map((f, i) => (fotos[i] ? fotos[i] : f));
  if (novas.every((f, i) => identidadeDaImagem(f?.imageUrl ?? "") === antes[i])) return null;
  const { medirFoto, motivoDoTamanho } = await import("@/lib/server/social/foto-do-carrossel");
  for (const url of [(cj.visual as { imageUrl?: string } | null)?.imageUrl, ...novas.map((f) => f?.imageUrl)]) {
    const pequena = url ? motivoDoTamanho(await medirFoto(url)) : null;
    if (pequena) return `o carrossel não foi redesenhado: ${pequena}`;
  }
  const { linhaDeCredito, legendaDoInstagram } = await import("@/lib/server/social/legenda-final");
  const capa = (cj.visual ?? null) as { author?: string; license?: string; attribution?: string } | null;
  const credito = linhaDeCredito([capa, ...novas.map((f) => (f ? { attribution: (f as { attribution?: string }).attribution ?? "" } : null))]);
  const legenda = l.caption ? legendaDoInstagram(l.caption, { hashtags: "manter", credito }) : null;
  const [{ criarGanchosDeProducao, mundoDeProducao }, { gravarMantendoAprovacao }] = await Promise.all([
    import("@/lib/server/aprovacao/ganchos-de-producao"),
    import("../propagar-foto"),
  ]);
  const ganchos = criarGanchosDeProducao(mundoDeProducao());
  const r = await gravarMantendoAprovacao(p, a, fila, async () => {
    const { error } = await client
      .from("social_posts")
      .update({ ...(legenda !== null ? { caption: legenda } : {}), content_json: { ...cj, carrossel: { ...forma, fotos: novas } } })
      .eq("id", a.pecaId);
    if (error) return `as fotos dos slides não foram gravadas: ${error.message}`;
    const arte = await ganchos.post?.arte?.({ aprovacao: a, etapa: "arte", naoRepetir: "", motivo: "fotos dos slides trocadas pelo revisor de arte", culpada: "arte" });
    if (!arte) return "o post não tem refação de arte";
    return arte.ok ? null : arte.motivo;
  });
  return r.ok ? null : r.motivo;
}

/** O que a entrega do revisor de arte faz no banco (08/12/2026). */
function depsDaEntregaDaRevisao(client: SupabaseClient, acesso: AcessoDoMcp): DepsDaEntregaDaRevisao {
  const tarefas = tarefasSupabase(client);
  const p = projetoDaFila(acesso.projeto, acesso.projeto.id);
  const fila = p ? depsDaFila(client, p) : null;
  return {
    tarefas,
    async moverRecorte(projectId, data, storyId, foco) {
      if (!p || !fila) return "projeto ilegível para a fila";
      const a = await aprovacaoDaPeca(client, fila.store, projectId, data, storyId, "post");
      if (!a) return "o post não está na fila";
      const { data: linha } = await client.from("social_posts").select("content_json").eq("id", a.pecaId).maybeSingle();
      const cj = ((linha as { content_json?: Record<string, unknown> } | null)?.content_json ?? {}) as Record<string, unknown>;
      const visual = { ...((cj.visual ?? {}) as Record<string, unknown>), foco };
      const { error } = await client.from("social_posts").update({ content_json: { ...cj, visual } }).eq("id", a.pecaId);
      if (error) return `o foco não foi gravado: ${error.message}`;
      const [{ criarGanchosDeProducao, mundoDeProducao }, { gravarMantendoAprovacao }] = await Promise.all([
        import("@/lib/server/aprovacao/ganchos-de-producao"),
        import("../propagar-foto"),
      ]);
      const ganchos = criarGanchosDeProducao(mundoDeProducao());
      const r = await gravarMantendoAprovacao(p, a, fila, async () => {
        const arte = await ganchos.post?.arte?.({ aprovacao: a, etapa: "arte", naoRepetir: "", motivo: "recorte movido pelo revisor de arte", culpada: "arte" });
        if (!arte) return "o post não tem refação de arte";
        return arte.ok ? null : arte.motivo;
      });
      return r.ok ? null : r.motivo;
    },
    async pedirFotoNova(projectId, data, storyId, motivos) {
      const daFoto = (await tarefas.doDia(projectId, data))
        .filter((t) => t.tipo === TIPO_DA_FOTO && t.chave === storyId)
        .sort((a, b) => b.criadaEm.localeCompare(a.criadaEm))[0];
      if (!daFoto) return "a foto desta pauta não foi escolhida por uma tarefa do dia; troque pelo trocar_imagem";
      if (daFoto.estado === "aberta" || daFoto.estado === "reparar") return null;
      await tarefas.pedirReparo(daFoto.id, daFoto.resultado, motivos, "revisor de arte");
      return null;
    },
    async devolverAAguardando(projectId, data, storyId, canal, motivo) {
      if (!fila) return;
      const a = await aprovacaoDaPeca(client, fila.store, projectId, data, storyId, canal);
      if (!a || a.estado !== "aprovada" || a.liberadoEm) return;
      await fila.store.atualizar(a.id, { estado: "aguardando", motivo, decididoPor: null, decididoEm: null }, ["aprovada"]);
    },
    async marcarAviso(projectId, data, storyId, canal, aviso) {
      if (!fila) return;
      const a = await aprovacaoDaPeca(client, fila.store, projectId, data, storyId, canal);
      if (!a) return;
      const [codigo, ...resto] = aviso.split(": ");
      const novo = { codigo: resto.length ? codigo : "REVISAO_DA_ARTE", detalhe: resto.length ? resto.join(": ") : aviso };
      if (a.avisos.some((x) => x.codigo === novo.codigo && x.detalhe === novo.detalhe)) return;
      await fila.store.atualizar(a.id, { avisos: [...a.avisos, novo] });
    },
  };
}

/** Um quadro do vídeo, em JPEG, no segundo pedido; null quando o ffmpeg não consegue. */
async function quadroDoVideo(url: string, segundo: number): Promise<Buffer | null> {
  try {
    const { execFile } = await import("node:child_process");
    const { promisify } = await import("node:util");
    const ffmpeg = process.env.FFMPEG_PATH?.trim() || "ffmpeg";
    const { stdout } = await promisify(execFile)(
      ffmpeg,
      ["-v", "error", "-ss", String(segundo), "-i", url, "-frames:v", "1", "-f", "image2pipe", "-vcodec", "mjpeg", "-"],
      { encoding: "buffer", timeout: 60_000, maxBuffer: 20 * 1024 * 1024 },
    );
    return stdout.byteLength > 0 ? stdout : null;
  } catch {
    return null;
  }
}

/**
 * As imagens do revisor recortadas como o canal mostra: `object-fit: cover`
 * com `object-position` em fração, a mesma conta do CSS (a sobra da imagem
 * escalada é dividida pela posição).
 */
async function imagensDaRevisao(m: MaterialDaRevisao): Promise<Imagem[]> {
  const sharp = (await import("sharp")).default;
  const saida: Imagem[] = [];
  for (const i of m.imagens) {
    try {
      let original: Buffer;
      if (typeof i.segundo === "number") {
        // O quadro do Reel (09/12/2026): o ffmpeg lê o vídeo direto da URL.
        const quadro = await quadroDoVideo(i.url, i.segundo);
        if (!quadro) continue;
        original = quadro;
      } else {
        const r = await fetch(i.url, { signal: AbortSignal.timeout(15_000) });
        if (!r.ok) continue;
        original = Buffer.from(await r.arrayBuffer());
      }
      const bruto = await sharp(original).rotate().toBuffer();
      let img = sharp(bruto);
      if (i.recorte) {
        const meta = await sharp(bruto).metadata();
        const w = meta.width ?? 0;
        const h = meta.height ?? 0;
        if (!w || !h) continue;
        const { largura: L, altura: A, posX, posY } = i.recorte;
        const escala = Math.max(L / w, A / h);
        const rw = Math.round(w * escala);
        const rh = Math.round(h * escala);
        const left = Math.round((rw - L) * posX);
        const top = Math.round((rh - A) * posY);
        img = sharp(await sharp(bruto).resize(rw, rh).extract({ left, top, width: Math.min(L, rw - left), height: Math.min(A, rh - top) }).toBuffer());
      }
      const buffer = await img.resize({ width: i.largura, withoutEnlargement: true }).jpeg({ quality: 82 }).toBuffer();
      saida.push({ mime: "image/jpeg", base64: buffer.toString("base64") });
    } catch {
      // A imagem que não abre fica de fora; a lista na instrução diz ao Claude o que cada uma é.
    }
  }
  return saida;
}
