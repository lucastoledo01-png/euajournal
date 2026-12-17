import { visualGravavel } from "../dia/material";
import type { ResultadoVisual } from "@/lib/server/visual/tipos";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Project } from "@/lib/server/projects";
import { modoDaFila } from "@/lib/server/aprovacao/modo";
import { opcoesDaFilaParaOStore, projetoDaFila } from "@/lib/server/aprovacao/integracao";
import { montarContexto, pautaAvaliadaDoContexto } from "@/lib/server/aprovacao/contexto-de-producao";
import type { CandidataPersistida } from "@/lib/server/editorial/candidatos-store";
import { entidadesDaClassificacao } from "@/lib/server/editorial/classificador";
import { impressaoDoAcontecimento } from "@/lib/server/editorial/fingerprint";
import { chapeuDaPeca, gramaticaEfetiva, renderizarCapas, type EntradaDaCapa } from "@/lib/server/social/arte";
import { congelarArtefato, congelarCarrossel, sha256De, type ArtefatoCongelado, type ArtefatoDeSlide } from "@/lib/server/social/artefato";
import { entradasDoCarrossel } from "@/lib/server/social/carrossel/arte";
import type { CopyDoCarrossel } from "@/lib/server/social/carrossel/copy";
import { papeisDoModelo } from "@/lib/server/social/carrossel/estrutura";
import { podarMioloSemFoto } from "@/lib/server/social/carrossel/fotos";
import type { CarrosselGerado } from "@/lib/server/social/gerador";
import type { FotoDoSlide } from "../dia/fotos";
import { subirArquivoParaStorage } from "@/lib/server/social/instagram/armazenamento";
import { renderizarReelDeFoto, type Foco, type ReelDeFoto, type RegistroDoReelDeFoto } from "@/lib/server/social/reel-de-foto";
import { congelarReelDoCarrossel, type RegistroDoReelDoCarrossel } from "@/lib/server/social/reel-do-carrossel";
import { legendaDoInstagram, linhaDeCredito } from "@/lib/server/social/legenda-final";
import { modoDoPipelineSocial, permiteEnforce } from "@/lib/server/social/modo";
import { proximaVagaDoInstagram } from "@/lib/server/social/proxima-vaga";
import { topicoDaPauta } from "@/lib/server/social/selecao";
import { avaliarPostSocial } from "@/lib/server/social/social-guard";
import { chaveDeIdempotencia, criarSocialPostsStore, resolverOrigem } from "@/lib/server/social/social-posts-store";
import type { TarefasStore } from "../tarefas-store";
import type { MaterialDaEscrita, ResultadoDaEscrita } from "./fluxo";
import { visualDoMaterial } from "./material";
import { FOTO_PEQUENA, medirFoto, motivoDoTamanho, type Medidor } from "@/lib/server/social/foto-do-carrossel";

/**
 * Montar e agendar o post do Claude (27/10/2026).
 *
 * A mesma sequência que `rodarCicloSocial` faz depois da redação
 * (`social/pipeline-v2.ts`), sem modelo nenhum: os portões, a vaga, o chapéu,
 * a arte congelada, o crédito da legenda e a gravação pelo store, que grava o
 * histórico editorial e põe o post na fila de aprovação.
 *
 * Os portões que o store pula são repetidos aqui, porque quem chama o store
 * direto passa por fora do ciclo:
 *
 * - a fila de aprovação em `enforce`, sem exceção: no motor Claude nada vai ao
 *   ar sem alguém aprovar no painel (decisão do dono);
 * - o Social V2 em `enforce` no projeto, e a liberação do ambiente
 *   (`permiteEnforce`), as mesmas do ciclo.
 *
 * Na v1 a peça é única, no molde jornal, sem bolha: a bolha pede detecção de
 * rosto, que é chamada de modelo, e ainda não virou tarefa do Claude.
 */

export type DepsDoAgendamento = {
  client: SupabaseClient;
  tarefas: TarefasStore;
  candidata: (projectIdDaFonte: string, storyId: string) => Promise<CandidataPersistida | null>;
  /** A foto da pauta AGORA (16/12/2026): a escrita pode ter começado sem ela. */
  fotoDaPauta?: (projectId: string, storyId: string) => Promise<ResultadoVisual | null>;
  env?: Record<string, string | undefined>;
  agora?: () => Date;
  /** Só para teste: o render e o congelamento de verdade abrem o Chromium. */
  renderizar?: typeof renderizarCapas;
  congelar?: typeof congelarArtefato;
  renderizarReel?: typeof renderizarReelDeFoto;
  congelarCarrossel?: typeof congelarCarrossel;
  congelarReelDoCarrossel?: typeof congelarReelDoCarrossel;
  subir?: (buffer: Buffer, caminho: string, mime: string) => Promise<string | null>;
  fetcher?: typeof fetch;
  medir?: Medidor;
};

/**
 * O formato da peça do Claude. Desde 09/12/2026 "reel" é o carrossel montado
 * como vídeo, sem música (`social/reel-do-carrossel.ts`); o Reel de foto ficou
 * só como rede, quando o carrossel não fecha.
 */
export type FormatoDaPeca = "reel" | "estatico" | "carrossel";

/** O bucket dos Reels (`social/reels/trabalho.ts`): o MP4 passa do teto do `public_assets`. */
const BUCKET_DOS_REELS = "reels";

export type PedidoDoPost = { storyId: string; data: string; formato?: FormatoDaPeca; foco?: Partial<Foco> };

/** `semFotoNoCarrossel`: o texto está pronto, e o que falta é foto com tamanho; o post vira rascunho. */
type Falha = { ok: false; error: string; semFotoNoCarrossel?: true };

function falha(error: string): Falha {
  return { ok: false, error };
}

/** O post pronto: a escrita que passou na auditoria e na guarda, com o material dela. */
async function postPronto(projeto: Project, storyId: string, data: string, deps: DepsDoAgendamento) {
  const tarefas = await deps.tarefas.doDia(projeto.id, data);
  const escrita = tarefas.find((t) => t.tipo === "escrever_post" && t.chave === storyId);
  if (!escrita) return falha(`não há escrita da pauta ${storyId} em ${data}`);
  const resultado = escrita.resultado as ResultadoDaEscrita | null;
  if (escrita.estado !== "entregue" || !resultado?.pronto) {
    return falha("o post ainda não passou pela auditoria e pela guarda: peça a próxima tarefa e entregue");
  }
  let material = escrita.material as MaterialDaEscrita;
  const medir = deps.medir ?? medirFoto;
  const serve = async (url: string) => motivoDoTamanho(await medir(url).catch(() => null)) === null;
  if (deps.fotoDaPauta && !(material.visual.imageUrl && (await serve(String(material.visual.imageUrl))))) {
    const foto = await deps.fotoDaPauta(projeto.id, storyId);
    if (foto?.status === "SELECTED" && foto.asset && (await serve(foto.asset.imageUrl))) material = { ...material, visual: visualGravavel(foto) };
  }
  const candidata = await deps.candidata(material.origem.projectId, storyId);
  const pauta = pautaAvaliadaDoContexto(material.pauta, candidata);
  const veredicto = avaliarPostSocial(
    resultado.copy,
    {
      pauta,
      pacote: material.pacote,
      candidata,
      keyword: material.keyword,
      fechamentoDaNewsletter: (deps.env ?? process.env).NEWSLETTER_FINAL_LINE,
      hashtags: material.hashtags,
    },
    resultado.reparos,
  );
  // A guarda é determinística: o que passou na entrega passa aqui. Se não passar, algo mudou no meio.
  if (!veredicto.passed) {
    return falha(`a guarda não confirma mais o post: ${veredicto.issues.map((i) => i.detalhe).join("; ")}`);
  }
  return { ok: true as const, escrita, material, pauta, candidata, veredicto, copy: resultado.copy };
}

function capaDo(pronto: Exclude<Awaited<ReturnType<typeof postPronto>>, Falha>): EntradaDaCapa {
  const visual = visualDoMaterial(pronto.material);
  const eixo = pronto.pauta.classificacao.eixo ?? "";
  const chapeu = chapeuDaPeca({ eixo, textos: [pronto.copy.headline, pronto.material.pauta.titulo, pronto.material.pauta.resumo] });
  const gramatica = gramaticaEfetiva({ pedida: "jornal", eixo, chapeu, headline: pronto.copy.headline, comFoto: true });
  return {
    headline: pronto.copy.headline,
    eixo,
    chapeu,
    asset: visual.asset,
    assetSecundario: null,
    motivoSemFoto: "",
    gramatica,
  };
}

type Pronto = Exclude<Awaited<ReturnType<typeof postPronto>>, Falha>;

/** O foco que o Claude deu ao escolher a foto, quando o pedido não traz outro. */
async function focoDaFoto(projeto: Project, pedido: PedidoDoPost, deps: DepsDoAgendamento): Promise<Partial<Foco> | undefined> {
  if (pedido.foco && (pedido.foco.x !== undefined || pedido.foco.y !== undefined)) return pedido.foco;
  const tarefas = await deps.tarefas.doDia(projeto.id, pedido.data);
  const foto = tarefas
    .filter((t) => t.tipo === "escolher_foto" && t.chave === pedido.storyId && t.estado === "entregue")
    .sort((a, b) => b.criadaEm.localeCompare(a.criadaEm))[0];
  const foco = (foto?.resultado as { foco?: Partial<Foco> } | null)?.foco;
  return foco && typeof foco === "object" ? foco : undefined;
}

/** O Reel de foto da pauta (09/11/2026): a foto aprovada, o chapéu e a manchete com o destaque. */
async function reelDoPost(
  pronto: Pronto,
  pedido: PedidoDoPost,
  deps: DepsDoAgendamento,
  projeto?: Project,
): Promise<{ ok: true; reel: ReelDeFoto; registro: RegistroDoReelDeFoto } | Falha> {
  const visual = visualDoMaterial(pronto.material);
  const url = visual.asset?.imageUrl;
  if (!url) return falha("a pauta não tem foto aprovada, e o Reel é feito da foto");
  let foto: Buffer;
  try {
    const r = await (deps.fetcher ?? fetch)(url, {
      headers: { "User-Agent": "eua.journal/1.0 (+https://euajournal.com)" },
      signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok) return falha(`a foto não baixou (${r.status}): ${url}`);
    foto = Buffer.from(await r.arrayBuffer());
  } catch (e) {
    return falha(`a foto não baixou: ${e instanceof Error ? e.message : String(e)}`);
  }
  const capa = capaDo(pronto);
  const foco = projeto ? await focoDaFoto(projeto, pedido, deps) : pedido.foco;
  try {
    const chapeu = capa.chapeu ?? "";
    const destaque = pronto.copy.destaque ?? "";
    const reel = await (deps.renderizarReel ?? renderizarReelDeFoto)({ foto, chapeu, manchete: pronto.copy.headline, destaque, foco });
    const focoGravado = foco && (foco.x !== undefined || foco.y !== undefined) ? { x: foco.x ?? 0.5, y: foco.y ?? 0.2 } : null;
    return { ok: true, reel, registro: { destaque, foco: focoGravado, chapeu, recorte: reel.recorte, corpo: reel.corpo } };
  } catch (e) {
    return falha(`o Reel não fechou: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** As fotos dos slides que o Claude entregou junto com a da capa (`extras_resolvidas`). */
async function fotosDosSlidesGravadas(projeto: Project, pedido: PedidoDoPost, deps: DepsDoAgendamento): Promise<FotoDoSlide[]> {
  const tarefas = await deps.tarefas.doDia(projeto.id, pedido.data);
  const foto = tarefas
    .filter((t) => t.tipo === "escolher_foto" && t.chave === pedido.storyId && t.estado === "entregue")
    .sort((a, b) => b.criadaEm.localeCompare(a.criadaEm))[0];
  const lista = (foto?.resultado as { extras_resolvidas?: unknown } | null)?.extras_resolvidas;
  return Array.isArray(lista)
    ? (lista as FotoDoSlide[]).filter((f) => f && typeof f.imageUrl === "string" && f.imageUrl)
    : [];
}

type PecasDoCarrossel = {
  ok: true;
  entradas: ReturnType<typeof entradasDoCarrossel>["entradas"];
  fotos: FotoDoSlide[];
  carrossel: CarrosselGerado;
  copy: CopyDoCarrossel;
};

/**
 * O carrossel de notícia da pauta (09/11/2026): a capa com a foto aprovada e
 * um slide por passo, cada um com a foto que o Claude escolheu para ele. Slide
 * sem foto sai (`podarMioloSemFoto`); abaixo do mínimo, não há carrossel, e
 * quem chama faz o Reel de foto no lugar.
 */
async function pecasDoCarrossel(projeto: Project, pronto: Pronto, pedido: PedidoDoPost, deps: DepsDoAgendamento): Promise<PecasDoCarrossel | Falha> {
  const forma = pronto.material.carrossel;
  const copy = pronto.copy as CopyDoCarrossel;
  if (!forma || !Array.isArray(copy.slides) || copy.slides.length === 0) {
    return falha("a escrita desta pauta não foi feita como carrossel");
  }
  const medir = deps.medir ?? medirFoto;
  const doTamanho = async (url: string) => motivoDoTamanho(await medir(url).catch(() => null));
  const daCapa = await doTamanho(visualDoMaterial(pronto.material).asset?.imageUrl ?? "");
  if (daCapa) return { ...falha(`a foto da capa não serve: ${daCapa}`), semFotoNoCarrossel: true };
  // A foto pequena sai do slide dela, e não é ampliada (17/12/2026).
  const gravadas = await fotosDosSlidesGravadas(projeto, pedido, deps);
  const fotos = await Promise.all(gravadas.map(async (f) => ((await doTamanho(f.imageUrl)) ? null : f)));
  const podado = podarMioloSemFoto({
    papeis: forma.papeis,
    slides: copy.slides,
    fotos: papeisDoModelo(forma.papeis).map((_, i) => fotos[i] ?? null),
  });
  if (podado.formato === "static") return { ...falha(`sem foto para os slides: ${podado.motivo}`), semFotoNoCarrossel: true };
  const capa = capaDo(pronto);
  const comSlides: CopyDoCarrossel = { ...copy, slides: podado.slides };
  const entradas = entradasDoCarrossel(comSlides, podado.papeis, {
    eixo: capa.eixo ?? "",
    ...(capa.chapeu ? { chapeu: capa.chapeu } : {}),
    asset: capa.asset ?? null,
    motivoSemFoto: "",
    gramatica: capa.gramatica ?? "jornal",
    fotosDoMiolo: podado.fotos,
  }).entradas;
  const fotosQueFicaram = podado.fotos
    .filter((f): f is FotoDoSlide => Boolean(f?.imageUrl))
    .map((f) => ({ ...f, attribution: f.attribution ?? "" }));
  return {
    ok: true,
    entradas,
    fotos: fotosQueFicaram,
    copy: comSlides,
    carrossel: { estrutura: forma.estrutura, papeis: podado.papeis, slides: podado.slides, claims: [], removidos: podado.tirados },
  };
}

/** A prévia da peça, para o Claude olhar antes de agendar. Não grava nada. */
export async function montarPost(
  projeto: Project,
  pedido: PedidoDoPost,
  deps: DepsDoAgendamento,
): Promise<{ ok: true; png: Buffer; telas?: Buffer[]; manchete: string; legenda: string; formato: FormatoDaPeca; nota?: string } | Falha> {
  const pronto = await postPronto(projeto, pedido.storyId, pedido.data, deps);
  if (!pronto.ok) return pronto;
  if (!pronto.material.visual.imageUrl) return falha("falta foto para o carrossel: o texto está pronto, e a peça é montada quando a foto for escolhida");
  let credito = linhaDeCredito([visualDoMaterial(pronto.material).asset]);
  /*
   * O post de notícia é publicado como carrossel, slides separados (09/12/2026,
   * dono: "não um vídeo de reels com os slides"). "reel" no plano é lido como
   * carrossel; o Reel de foto não sai mais (10/12/2026).
   */
  let formato = "carrossel" as FormatoDaPeca;
  let nota: string | undefined;
  let png: Buffer | undefined;
  let telas: Buffer[] | undefined;
  // O Reel do carrossel (09/12/2026): a prévia são as mesmas telas; o vídeo é montado no agendamento.
  if (formato === "carrossel" || formato === "reel") {
    const c = await pecasDoCarrossel(projeto, pronto, pedido, deps);
    if (c.ok) {
      const artes = await (deps.renderizar ?? renderizarCapas)(c.entradas);
      if (artes.length === 0) return falha("o render do carrossel não devolveu as telas");
      png = artes[0].jpeg;
      telas = artes.slice(1).map((a) => a.jpeg);
      credito = linhaDeCredito([visualDoMaterial(pronto.material).asset, ...c.fotos]);
    } else {
      // Sem Reel de foto como plano B desde 10/12/2026 (ver `agendarPost`).
      return falha(`o carrossel não fecha (${c.error}). Escolha as fotos dos slides de novo ou deixe a pauta de fora`);
    }
  }
  if (png) {
    // carrossel já desenhado
  } else if (formato === "reel") {
    const reel = await reelDoPost(pronto, pedido, deps, projeto);
    if (!reel.ok) return reel;
    png = reel.reel.quadro;
  } else {
    const [arte] = await (deps.renderizar ?? renderizarCapas)([capaDo(pronto)]);
    if (!arte) return falha("o render não devolveu a peça");
    // A prévia vai em JPEG: o PNG em 2x passa de 4 MB, e a peça congelada para a Meta é feita no agendamento.
    png = arte.jpeg;
  }
  if (!png) return falha("o render não devolveu a peça");
  return {
    ok: true,
    formato,
    png,
    ...(telas ? { telas } : {}),
    ...(nota ? { nota } : {}),
    manchete: pronto.copy.headline,
    legenda: legendaDoInstagram(pronto.veredicto.legendaFinal, { hashtags: "manter", credito }),
  };
}

export async function agendarPost(
  projeto: Project,
  pedido: PedidoDoPost,
  deps: DepsDoAgendamento,
): Promise<{ ok: true; postId: string | null; quando: string; legenda: string; formato: FormatoDaPeca; quadro?: Buffer; nota?: string; semFoto?: boolean } | Falha> {
  const env = deps.env ?? process.env;
  if (modoDaFila(projeto) !== "enforce") {
    return falha("a fila de aprovação do projeto não está em enforce: nada do Claude é agendado sem aprovação no painel");
  }
  if (modoDoPipelineSocial(env, projeto) !== "enforce") {
    return falha("o Social V2 do projeto não está em enforce (settings.capacidades.social)");
  }
  const liberacao = permiteEnforce(env);
  if (!liberacao.permitido) return falha(`o ambiente não libera gravar posts: ${liberacao.motivo}`);

  const pronto = await postPronto(projeto, pedido.storyId, pedido.data, deps);
  if (!pronto.ok) return pronto;

  // Nenhuma candidata serviu: o rascunho entra na revisão com "falta foto para o carrossel", sem arte e sem vaga (16/12/2026).
  const guardarRascunho = async (motivo: string) => {
    const { guardarRascunhoSemFoto } = await import("./rascunho-sem-foto");
    const legenda = legendaDoInstagram(pronto.veredicto.legendaFinal, { hashtags: "manter", credito: "" });
    const r = await guardarRascunhoSemFoto(deps.client, projeto, {
      storyId: pedido.storyId,
      data: pedido.data,
      candidateId: pronto.candidata?.id ?? pronto.material.candidateId,
      copy: pronto.copy,
      manchete: pronto.copy.headline,
      legenda,
      motivo,
      contexto: montarContexto({ data: pedido.data, pautas: [pronto.pauta], pacotes: new Map([[pedido.storyId, pronto.material.pacote]]) }),
    });
    if (!r.ok) return falha(r.error);
    return { ok: true as const, postId: r.postId, quando: "", legenda, formato: "carrossel" as const, semFoto: true, nota: `rascunho guardado: falta foto para o carrossel (${motivo})` };
  };
  if (!pronto.material.visual.imageUrl) return guardarRascunho("nenhuma candidata serviu");

  // Sem vaga no dia do plano, o próximo dia com horário livre (10/11/2026), como no Reel de vídeo.
  const achada = await proximaVagaDoInstagram(projeto, pedido.data, deps);
  if (!achada.ok) return falha(achada.error);
  const { data: dataDaVaga, horaLocal, quandoIso: quando } = achada.vaga;

  const capa = capaDo(pronto);
  const chave = chaveDeIdempotencia(dataDaVaga, pedido.storyId);
  // Ver `montarPost`: o post de notícia é sempre carrossel de slides separados (09/12/2026).
  let formato = "carrossel" as FormatoDaPeca;
  let artefatos: ArtefatoDeSlide[] = [];
  let quadro: Buffer | undefined;
  let registroDoReel: RegistroDoReelDeFoto | undefined;
  let carrossel: PecasDoCarrossel | undefined;
  let carrosselDoReel: PecasDoCarrossel | undefined;
  let reelDoCarrossel: RegistroDoReelDoCarrossel | undefined;
  let nota: string | undefined;
  const subirReel = deps.subir ?? ((b: Buffer, c: string, m: string) => subirArquivoParaStorage(b, c, m, BUCKET_DOS_REELS));
  if (formato === "reel") {
    // O carrossel montado como Reel, sem música (09/12/2026); sem slides, o Reel de foto da mesma pauta.
    const c = await pecasDoCarrossel(projeto, pronto, pedido, deps);
    if (c.ok) {
      const v = await (deps.congelarReelDoCarrossel ?? congelarReelDoCarrossel)({ entradas: c.entradas, pasta: `${projeto.slug}/${dataDaVaga}/${chave}`, subir: subirReel });
      if (v.ok) {
        carrosselDoReel = c;
        reelDoCarrossel = v.registro;
        artefatos = [{ ...v.artefato, index: 1 }];
        quadro = v.quadro;
      } else {
        nota = `o carrossel em Reel não fechou (${v.motivo}); saiu como Reel de foto`;
      }
    } else {
      nota = `sem slides para o Reel (${c.error}); saiu como Reel de foto`;
    }
  }
  if (formato === "carrossel") {
    const c = await pecasDoCarrossel(projeto, pronto, pedido, deps);
    const congelado = c.ok ? await (deps.congelarCarrossel ?? congelarCarrossel)({ slides: c.entradas, path: `${projeto.slug}/${dataDaVaga}/${chave}` }) : null;
    if (c.ok && congelado?.ok) {
      carrossel = c;
      artefatos = congelado.artefatos;
    } else if ((!c.ok && c.semFotoNoCarrossel) || (congelado && !congelado.ok && congelado.motivo.includes(FOTO_PEQUENA))) {
      return guardarRascunho(!c.ok ? c.error : congelado && !congelado.ok ? congelado.motivo : "foto pequena");
    } else {
      /*
       * Até 10/12/2026 o carrossel que não fechava virava o Reel de foto da
       * mesma pauta (zoom lento numa foto). O dono já tinha descartado esse
       * formato, e ele voltou por aqui com metade do rosto do Jensen Huang.
       * Agora a peça não sai, com o motivo: quem refaz é a foto dos slides.
       */
      return falha(
        `o carrossel não fechou (${c.ok ? (congelado && !congelado.ok ? congelado.motivo : "sem artefato") : c.error}). O Reel de foto não é mais plano B: escolha as fotos dos slides de novo ou deixe a pauta de fora`,
      );
    }
  }
  if (carrossel || reelDoCarrossel) {
    // já congelado
  } else if (formato === "reel") {
    const r = await reelDoPost(pronto, pedido, deps, projeto);
    if (!r.ok) return r;
    const sha = sha256De(r.reel.video);
    const subir = subirReel;
    // O hash no nome: a versão refeita é outro arquivo, nunca o mesmo sobrescrito.
    const caminho = `${projeto.slug}/${dataDaVaga}/${chave}/reel-${sha.slice(0, 12)}.mp4`;
    const url = await subir(r.reel.video, caminho, "video/mp4");
    if (!url) return falha(`o Storage recusou o Reel em ${caminho}`);
    const artefato: ArtefatoCongelado = {
      url,
      path: caminho,
      filename: `reel-${sha.slice(0, 12)}.mp4`,
      mime: "video/mp4",
      sha256: sha,
      bytes: r.reel.video.byteLength,
      largura: 1080,
      altura: 1920,
      otimizado: false,
    };
    artefatos = [{ ...artefato, index: 1 }];
    quadro = r.reel.quadro;
    registroDoReel = r.registro;
  } else {
    const congelado = await (deps.congelar ?? congelarArtefato)({ capa, path: `${projeto.slug}/${dataDaVaga}/${chave}` });
    if (!congelado.ok) return falha(`a arte não fechou: ${congelado.motivo}`);
    artefatos = [{ ...congelado.artefato, index: 1 }];
  }

  const visual = visualDoMaterial(pronto.material);
  const slides = carrossel ?? carrosselDoReel;
  const fotosQueForam = [visual.asset, ...(slides?.fotos ?? [])];
  const credito = linhaDeCredito(fotosQueForam);
  const legendaFinal = legendaDoInstagram(pronto.veredicto.legendaFinal, { hashtags: "manter", credito });
  const p = projetoDaFila(projeto, projeto.id);
  const store = criarSocialPostsStore(deps.client, opcoesDaFilaParaOStore(p ? { ...p, slug: projeto.slug } : null, deps.client));

  const r = await store.gravar([
    {
      projectId: projeto.id,
      editionDate: dataDaVaga,
      post: {
        pauta: pronto.pauta,
        copy: slides ? slides.copy : pronto.copy,
        ...(slides ? { carrossel: slides.carrossel } : {}),
        veredicto: pronto.veredicto,
        tentativas: pronto.veredicto.attempts,
        tokens: 0,
        custoUsd: 0,
        reparosAplicados: [],
      },
      chapeu: capa.chapeu,
      vaga: { posicao: pronto.material.posicao, slot: `${dataDaVaga}-mcp-${horaLocal}`, quandoIso: quando, horaLocal },
      visual,
      candidateId: pronto.candidata?.id ?? pronto.material.candidateId,
      topicId: topicoDaPauta(pronto.pauta),
      eventFingerprint:
        impressaoDoAcontecimento(entidadesDaClassificacao(pronto.pauta.classificacao)) || pedido.storyId,
      origem: resolverOrigem(pedido.storyId, []),
      formato: carrossel ? "carousel" : formato === "reel" ? "reel" : "static",
      ...(registroDoReel ? { reelDeFoto: registroDoReel } : {}),
      ...(reelDoCarrossel ? { reelDoCarrossel } : {}),
      ...(slides ? { fotosDoCarrossel: slides.fotos } : {}),
      artefatos,
      bolha: false,
      gramatica: capa.gramatica ?? "jornal",
      creditoDaLegenda: credito,
      creditosDasFotos: [...new Set(fotosQueForam.map((f) => (f?.attribution ?? "").trim()).filter(Boolean))],
      legendaFinal,
      contexto: montarContexto({
        data: dataDaVaga,
        pautas: [pronto.pauta],
        pacotes: new Map([[pedido.storyId, pronto.material.pacote]]),
      }),
      posicao: pronto.material.posicao,
    },
  ]);
  if (r.erros.length > 0) return falha(`o post não foi gravado: ${r.erros.join("; ")}`);
  if (r.gravados === 0) {
    return falha(`o post não foi gravado: ${r.bloqueadosPorIdempotencia.map((b) => b.motivo).join("; ") || "bloqueado"}`);
  }

  // O rascunho que esperava a foto sai da revisão. Falha aqui não desfaz o post, que já está na fila.
  try {
    const { encerrarRascunhoSemFoto } = await import("./rascunho-sem-foto");
    await encerrarRascunhoSemFoto(deps.client, projeto, pedido.storyId);
  } catch (e) {
    console.error(`[MCP POST] rascunho sem foto da pauta ${pedido.storyId} não encerrado:`, e);
  }

  const { data: gravado } = await deps.client
    .from("social_posts")
    .select("id")
    .eq("project_id", projeto.id)
    .eq("idempotency_key", chave)
    .maybeSingle();
  return { ok: true, postId: (gravado as { id?: string } | null)?.id ?? null, quando, legenda: legendaFinal, formato, ...(quadro ? { quadro } : {}), ...(nota ? { nota } : {}) };
}
