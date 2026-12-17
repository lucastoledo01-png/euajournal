import { DIAS_PARA_ACHAR_VAGA, somarDias, vagasRestantesDoDia } from "@/lib/server/social/proxima-vaga";
import type { SupabaseClient } from "@supabase/supabase-js";
import { blocoDosAntiexemplos } from "@/lib/server/editorial/fundacao";
import { lerAntiexemplos } from "@/lib/server/aprendizado/antiexemplos";
import type { Project } from "@/lib/server/projects";
import { comInstrucoesDoProjeto } from "@/lib/server/instrucoes";
import { criarCandidatosStore, type CandidataPersistida } from "@/lib/server/editorial/candidatos-store";
import { buscarTextoDaFonte } from "@/lib/server/editorial/enriquecimento";
import { ehPoliticaBrasileira } from "@/lib/server/editorial/classificador";
import { horariosDoPortal, horariosDosArtigos } from "@/lib/server/ramos/portal";
import { vozesDosRamosComMemoria } from "@/lib/server/ramos/vozes";
import { candidatosSupabase } from "@/lib/server/social/reels/candidatos";
import { gravarImagemDaPauta, lerImagemDaPauta } from "@/lib/server/visual/acervo/imagem-da-pauta";
import type { PautaParaImagem } from "@/lib/server/visual/resolver";
import { agendarPost } from "../post/agendar";
import { depsDoPost, projetoDaFonte } from "../post/deps";
import { iniciarPost } from "../post/fluxo";
import { tarefasSupabase, type TarefasStore } from "../tarefas-store";
import { gravarMateriaDoClaude, iniciarArtigo, type DepsDoArtigo } from "../artigo/fluxo";
import { avancarNewsletter, gravarNewsletterDoClaude, type DepsDaNewsletter } from "../newsletter/fluxo";
import type { DepsDoDiretor } from "./diretor";
import { errosRecentesDaEtapa } from "@/lib/server/aprovacao/memoria-de-reprovacao";
import { abrirRevisao, decidirRevisao, fatorDeAmpliacao, revisoesDaPeca, type AmpliacaoDaFoto, type CanalDaRevisao, type MaterialDaRevisao } from "./revisao-da-arte";
import { abrirFoto, candidatasDaFoto } from "./fotos";
import { medirFoto, motivoDoTamanho } from "@/lib/server/social/foto-do-carrossel";
import { termoDaPauta } from "@/lib/server/acervo-externo/consultas";
import { coletorAindaBuscando, niveisDoWorker, textoDosNiveis, workerConfigurado } from "@/lib/server/acervo-externo/worker";
import { abrirPacote } from "./pacotes";
import { textoGuardadoPeloColetor } from "../../acervo-externo/noticias-do-coletor";
import { abrirComplemento as abrirTarefaDoComplemento, type MaterialDoComplemento } from "./complemento";
import { abrirPlano, interesseDoPublico, listaVariada, ordemDasPautas, pautaDoPlano, pesoDaPauta, reelsDoPlano, REELS_LIDOS_PARA_O_PLANO, tetoDeCarrosseisDoDia, veiculosLexicos, volumesDoProjeto, type MaterialDoPlano } from "./plano";
import { artigosDoPlano, formatoDoPost, newsletterDoPlano, planosSupabase, postEscritoEmSlides, postsDoPlano, type PlanoDoDia } from "./plano-store";
import { abrirTriagem, preFiltrar, type Coletada } from "./triagem";
import { fontesPrioritarias, pesoDaFontePrioritaria } from "./fontes-prioritarias";
import { rodarRadar } from "@/lib/server/newsroom/radar";
import { EVENTO_DA_RODADA_DE_REELS, modoDosReels, rodarDescoberta } from "@/lib/server/social/reels/descoberta";
import { depsDeProducao } from "@/lib/server/social/reels/producao";
import { configDosReels } from "@/lib/server/social/reels/descoberta";
import { videosDasPautas, type PautaParaVideo } from "@/lib/server/social/reels/video-da-pauta";

/**
 * Pauta do plano e do complemento: publicada na fonte nas últimas 36 horas
 * (10/11/2026, regra do dono: só hoje ou ontem, a mesma janela dos vídeos).
 * Era 2 dias. Desde 07/12/2026 são 24 horas, regra do dono: "passou de 24 já
 * não serve mais" (o plano de 08/12 levou uma pauta de 28 horas).
 */
export const JANELA_DAS_PAUTAS_DIAS = 1;

/** Até quantos dias antes do plano se procura o post que mudou de dia (16/12/2026). */
const DIAS_DO_POST_MOVIDO = 7;

/** Quantos dias de feed o plano e o complemento recebem como "já saiu no perfil". */
export const DIAS_DO_PERFIL_NO_PLANO = 7;

/**
 * O que foi ao feed nos últimos dias, pela manchete (ou a primeira linha da
 * legenda), mais recente primeiro (10/11/2026). O plano só conhecia os
 * `storyId` dos planos aprovados, e a mesma história chega com outro id: o
 * Reel de vídeo de outro perfil, ou a matéria de outro veículo.
 */
export async function manchetesDoPerfil(client: SupabaseClient, projectId: string, desde: string): Promise<string[]> {
  const { data, error } = await client
    .from("social_posts")
    .select("caption,content_json,status,edition_date")
    .eq("project_id", projectId)
    .eq("platform", "instagram")
    .gte("edition_date", desde)
    .order("edition_date", { ascending: false })
    .limit(80);
  if (error) throw new Error(`o feed recente não pôde ser lido: ${error.message}`);
  const vistas = new Set<string>();
  const saida: string[] = [];
  for (const l of data ?? []) {
    if (["cancelled", "failed"].includes(String(l.status))) continue;
    const copy = (l.content_json as { copy?: { headline?: string } } | null)?.copy;
    const titulo = (copy?.headline || String(l.caption ?? "").split("\n")[0] || "").trim().slice(0, 160);
    const chave = titulo.toLowerCase();
    if (!titulo || vistas.has(chave)) continue;
    vistas.add(chave);
    saida.push(`${l.edition_date} | ${titulo}`);
  }
  return saida;
}

/** O teto da busca de vídeos dentro do "faça o dia": passou disso, a triagem segue e a busca termina sozinha. */
export const PRAZO_DA_BUSCA_DE_VIDEOS_MS = 60_000;

/**
 * A busca de vídeos do dia (10/11/2026, decisão do dono): o "faça o dia" lê os
 * canais do YouTube e os perfis do Instagram junto com as notícias, em vez de
 * depender de um cron de hora em hora. É o que enche `reels_sugeridos` antes
 * do plano, e sem ela a regra "vídeo primeiro" nunca disparava. Falha ou
 * demora não trava o dia: o plano segue com o que já está no banco.
 */
export async function buscarVideosDoDia(
  client: SupabaseClient,
  projeto: Project,
  rodar: typeof rodarDescoberta = rodarDescoberta,
  prazoMs = PRAZO_DA_BUSCA_DE_VIDEOS_MS,
): Promise<"ok" | "desligada" | "prazo" | "falhou"> {
  if (modoDosReels(projeto) === "off") return "desligada";
  const busca = (async () => {
    const desfecho = await rodar(projeto, depsDeProducao(client, projeto.id));
    await client.from("platform_events").insert({
      event_type: EVENTO_DA_RODADA_DE_REELS,
      project_id: projeto.id,
      payload: { ...desfecho, origem: "fazer_o_dia" },
    });
    return "ok" as const;
  })().catch((e: unknown) => {
    console.error("[MCP DIA] busca de vídeos:", e instanceof Error ? e.message : e);
    return "falhou" as const;
  });
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<"prazo">((r) => {
    relogio = setTimeout(() => r("prazo"), prazoMs);
  });
  try {
    return await Promise.race([busca, prazo]);
  } finally {
    clearTimeout(relogio);
  }
}

/** As matérias do dia na coleta do projeto de onde vêm as pautas. */
/*
 * O vídeo da pauta (04/12/2026): antes de o plano ver os Reels sugeridos, as
 * pautas mais fortes ganham uma busca no YouTube, só dos canais da lista. O
 * que acha vira candidato com o storyId da pauta. Prazo de 20 segundos e
 * nenhuma falha trava o plano: ele segue com o que já estava no banco.
 */
export const PAUTAS_COM_BUSCA_DE_VIDEO = 6;

async function buscarVideosDasPautas(client: SupabaseClient, projeto: Project, pautas: PautaParaVideo[]): Promise<void> {
  const chave = process.env.YOUTUBE_API_KEY?.trim() ?? "";
  if (!chave || pautas.length === 0 || modoDosReels(projeto) === "off") return;
  const config = configDosReels(projeto);
  const trabalho = (async () => {
    const r = await videosDasPautas(pautas, config.canaisYoutube, chave, { duracaoMaxima: config.duracaoMaximaDoCanal });
    const gravacao = r.videos.length ? await depsDeProducao(client, projeto.id).gravar(r.videos) : { gravados: 0, erro: null };
    await client.from("platform_events").insert({
      event_type: "video_da_pauta",
      project_id: projeto.id,
      payload: { leituras: r.leituras, unidades: r.unidades, gravados: gravacao.gravados, erro: gravacao.erro },
    });
  })().catch((e: unknown) => console.error("[MCP DIA] vídeo da pauta:", e instanceof Error ? e.message : e));
  await Promise.race([trabalho, new Promise((r) => setTimeout(r, 20_000))]);
}

/** Os títulos coletados nos últimos 5 dias, para saber desde quando um assunto corre (04/12/2026). */
async function historicoDoAssunto(client: SupabaseClient, projectIdDaFonte: string, agoraMs: number): Promise<Array<{ titulo: string; publicadoEm: string }>> {
  // Só título e data, até 10 mil linhas: a coleta passa de mil por dia, e a mais antiga é a que importa aqui.
  const saida: Array<{ titulo: string; publicadoEm: string }> = [];
  const desde = new Date(agoraMs - 5 * 86_400_000).toISOString();
  for (let de = 0; de < 10_000; de += 1000) {
    const { data, error } = await client
      .from("news_candidates")
      .select("title, published_at")
      .eq("project_id", projectIdDaFonte)
      .gte("published_at", desde)
      .order("published_at", { ascending: true })
      .range(de, de + 999);
    if (error) return saida;
    const pagina = (data ?? []) as Array<{ title: string | null; published_at: string | null }>;
    for (const l of pagina) if (l.title && l.published_at) saida.push({ titulo: l.title, publicadoEm: l.published_at });
    if (pagina.length < 1000) break;
  }
  return saida;
}

/**
 * Os posts do plano que ainda contam para o teto de carrosséis (14/12/2026):
 * o post cancelado (status `cancelled`, ou rascunho com o motivo CANCELADO)
 * não ocupa a vaga. Antes, refazer o dia depois de cancelar a manhã travava o
 * complemento no teto. Falha na leitura conta todos, como era.
 */
async function carrosseisVivos(client: SupabaseClient, projectId: string, data: string, noDia: string[]): Promise<number> {
  // O post levado para outro dia também não ocupa a vaga deste (16/12/2026).
  if (!noDia.length) return 0;
  const { data: linhas, error } = await client
    .from("social_posts")
    .select("story_id, status, error_message, edition_date")
    .eq("project_id", projectId)
    .gte("edition_date", somarDias(data, -DIAS_DO_POST_MOVIDO))
    .lte("edition_date", somarDias(data, DIAS_PARA_ACHAR_VAGA))
    .in("story_id", noDia);
  if (error) return noDia.length;
  return contarCarrosseisVivos((linhas ?? []) as PostNoDia[], noDia, data);
}

type PostNoDia = { story_id: string; status: string; error_message: string | null; edition_date: string };

/** Conta a pauta que ainda não virou post e a que tem post vivo neste dia. */
export function contarCarrosseisVivos(linhas: PostNoDia[], noDia: string[], data: string): number {
  const gravados = new Set(linhas.map((l) => l.story_id));
  const vivos = new Set(
    linhas
      .filter((l) => l.edition_date === data && l.status !== "cancelled" && !(l.status === "draft" && /^CANCELADO/.test(l.error_message ?? "")))
      .map((l) => l.story_id),
  );
  return noDia.filter((id) => !gravados.has(id) || vivos.has(id)).length;
}

/**
 * As peças vivas do Instagram no dia, com o assunto (14/12/2026): os atores da
 * candidata de cada post, e no Reel as palavras do título. Ver `redundancia.ts`.
 * Falha na leitura devolve vazio: o complemento confere só o que escolheu.
 */
async function assuntosDoDia(client: SupabaseClient, projectId: string, data: string): Promise<Array<{ id: string; chaves: string[] }>> {
  const { chavesDosAtores } = await import("./redundancia");
  const { data: posts, error } = await client
    .from("social_posts")
    .select("id, story_id, status, error_message, content_json")
    .eq("project_id", projectId)
    .eq("edition_date", data);
  if (error) return [];
  const vivos = ((posts ?? []) as Array<{ id: string; story_id: string; status: string; error_message: string | null; content_json: Record<string, unknown> | null }>).filter(
    (l) => l.status !== "cancelled" && !(l.status === "draft" && /^CANCELADO/.test(l.error_message ?? "")),
  );
  const ids = vivos.map((l) => l.story_id).filter((s) => s && !s.startsWith("reel:"));
  const { data: cands } = ids.length
    ? await client.from("news_candidates").select("story_id, actors").eq("project_id", projectId).in("story_id", ids)
    : { data: [] };
  const atores = new Map(((cands ?? []) as Array<{ story_id: string; actors: string[] | null }>).map((c) => [c.story_id, c.actors ?? []]));
  return vivos.map((l) => {
    const manchete = String(((l.content_json ?? {}) as { copy?: { headline?: string } }).copy?.headline ?? "");
    const deAtores = chavesDosAtores(atores.get(l.story_id) ?? []);
    return { id: l.story_id || l.id, chaves: deAtores.length ? deAtores : chavesDosAtores(manchete.split(/[,:]/).slice(0, 1)) };
  });
}

async function coletadas(client: SupabaseClient, projectIdDaFonte: string, desdeIso: string): Promise<Coletada[]> {
  const linhas: Coletada[] = [];
  for (let de = 0; de < 3000; de += 1000) {
    const { data, error } = await client
      .from("news_candidates")
      .select("story_id, url, title, summary, source_domain, status, published_at")
      .eq("project_id", projectIdDaFonte)
      .gte("published_at", desdeIso)
      .order("published_at", { ascending: false })
      .range(de, de + 999);
    if (error) throw new Error(`coleta ilegível: ${error.message}`);
    const pagina = (data ?? []) as Array<Record<string, unknown>>;
    for (const l of pagina) {
      linhas.push({
        storyId: String(l.story_id),
        url: String(l.url),
        title: String(l.title ?? ""),
        summary: String(l.summary ?? ""),
        sourceDomain: (l.source_domain as string | null) ?? null,
        status: l.status as Coletada["status"],
        publishedAt: String(l.published_at ?? ""),
      });
    }
    if (pagina.length < 1000) break;
  }
  return linhas;
}

export function paraImagemDaCandidata(c: CandidataPersistida): PautaParaImagem {
  const k = c.classificacao;
  return {
    storyId: c.storyId,
    titulo: c.title,
    resumo: c.summary,
    categoria: String(k?.eixo ?? ""),
    classificacao: { atores: k?.atores ?? [], lugares: k?.lugares ?? [], acontecimento: k?.acontecimento ?? [], pais: k?.pais },
  };
}

export function depsDoArtigo(client: SupabaseClient, tarefas: TarefasStore): DepsDoArtigo {
  return {
    tarefas,
    comInstrucoes: (projeto, fn) => comInstrucoesDoProjeto(projeto, fn),
    marca: async (projeto) => {
      const v = await vozesDosRamosComMemoria(projeto);
      return { nome: projeto.brand.displayName || projeto.name, nicho: projeto.niche, briefing: projeto.editorialPromptExtra ?? "", voz: v.artigo };
    },
    gravar: (projeto, conteudo, avisos) => gravarMateriaDoClaude(client, projeto, conteudo, avisos),
    buscarRelacionadas: async (projeto, alvo) => (await import("@/lib/server/materias-relacionadas")).buscarRelacionadas(client, projeto.id, alvo),
  };
}

export function depsDaNewsletter(client: SupabaseClient, tarefas: TarefasStore): DepsDaNewsletter {
  const candidatos = criarCandidatosStore(client);
  const planos = planosSupabase(client);
  return {
    tarefas,
    async pautas(projeto, data) {
      const plano = await planos.doDia(projeto.id, data);
      // Todo post do dia entra na newsletter até o teto (10/11/2026); o que passa fica de fora.
      const ids = newsletterDoPlano(plano.itens, volumesDoProjeto(projeto, data).newsletter.maximo);
      const mapa = await candidatos.buscarPorStoryIds(projeto.id, ids);
      const saida = [];
      for (const id of ids) {
        const c = mapa.get(id);
        if (c) saida.push({ candidata: c, foto: await lerImagemDaPauta(client, projeto.id, id), ...(plano.itens.angulos?.[id] ? { angulo: plano.itens.angulos[id] } : {}) });
      }
      return saida;
    },
    reescrever: async (e, modelo) => (await import("@/lib/server/aprovacao/refazer-newsletter")).reescreverNewsletter(e, process.env, modelo),
    gravar: (projeto, data, r, contexto) => gravarNewsletterDoClaude(client, projeto, data, r, contexto),
    // A régua do avaliador do assunto: as aberturas do Listmonk em 60 dias (08/12/2026).
    calibracaoDoAssunto: async (projectId) => (await import("../newsletter/calibracao-do-assunto")).calibracaoDoAssunto(projectId),
  };
}

export function depsDoDiretor(client: SupabaseClient): DepsDoDiretor {
  const tarefas = tarefasSupabase(client);
  const planos = planosSupabase(client);
  const candidatos = criarCandidatosStore(client);
  const reels = candidatosSupabase(client);
  const post = depsDoPost(client);
  const artigo = depsDoArtigo(client, tarefas);
  const newsletter = depsDaNewsletter(client, tarefas);

  return {
    tarefas,
    planos,
    async abrirTriagem(projeto, data, rodada) {
      const fonte = (await projetoDaFonte(projeto)) ?? projeto;
      /*
       * A coleta na hora (29/10/2026). No motor Claude o ciclo das 06:03 não
       * roda, e era ele que lia os feeds; sem isso a triagem abria vazia. O
       * "faça o dia" lê todas as fontes antes de triar (uns 7 s para as 76),
       * e o dia parte das notícias daquela hora. Falha na coleta não trava o
       * dia: a triagem segue com o que já está no banco.
       */
      // As notícias e os vídeos ao mesmo tempo (10/11/2026): os vídeos achados viram `reels_sugeridos` do plano.
      const [coleta, videos] = await Promise.all([rodarRadar(fonte, { client }), buscarVideosDoDia(client, projeto)]);
      if (videos !== "ok" && videos !== "desligada") console.error("[MCP DIA] busca de vídeos antes da triagem:", videos);
      if (!coleta.ok) console.error("[MCP DIA] coleta antes da triagem:", coleta.erros.join("; "));
      const agora = Date.now();
      const lista = await coletadas(client, fonte.id, new Date(agora - 24 * 3_600_000).toISOString());
      /*
       * Só o que já tem classificação sai do pré-filtro (29/10/2026). Quando o
       * projeto lê a própria coleta (o eua.journal no motor Claude), toda
       * coletada já existe no projeto como `collected`, sem classificação; a
       * triagem completa essa linha em `gravarNovas`.
       */
      const janela = await candidatos.buscarDaJanela(projeto.id, 3);
      const jaClassificadas = new Set([...janela].filter(([, c]) => c.classificationStatus === "done").map(([url]) => url));
      const prioritarias = fontesPrioritarias(projeto);
      const prioritaria = (d: string | null) => pesoDaFontePrioritaria(d, prioritarias);
      // A ordem é a do calor (09/11/2026): o fato que mais veículos contam entra primeiro.
      const doDia = lista.map((c) => ({ titulo: c.title, dominio: c.sourceDomain ?? "" }));
      // Desde 02/12/2026 o calor soma o Brasil nos EUA e a gente conhecida (auditoria do Instagram).
      const calores = new Map(
        lista.map((c) => [c.storyId, pesoDaPauta({ veiculos: veiculosLexicos(c.title, doDia), ...interesseDoPublico(c.title, c.summary ?? "") })]),
      );
      const calor = (c: { storyId: string }) => calores.get(c.storyId) ?? 0;
      return abrirTriagem(projeto, data, preFiltrar(lista, jaClassificadas, { agoraMs: agora, prioritaria, calor }), {
        tarefas,
        candidatos,
        comInstrucoes: (p, fn) => comInstrucoesDoProjeto(p, fn),
      }, rodada);
    },
    async abrirPlano(projeto, plano: PlanoDoDia) {
      const fonte = (await projetoDaFonte(projeto)) ?? projeto;
      const agora = Date.now();
      const doDia = (await coletadas(client, fonte.id, new Date(agora - 24 * 3_600_000).toISOString())).map((c) => ({
        titulo: c.title,
        dominio: c.sourceDomain ?? "",
      }));
      const janela = [...(await candidatos.buscarDaJanela(projeto.id, JANELA_DAS_PAUTAS_DIAS)).values()].filter((c) => c.status === "approved");
      const prioritarias = fontesPrioritarias(projeto);
      const historico = await historicoDoAssunto(client, fonte.id, agora);
      const desde = new Date(agora - 30 * 86_400_000).toISOString().slice(0, 10);
      const aprovados = (await planos.aprovadosDesde(projeto.id, desde)).filter((p) => p.id !== plano.id);
      // As mais quentes primeiro (09/11/2026), e entre as de calor parecido a de nota maior.
      const pautasDoPlano = listaVariada(
        janela.map((c) => pautaDoPlano(c, doDia, null, pesoDaFontePrioritaria(c.sourceDomain, prioritarias), historico, new Date(agora))),
        40,
      );
      const material: MaterialDoPlano = {
        data: plano.data,
        // A fundação aprovada em 11/12/2026: os antiexemplos do perfil, fixos e marcados no painel.
        antiexemplos: blocoDosAntiexemplos(await lerAntiexemplos(client, projeto.id)),
        volumes: volumesDoProjeto(projeto, plano.data),
        pautas: pautasDoPlano,
        reels: await (async () => {
          const fortes = janela
            .map((c) => ({ c, p: pautaDoPlano(c, doDia, null, pesoDaFontePrioritaria(c.sourceDomain, prioritarias)) }))
            .sort((a, b) => ordemDasPautas(a.p, b.p))
            .slice(0, PAUTAS_COM_BUSCA_DE_VIDEO)
            .map(({ c }) => ({ storyId: c.storyId, titulo: c.title, protagonista: String(c.classificacao?.atores?.[0] ?? "") }));
          await buscarVideosDasPautas(client, projeto, fortes);
          // Lê muitos e ordena pelo que interessa (12/12/2026): a nota sozinha deixava de fora o vídeo da pauta.
          return reelsDoPlano(await reels.sugeridos(projeto.id, REELS_LIDOS_PARA_O_PLANO), pautasDoPlano);
        })(),
        noPerfil: await manchetesDoPerfil(client, projeto.id, new Date(agora - DIAS_DO_PERFIL_NO_PLANO * 86_400_000).toISOString().slice(0, 10)),
        jaUsadas: {
          newsletter: aprovados.flatMap((p) => p.itens.newsletter),
          artigos: aprovados.flatMap((p) => artigosDoPlano(p.itens)),
          instagram: aprovados.flatMap((p) => postsDoPlano(p.itens)),
        },
      };
      return abrirPlano(projeto, plano, material, tarefas);
    },
    async abrirComplemento(projeto, plano, rodada, faltam, pedido) {
      const fonte = (await projetoDaFonte(projeto)) ?? projeto;
      const agora = Date.now();
      const doDia = (await coletadas(client, fonte.id, new Date(agora - 24 * 3_600_000).toISOString())).map((c) => ({
        titulo: c.title,
        dominio: c.sourceDomain ?? "",
      }));
      const noDia = postsDoPlano(plano.itens);
      const desde = new Date(agora - 30 * 86_400_000).toISOString().slice(0, 10);
      const jaUsadas = (await planos.aprovadosDesde(projeto.id, desde)).filter((p) => p.id !== plano.id).flatMap((p) => postsDoPlano(p.itens));
      const janela = [...(await candidatos.buscarDaJanela(projeto.id, JANELA_DAS_PAUTAS_DIAS)).values()].filter(
        (c) => c.status === "approved" && !noDia.includes(c.storyId) && !jaUsadas.includes(c.storyId),
      );
      const prioritarias = fontesPrioritarias(projeto);
      const historico = await historicoDoAssunto(client, fonte.id, agora);
      const pautas = listaVariada(
        janela.map((c) => pautaDoPlano(c, doDia, null, pesoDaFontePrioritaria(c.sourceDomain, prioritarias), historico, new Date(agora))),
        40,
      );
      await buscarVideosDasPautas(
        client,
        projeto,
        pautas.slice(0, PAUTAS_COM_BUSCA_DE_VIDEO).map((p) => ({
          storyId: p.storyId,
          titulo: p.titulo,
          protagonista: String(janela.find((c) => c.storyId === p.storyId)?.classificacao?.atores?.[0] ?? ""),
        })),
      );
      const sugeridos = reelsDoPlano(
        (await reels.sugeridos(projeto.id, REELS_LIDOS_PARA_O_PLANO)).filter((r) => !plano.itens.reels.includes(r.id)),
        pautas,
      );
      if (pautas.length === 0 && sugeridos.length === 0) return null;
      const titulos = await candidatos.buscarPorStoryIds(projeto.id, noDia);
      const material: MaterialDoComplemento = {
        data: plano.data,
        antiexemplos: blocoDosAntiexemplos(await lerAntiexemplos(client, projeto.id)),
        planoId: plano.id,
        rodada,
        faltam,
        pautas,
        reels: sugeridos,
        noDia,
        jaUsadasNoInstagram: jaUsadas,
        tetoDeCarrosseis: tetoDeCarrosseisDoDia(volumesDoProjeto(projeto, plano.data).instagram),
        carrosseisNoDia: await carrosseisVivos(client, projeto.id, plano.data, noDia),
        assuntosDoDia: await assuntosDoDia(client, projeto.id, plano.data),
        noPerfil: await manchetesDoPerfil(client, projeto.id, new Date(agora - DIAS_DO_PERFIL_NO_PLANO * 86_400_000).toISOString().slice(0, 10)),
        ...(pedido ? { pedido } : {}),
      };
      return abrirTarefaDoComplemento(projeto, plano, material, noDia.map((id) => ({ id, titulo: titulos.get(id)?.title ?? id })), tarefas);
    },
    vagasRestantes: (projeto, data) => vagasRestantesDoDia(projeto, data, client),
    async pecasDoInstagram(projeto, data, ids) {
      const { data: linhas, error } = await client
        .from("social_posts")
        .select("status, error_message")
        .eq("project_id", projeto.id)
        .eq("edition_date", data)
        .eq("platform", "instagram");
      if (error) throw new Error(`os posts do dia não puderam ser lidos: ${error.message}`);
      // O post cancelado vira rascunho com "CANCELADO" no motivo (a tabela não tem status de cancelado): não conta.
      const posts = (linhas ?? []).filter(
        (l) => !["cancelled", "failed"].includes(String(l.status)) && !/^(CANCELADO|FALTA A FOTO)/.test(String(l.error_message ?? "")),
      ).length;
      const comOWorker = (await Promise.all(ids.map((id) => reels.porId(id)))).filter((r) => r && (r.estado === "escolhida" || r.estado === "renderizando")).length;
      return posts + comOWorker;
    },
    candidatas: (projeto, ids) => candidatos.buscarPorStoryIds(projeto.id, ids),
    foto: (projeto, id) => lerImagemDaPauta(client, projeto.id, id),
    /*
     * A foto espera o coletor (04/12/2026): com ele ligado e a pauta na fila
     * dele, a tarefa abria antes de a Reuters responder, e o Claude descia
     * para o Commons. Espera no máximo 30 minutos desde a última notícia da
     * pauta; coletor desligado, falha ou estado final não seguram nada.
     */
    async fotoChegando(_projeto, c) {
      if (!workerConfigurado()) return false;
      // Política brasileira não espera a Reuters (07/12/2026): quem tem a foto é a Câmara e o Senado.
      if (c.classificacao && ehPoliticaBrasileira(c.classificacao)) return false;
      const termo = termoDaPauta({ storyId: c.storyId, atores: (c.classificacao?.atores ?? []).map(String), titulo: c.title });
      if (!termo) return false;
      const n = await niveisDoWorker(termo);
      return coletorAindaBuscando(n);
    },
    async abrirFoto(projeto, plano, c) {
      const cena = plano.itens.cenas[c.storyId];
      const ehCarrossel = postsDoPlano(plano.itens).includes(c.storyId) && postEscritoEmSlides(plano.itens, c.storyId);
      const lista = await candidatasDaFoto(
        paraImagemDaCandidata(c),
        { consulta: cena?.consulta ?? "", objeto: cena?.objeto ?? "", falhou: !cena, motivo: cena ? "cena do Claude, no plano" : "sem cena no plano", custoUsd: 0 },
        // A foto que já saiu nos últimos 30 dias nem é oferecida (08/12/2026).
        { env: process.env, client, bancosOficiais: true, jaUsadasRecentemente: await fotosDosUltimosDias(client, projeto.id, plano.data, c.storyId) },
        undefined,
        undefined,
        undefined,
        ehCarrossel ? medirFoto : undefined,
      );
      // Os quatro níveis (03/12/2026): o Claude lê o estado e decide a descida.
      const termoDoAcervo = termoDaPauta({ storyId: c.storyId, atores: (c.classificacao?.atores ?? []).map(String), cena: cena?.consulta, titulo: c.title });
      const niveis = termoDoAcervo && workerConfigurado() ? textoDosNiveis(termoDoAcervo, await niveisDoWorker(termoDoAcervo)) : "";
      // Sem candidata, a tarefa abre assim mesmo: o Claude acha a foto na web (06/11/2026).
      return abrirFoto(
        projeto,
        plano.data,
        {
          storyId: c.storyId,
          titulo: c.title,
          resumo: c.summary.slice(0, 800),
          categoria: String(c.classificacao?.eixo ?? ""),
          candidatas: lista.map(({ asset: _a, ...resto }) => resto),
          assets: lista.map((x) => x.asset),
          ...(niveis ? { termoDoAcervo, niveis } : {}),
          // O post em carrossel pede as fotos dos slides junto com a da capa (09/11/2026).
          ...(ehCarrossel ? { fotosDoCarrossel: 4 } : {}),
        },
        tarefas,
      );
    },
    async abrirPacote(projeto, data, c, angulo) {
      // Sem leitura, o Claude lê pela web (06/11/2026): antes a pauta saía do plano em silêncio.
      const lido = await buscarTextoDaFonte(c.canonicalUrl || c.url).catch(() => null);
      let texto = lido?.texto ?? "";
      // A Reuters recusa o servidor (07/12/2026): o coletor do computador traz o texto junto.
      if (texto.length < 400) {
        const { data: linha } = await client.from("news_candidates").select("metadata_json").eq("id", c.id).maybeSingle();
        const guardado = textoGuardadoPeloColetor((linha as { metadata_json?: unknown } | null)?.metadata_json);
        if (guardado.length > texto.length) texto = guardado;
      }
      // A pergunta de contexto do editor-chefe vai para a apuração (11/12/2026).
      return abrirPacote(projeto, data, { storyId: c.storyId, titulo: c.title, url: c.canonicalUrl || c.url, texto, ...(angulo ? { angulo } : {}) }, tarefas);
    },
    reels: async (_projeto, ids) => (await Promise.all(ids.map((id) => reels.porId(id)))).filter((r): r is NonNullable<typeof r> => r !== null),
    async escolherReel(id, data) {
      // O worker abre as tarefas e procura vaga pela data do PLANO, e não pela de hoje (16/12/2026).
      const { data: linha } = await client.from("reels_candidatos").select("metricas").eq("id", id).maybeSingle();
      if (linha) {
        const { error } = await client
          .from("reels_candidatos")
          .update({ metricas: { ...((linha.metricas ?? {}) as Record<string, unknown>), data_do_plano: data } })
          .eq("id", id);
        if (error) console.error(`[MCP DIA] data do plano do Reel ${id} não gravada: ${error.message}`);
      }
      return reels.escolher(id);
    },
    async anotarAnguloDoReel(id, angulo) {
      const { data: linha } = await client.from("reels_candidatos").select("metricas").eq("id", id).maybeSingle();
      if (!linha) return;
      await client
        .from("reels_candidatos")
        .update({ metricas: { ...((linha.metricas ?? {}) as Record<string, unknown>), angulo } })
        .eq("id", id);
    },
    async verificarPeloPlano(projeto, storyIds) {
      const mapa = await candidatos.buscarPorStoryIds(projeto.id, storyIds);
      for (const c of mapa.values()) {
        if (c.verificacao?.status === "confirm") continue;
        await candidatos.gravarVerificacao(c.id, {
          status: "confirm",
          motivo: "aprovada pelo dono no plano do dia",
          divergencias: [],
          verificadoEm: new Date().toISOString(),
          canal: "plano",
          inputHash: "plano-do-dia",
        });
      }
    },
    async postAgendado(projeto, data, storyId) {
      /*
       * O post que achou vaga só no dia seguinte (10/11/2026) conta como
       * agendado, e o que o dono levou para um dia anterior também (16/12/2026):
       * sem isso cada passo do dia redesenhava de novo todos os posts movidos,
       * cerca de 110 segundos, e o conector esgotava o tempo.
       */
      const { data: linhas } = await client
        .from("social_posts")
        .select("id, content_json->falta_a_foto")
        .eq("project_id", projeto.id)
        .gte("edition_date", somarDias(data, -DIAS_DO_POST_MOVIDO))
        .lte("edition_date", somarDias(data, DIAS_PARA_ACHAR_VAGA))
        .eq("story_id", storyId)
        .limit(20);
      // O rascunho que espera a foto não é o post pronto (16/12/2026).
      return ((linhas ?? []) as Array<{ falta_a_foto?: unknown }>).some((l) => l.falta_a_foto !== true);
    },
    fotoServeNoCarrossel: async (url) => motivoDoTamanho(await medirFoto(url)) === null,
    rascunhoSemFoto: async (projeto, storyId) => Boolean(await (await import("../post/rascunho-sem-foto")).rascunhoDaPauta(client, projeto.id, storyId)),
    async iniciarPost(projeto, data, storyId, opcoes) {
      const plano = await planos.doDia(projeto.id, data);
      const carrossel = postsDoPlano(plano.itens).includes(storyId) && postEscritoEmSlides(plano.itens, storyId);
      const angulo = plano.itens.angulos?.[storyId];
      const antiexemplos = blocoDosAntiexemplos(await lerAntiexemplos(client, projeto.id));
      const r = await iniciarPost(projeto, { storyId, data, carrossel, antiexemplos, ...(angulo ? { angulo } : {}), ...(opcoes?.semFoto ? { semFoto: true } : {}) }, post);
      return r.ok ? r.tarefa : { erro: r.error };
    },
    async agendarPost(projeto, data, storyId) {
      // O formato que o plano aprovado deu ao post (09/11/2026): Reel de foto ou estático.
      const plano = await planos.doDia(projeto.id, data);
      const formato = formatoDoPost(plano.itens, storyId);
      const r = await agendarPost(projeto, { storyId, data, formato }, post);
      return r.ok ? { ok: true, semFoto: r.semFoto === true } : { ok: false, error: r.error };
    },
    async artigoGravado(projeto, data, storyId) {
      const t = (await tarefas.doDia(projeto.id, data)).find((x) => x.tipo === "escrever_artigo" && x.chave === storyId);
      return Boolean((t?.resultado as { pronto?: unknown } | null)?.pronto);
    },
    async iniciarArtigo(projeto, plano, storyId) {
      const c = (await candidatos.buscarPorStoryIds(projeto.id, [storyId])).get(storyId);
      if (!c?.factualPackage) return { erro: "sem pacote factual" };
      const lista = artigosDoPlano(plano.itens);
      const indice = Math.max(0, lista.indexOf(storyId));
      const horarios = horariosDosArtigos(lista.length, plano.data, projeto.timezone, horariosDoPortal(projeto));
      return iniciarArtigo(
        projeto,
        {
          storyId,
          data: plano.data,
          publicarEm: horarios[indice] ?? horarios[0],
          candidata: c,
          foto: await lerImagemDaPauta(client, projeto.id, storyId),
          ...(plano.itens.angulos?.[storyId] ? { angulo: plano.itens.angulos[storyId] } : {}),
          antiexemplos: blocoDosAntiexemplos(await lerAntiexemplos(client, projeto.id)),
        },
        artigo,
      );
    },
    async newsletterGravada(projeto, data) {
      const { data: linhas } = await client.from("news_editions").select("id").eq("project_id", projeto.id).eq("edition_date", data).limit(1);
      return (linhas ?? []).length > 0;
    },
    async avancarNewsletter(projeto: Project, data: string) {
      const r = await avancarNewsletter(projeto, data, newsletter);
      if (r.desfecho === "tarefa") return { tarefa: r.tarefa };
      if (r.desfecho === "pronto") return { pronta: true };
      return { motivo: r.motivos.join("; ") };
    },
    async revisarArte(projeto, data, storyId, canal, doDia) {
      const peca = await pecaParaRevisar(client, projeto.id, data, storyId, canal);
      if (!peca) return null;
      const decisao = decidirRevisao(revisoesDaPeca(doDia, storyId, canal), peca.versao);
      if (!decisao) return null;
      const material: MaterialDaRevisao = { storyId, canal, rodada: decisao.abrir, reprovacoesAntes: decisao.reprovacoesAntes, ...peca };
      return abrirRevisao(projeto.id, data, material, await errosRecentesDaEtapa(projeto, canal, "imagem"), tarefas);
    },
  };
}

/** O card do portal e a foto do e-mail cortam a 25% da altura (`recorteDaFoto`, em `src/lib/imagem-da-capa.ts`). */
const RECORTE_DO_PORTAL = { largura: 1280, altura: 720, posX: 0.5, posY: 0.25 };
const RECORTE_DO_EMAIL = { largura: 600, altura: 360, posX: 0.5, posY: 0.25 };

type PecaParaRevisar = Pick<MaterialDaRevisao, "manchete" | "versao" | "imagens" | "ampliacoes">;

/**
 * Quanto a capa e cada foto de slide são esticadas na tela 1080x1350 (14/12/2026),
 * pela medida lida no cabeçalho do JPEG. Arquivo sem medida legível fica de fora:
 * não saber não é reprovar.
 */
async function ampliacoesDoPost(capa: string, slides: string[]): Promise<AmpliacaoDaFoto[]> {
  const { medirImagemDoBanco } = await import("@/lib/server/visual/bancos-oficiais/rede");
  const pedidos = [
    { rotulo: "capa", url: capa },
    ...slides.map((url, i) => ({ rotulo: `slide ${i + 2}`, url })),
  ].filter((p) => /^https?:\/\//.test(p.url));
  const medidas = await Promise.all(pedidos.map((p) => medirImagemDoBanco(p.url, { espaco: 0 }).catch(() => null)));
  const saida: AmpliacaoDaFoto[] = [];
  pedidos.forEach((p, i) => {
    const m = medidas[i];
    const fator = m ? fatorDeAmpliacao(m.largura, m.altura) : null;
    if (fator !== null) saida.push({ rotulo: p.rotulo, fator });
  });
  return saida;
}

const ESTADOS_SEM_REVISAO = ["cancelada", "descartada", "reprovada"];

/**
 * A peça do canal como o leitor vai vê-la, ou null quando não há o que
 * revisar: ainda não gravada, já publicada ou fora da fila (08/12/2026).
 */
export async function pecaParaRevisar(
  client: SupabaseClient,
  projectId: string,
  data: string,
  storyId: string,
  canal: CanalDaRevisao,
  /** O relógio da fila pergunta a cada minuto só pela versão: não baixa as fotos para medir. */
  semMedir = false,
): Promise<PecaParaRevisar | null> {
  if (canal === "post") {
    const { data: linhas } = await client
      .from("social_posts")
      .select("title, status, slides_manifest, content_json")
      .eq("project_id", projectId)
      .gte("edition_date", data)
      .lte("edition_date", somarDias(data, DIAS_PARA_ACHAR_VAGA))
      .eq("story_id", storyId)
      .order("created_at", { ascending: false })
      .limit(1);
    const l = (linhas ?? [])[0] as { title?: string; status?: string; slides_manifest?: unknown; content_json?: Record<string, unknown> | null } | undefined;
    if (!l || l.status === "published" || l.status === "failed") return null;
    const manifesto = (Array.isArray(l.slides_manifest) ? l.slides_manifest : []) as Array<{ url?: string; sha256?: string }>;
    const telas = manifesto.filter((m) => typeof m.url === "string" && m.url);
    if (!telas.length) return null;
    const original = (l.content_json?.visual as { imageUrl?: string } | undefined)?.imageUrl;
    /*
     * O carrossel montado como Reel (09/12/2026): o arquivo é o vídeo, e o
     * revisor vê um quadro do meio de cada tela, sem o fechamento fixo.
     */
    const doReel = l.content_json?.formato === "reel" ? (l.content_json?.reel_do_carrossel as { telas?: number } | undefined) : undefined;
    if (doReel && typeof doReel.telas === "number" && doReel.telas > 0) {
      const { duracoesDasTelas, TRANSICAO_S } = await import("@/lib/server/social/reel-do-carrossel");
      const d = duracoesDasTelas(doReel.telas);
      let inicio = 0;
      const meios = d.map((x) => {
        const m = inicio + x / 2;
        inicio += x - TRANSICAO_S;
        return Math.round(m * 10) / 10;
      });
      const revistos = (meios.length > 1 ? meios.slice(0, -1) : meios).slice(0, 5);
      const video = telas[0].url!;
      return {
        manchete: l.title ?? "",
        versao: telas.map((t) => t.sha256 ?? t.url).join(","),
        imagens: [
          { rotulo: "capa do Reel, como sai no feed", url: video, largura: 720, segundo: revistos[0] },
          { rotulo: "capa do Reel no tamanho do celular", url: video, largura: 360, segundo: revistos[0] },
          ...revistos.slice(1).map((s, i) => ({ rotulo: `tela ${i + 2} do Reel`, url: video, largura: 720, segundo: s })),
          ...(original ? [{ rotulo: "foto original da capa, inteira (para medir o foco)", url: original, largura: 720 }] : []),
        ],
      };
    }
    // O último slide do carrossel é a arte fixa da newsletter: não há o que revisar nele.
    const revistas = (telas.length > 1 ? telas.slice(0, -1) : telas).slice(0, 5);
    const fotosDosSlides = (((l.content_json?.carrossel as { fotos?: Array<{ imageUrl?: string } | null> } | undefined)?.fotos) ?? []).map((f) => f?.imageUrl ?? "");
    const ampliacoes = semMedir ? [] : await ampliacoesDoPost(original ?? "", fotosDosSlides);
    return {
      ...(ampliacoes.length ? { ampliacoes } : {}),
      manchete: l.title ?? "",
      versao: telas.map((t) => t.sha256 ?? t.url).join(","),
      imagens: [
        { rotulo: "capa, como sai no feed", url: revistas[0].url!, largura: 720 },
        { rotulo: "capa no tamanho do celular", url: revistas[0].url!, largura: 360 },
        ...revistas.slice(1).map((t, i) => ({ rotulo: `slide ${i + 2}`, url: t.url!, largura: 720 })),
        ...(original ? [{ rotulo: "foto original da capa, inteira (para medir o foco)", url: original, largura: 720 }] : []),
      ],
    };
  }

  const { data: linhas } = await client
    .from("aprovacoes")
    .select("peca_id, estado, liberado_em, resumo")
    .eq("project_id", projectId)
    .eq("ramo", canal)
    .contains("resumo", { contexto: { pautas: [{ storyId }] } })
    .order("created_at", { ascending: false })
    .limit(1);
  const a = (linhas ?? [])[0] as { peca_id: string; estado: string; liberado_em: string | null; resumo: Record<string, unknown> | null } | undefined;
  if (!a || a.liberado_em || ESTADOS_SEM_REVISAO.includes(a.estado)) return null;
  const contexto = (a.resumo?.contexto ?? {}) as { pautas?: Array<{ storyId?: string; titulo?: string }>; imagens?: Record<string, string> };
  const titulo = contexto.pautas?.find((p) => p.storyId === storyId)?.titulo ?? "";

  if (canal === "artigo") {
    const { data: m } = await client.from("articles").select("title, cover_image, status").eq("id", a.peca_id).maybeSingle();
    const capa = typeof m?.cover_image === "string" ? m.cover_image : "";
    if (!capa || m?.status === "published") return null;
    return {
      manchete: (typeof m?.title === "string" && m.title) || titulo,
      versao: capa,
      imagens: [
        { rotulo: "capa no card do portal (16:9)", url: capa, recorte: RECORTE_DO_PORTAL, largura: 720 },
        { rotulo: "card no tamanho do celular", url: capa, recorte: RECORTE_DO_PORTAL, largura: 360 },
      ],
    };
  }

  const foto = contexto.imagens?.[storyId] ?? "";
  if (!foto) return null;
  return {
    manchete: titulo,
    versao: foto,
    imagens: [
      { rotulo: "foto da história no e-mail (600x360)", url: foto, recorte: RECORTE_DO_EMAIL, largura: 600 },
      { rotulo: "a mesma foto no tamanho do celular", url: foto, recorte: RECORTE_DO_EMAIL, largura: 320 },
    ],
  };
}

/** Os endereços das fotos que saíram em post ou matéria nos últimos 30 dias, menos as desta pauta (08/12/2026). */
async function fotosDosUltimosDias(client: SupabaseClient, projectId: string, data: string, storyId: string): Promise<string[]> {
  const desde = new Date(Date.parse(`${data}T12:00:00Z`) - 30 * 86_400_000).toISOString().slice(0, 10);
  const urls: string[] = [];
  const { data: posts } = await client
    .from("social_posts")
    .select("content_json")
    .eq("project_id", projectId)
    .gte("edition_date", desde)
    .neq("story_id", storyId);
  for (const l of (posts ?? []) as Array<{ content_json: Record<string, unknown> | null }>) {
    const c = l.content_json ?? {};
    const v = (c.visual as { imageUrl?: string } | undefined)?.imageUrl;
    if (v) urls.push(v);
    for (const f of ((c.carrossel as { fotos?: Array<{ imageUrl?: string } | null> } | undefined)?.fotos ?? [])) if (f?.imageUrl) urls.push(f.imageUrl);
  }
  const { data: materias } = await client
    .from("articles")
    .select("cover_image")
    .eq("project_id", projectId)
    .gte("published_at", `${desde}T00:00:00Z`);
  for (const m of (materias ?? []) as Array<{ cover_image: string | null }>) if (m.cover_image) urls.push(m.cover_image);
  return urls;
}
