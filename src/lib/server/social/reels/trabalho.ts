import { falaPeloAudio, semPausasLongas } from "./pausas";
import { hashtagsLigadasNoProjeto } from "@/lib/server/social/legenda-final";
import { hashtagsDaPauta } from "@/lib/server/social/legenda";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { disfarcarPalavrasPesadas } from "@/lib/server/social/palavras-pesadas";
import os from "node:os";
import path from "node:path";
import type { Project } from "@/lib/server/projects";
import { projectToday } from "@/lib/server/projects";
import { sha256De, type ArtefatoCongelado } from "@/lib/server/social/artefato";
import { abrirEscritaDoReel, materialDoCandidato } from "@/lib/server/mcp/reels/tarefa";
import { abrirRevisaoDoReel } from "@/lib/server/mcp/reels/revisor";
import type { TarefasStore } from "@/lib/server/mcp/tarefas-store";
import { baixarVideo } from "./baixar";
import type { CandidatoDeReel, CandidatosDeReel } from "./candidatos";
import { canalDoCandidato } from "./canais";
import {
  ASPECTO_DO_MOLDE,
  cortesDeCena,
  folhaDeQuadros,
  medidasDoVideo,
  medirCaixasParaApagar,
  medirCorte,
  medirCorteDoCanal,
  videoEmPe,
  type Corte,
} from "./corte";
import type { ReelParaGravar } from "./gravar";
import { segmentosAte, segmentosDoVtt, transcreverDoArquivo, transcreverDoYoutube, type Segmento } from "./transcricao";
import { ehVideoDoSite } from "./videos-do-site";
import { baixadoPeloColetor } from "./youtube-pelo-coletor";
import { legendasDaNarracao, misturarVoz, narracaoLigada, narrar, vozConfigurada, type Narracao } from "./narracao";

export type VideoEmPe = { emPe: boolean; apagar: Corte[] };

/** O vídeo em pé e as marcas de terceiro a apagar nele. Falha ao medir é "não está em pé": o corte segue como era. */
export function medirVideoEmPe(arquivo: string): VideoEmPe {
  try {
    if (!videoEmPe(medidasDoVideo(arquivo))) return { emPe: false, apagar: [] };
    return { emPe: true, apagar: medirCaixasParaApagar(arquivo) };
  } catch {
    return { emPe: false, apagar: [] };
  }
}

/**
 * O trabalho do worker nos Reels (28/10/2026), em dois passos, cada um pego
 * por reivindicação condicional:
 *
 *   preparar   o Claude escolheu o vídeo: baixa, corta no tempo, mede o corte
 *              dos dois moldes, desenha a folha de quadros, sobe tudo no bucket
 *              `reels` e abre a tarefa `escrever_reel`;
 *   renderizar o Claude entregou o texto: monta o Reel no molde, sobe o MP4 e
 *              grava a linha na fila de aprovação, em `aguardando`.
 *
 * Roda no worker porque precisa de ffmpeg, yt-dlp e Chromium. Falha vira
 * `falhou` com o motivo no candidato; nada aqui publica.
 */

export const BUCKET_DOS_REELS = "reels";

export type DepsDoTrabalho = {
  candidatos: CandidatosDeReel;
  tarefas: TarefasStore;
  projeto: (projectId: string) => Promise<Project | null>;
  subir: (buffer: Buffer, caminho: string, mime: string) => Promise<string | null>;
  gravar: (projeto: Project, reel: ReelParaGravar) => Promise<{ ok: true; postId: string } | { ok: false; error: string }>;
  /** A fala com som, medida no áudio; trocável no teste. */
  fala?: (arquivo: string, trechos: Array<{ inicio: number; fim: number }>) => Array<{ inicio: number; fim: number }>;
  montar: (pedido: {
    video: string;
    formato: "a" | "b";
    linhas: string[];
    rotulo: string;
    categoria: string;
    corte: { x: number; y: number; largura: number; altura: number } | null;
    saida: string;
    trechos?: Array<{ inicio: number; fim: number }>;
    legendas?: Array<{ inicio: number; fim: number; texto: string }>;
    enquadramento?: "cheio" | "quadrado";
    apagar?: Array<{ x: number; y: number; largura: number; altura: number }>;
    borrar?: Array<{ x: number; y: number; largura: number; altura: number; inicio?: number; fim?: number }>;
    tetoDeBytes?: number;
    segundosDaManchete?: number;
  }) => Promise<string>;
  /** Grava um evento em `platform_events` (12/12/2026): a falha que o log do contêiner esconderia. */
  registrarEvento?: (projectId: string, tipo: string, payload: Record<string, unknown>) => Promise<void>;
  /** A voz do eua.journal (09/12/2026); o teste injeta. */
  narrar?: typeof narrar;
  misturar?: typeof misturarVoz;
  env?: Record<string, string | undefined>;
  /** O vídeo em pé e as marcas a apagar nele (10/11/2026); o teste injeta. */
  medirEmPe?: (arquivo: string) => VideoEmPe;
  baixar?: typeof baixarVideo;
  transcrever?: (url: string, idioma: "en" | "pt", pasta: string) => Segmento[];
  /** A fala do arquivo baixado, pelo whisper.cpp do worker; o teste injeta. */
  transcreverArquivo?: (arquivo: string, pasta: string) => { idioma: string | null; segmentos: Segmento[] };
  /** Os cortes de cena do vídeo baixado (ffmpeg); o teste injeta. */
  cenas?: (arquivo: string) => number[];
  fetcher?: typeof fetch;
};

function pasta(): string {
  return mkdtempSync(path.join(os.tmpdir(), "reel-trabalho-"));
}

async function subirArquivo(deps: DepsDoTrabalho, arquivo: string, caminho: string, mime: string): Promise<string> {
  const url = await deps.subir(readFileSync(arquivo), caminho, mime);
  if (!url) throw new Error(`o Storage recusou ${caminho}`);
  return url;
}

/*
 * O vídeo de canal (09/11/2026) é uma entrevista ou um trecho de programa, de
 * alguns minutos, e o que interessa é a fala, que pode estar no meio. Então
 * ele é guardado com mais tempo que os 60 s do vídeo de perfil, e um pouco
 * mais comprimido, para caber no bucket.
 */
export const SEGUNDOS_DO_VIDEO_DE_CANAL = 240;

/** Teto do MP4 final: o bucket de vídeo recusa acima de 10 MB, e a margem evita descobrir isso no upload. */
export const TETO_DO_REEL_EM_BYTES = Math.floor(9.5 * 1024 * 1024);

export async function prepararCandidato(c: CandidatoDeReel, deps: DepsDoTrabalho): Promise<void> {
  const projeto = await deps.projeto(c.projectId);
  if (!projeto) throw new Error(`o projeto ${c.projectId} não existe`);
  const dir = pasta();
  try {
    // O vídeo do site da Reuters e da Bloomberg (09/12/2026) é transmissão de canal, com crédito e idioma.
    const doSite = ehVideoDoSite(c.metricas);
    const canal = c.fonte === "youtube" || doSite ? canalDoCandidato(c.metricas) : null;
    /*
     * A fala vem antes do vídeo: é barata (não baixa o vídeo), e o vídeo em
     * inglês sem legenda não tem como virar Reel. Em português a legenda é
     * ajuda para escolher o trecho; sem ela, o Reel sai como sempre.
     */
    let transcricao: Segmento[] | null = null;
    // O vídeo do YouTube que o coletor baixou (11/12/2026): a VPS não chama o yt-dlp nem para a legenda.
    let semLegendaDoCanal: unknown = null;
    const doColetor = baixadoPeloColetor(c.metricas);
    const vtt = doSite && typeof c.metricas.legenda_vtt === "string" ? c.metricas.legenda_vtt : null;
    const vttTexto = (doSite || doColetor) && typeof c.metricas.legenda_vtt_texto === "string" ? c.metricas.legenda_vtt_texto : null;
    if (vttTexto) {
      // A C-SPAN (09/12/2026): a legenda vem em texto na própria linha, sem endereço.
      transcricao = segmentosDoVtt(vttTexto);
      if (!transcricao.length) transcricao = null;
    } else if (vtt) {
      try {
        const r = await (deps.fetcher ?? fetch)(vtt, { signal: AbortSignal.timeout(30_000) });
        if (r.ok) transcricao = segmentosDoVtt(await r.text());
      } catch (e) {
        console.error("[REELS] legenda do site:", e instanceof Error ? e.message : e);
      }
      if (!transcricao?.length) transcricao = null;
    } else if (canal && c.permalink && !doSite && !doColetor) {
      try {
        transcricao = (deps.transcrever ?? transcreverDoYoutube)(c.permalink, canal.idioma, dir);
      } catch (e) {
        /*
         * Sem legenda do YouTube o vídeo em inglês não morre mais aqui (14/12/2026):
         * o Reel de Trump no G20 caiu por isso com o whisper instalado no worker.
         * A fala sai do arquivo, abaixo; sem fala nenhuma, o erro volta lá.
         */
        if (canal.idioma === "en") semLegendaDoCanal = e;
      }
    }
    // O link que o dono mandou (10/11/2026) também é fala longa: guarda os mesmos 240 s do canal.
    const longo = Boolean(canal) || c.fonte === "link";
    const video = await (deps.baixar ?? baixarVideo)(c, dir, {
      fetcher: deps.fetcher,
      ...(longo ? { segundos: SEGUNDOS_DO_VIDEO_DE_CANAL, crf: 21 } : {}),
    });
    /*
     * Sem legenda do YouTube, a fala sai do próprio arquivo (10/11/2026): o
     * vídeo do X da ABC saiu com um minuto de inglês sem legenda. Só inglês e
     * português viram legenda. No link que o dono mandou, falha na
     * transcrição para o Reel com o motivo, em vez de sair sem legenda; no
     * vídeo achado pela descoberta, segue como antes.
     */
    let idioma: "en" | "pt" | null = canal?.idioma ?? null;
    if (!transcricao) {
      try {
        const fala = (deps.transcreverArquivo ?? transcreverDoArquivo)(video.arquivo, dir);
        if (fala.segmentos.length && (fala.idioma === "en" || fala.idioma === "pt")) {
          transcricao = fala.segmentos;
          idioma = fala.idioma;
        } else if (fala.segmentos.length && c.fonte === "link") {
          throw new Error(`a fala do vídeo está em "${fala.idioma ?? "?"}": só inglês e português viram legenda`);
        }
      } catch (e) {
        if (c.fonte === "link") throw e;
        console.error("[REELS] transcrição do arquivo:", e instanceof Error ? e.message : e);
      }
    }
    if (semLegendaDoCanal && !transcricao?.length) throw semLegendaDoCanal;
    const comFala = Boolean(transcricao?.length);
    /*
     * O vídeo deitado de canal (a transmissão de TV) tem o corte próprio: sempre
     * dentro da faixa limpa, centrado em quem fala. O vertical do canal (Short)
     * não tem faixa de TV e segue a máscara de sempre.
     */
    const transmissao = Boolean(canal) && video.largura > video.altura;
    const medir = (aspecto: number) => (transmissao ? medirCorteDoCanal(video.arquivo, aspecto) : medirCorte(video.arquivo, aspecto).corte);
    // Em pé, o molde B não tem corte (10/11/2026): a folha mostra o quadro inteiro, que é o que vai ao ar.
    const emPe = videoEmPe(video);
    const corte = {
      a: medir(ASPECTO_DO_MOLDE.a),
      b: emPe ? null : medir(ASPECTO_DO_MOLDE.b),
      ...(canal ? { q: medir(ASPECTO_DO_MOLDE.q) } : {}),
    };
    const molde = canal || comFala || video.largura < video.altura ? "b" : "a";
    const folha = folhaDeQuadros(video.arquivo, path.join(dir, "folha.jpg"), corte[molde], { grade: true });
    const base = `${projeto.slug}/${c.id}`;
    const videoUrl = await subirArquivo(deps, video.arquivo, `${base}/origem.mp4`, "video/mp4");
    const folhaUrl = await subirArquivo(deps, folha, `${base}/folha-origem.jpg`, "image/jpeg");
    const preparo = {
      videoUrl,
      videoPath: `${base}/origem.mp4`,
      folhaUrl,
      original: { largura: video.largura, altura: video.altura, segundos: video.segundos },
      corte,
      tarefaId: null as string | null,
      ...(canal || comFala
        ? {
            idioma: idioma ?? "en",
            transcricao: transcricao ? segmentosAte(transcricao, video.segundos) : null,
            cenas: (deps.cenas ?? cortesDeCena)(video.arquivo),
          }
        : {}),
    };
    const tarefa = await abrirEscritaDoReel(c.projectId, dataDoReel(c, projectToday(projeto)), materialDoCandidato(c, preparo), deps.tarefas, process.env, {
      narracao: narracaoLigada(projeto),
    });
    await deps.candidatos.preparado(c.id, { ...preparo, tarefaId: tarefa.id });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * O dia do Reel: a data do plano que o escolheu (16/12/2026), ou hoje. Com a
 * data de hoje, o Reel do plano de amanhã abria a escrita e a revisão no dia
 * errado, e quem produzia amanhã terminava sem nunca ver a revisão. Data que
 * já passou não serve.
 */
export function dataDoReel(c: Pick<CandidatoDeReel, "metricas">, hoje: string): string {
  const d = c.metricas?.data_do_plano;
  return typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && d > hoje ? d : hoje;
}

export async function renderizarCandidato(c: CandidatoDeReel, deps: DepsDoTrabalho): Promise<{ postId: string; folhaUrl: string }> {
  const projeto = await deps.projeto(c.projectId);
  if (!projeto) throw new Error(`o projeto ${c.projectId} não existe`);
  if (!c.preparo || !c.texto) throw new Error("candidato sem preparo ou sem texto");
  const t = c.texto;
  const dir = pasta();
  try {
    const origem = path.join(dir, "origem.mp4");
    const resposta = await (deps.fetcher ?? fetch)(c.preparo.videoUrl, { signal: AbortSignal.timeout(120_000) });
    if (!resposta.ok) throw new Error(`o vídeo preparado não baixou (${resposta.status})`);
    writeFileSync(origem, Buffer.from(await resposta.arrayBuffer()));

    const saida = path.join(dir, "reel.mp4");
    /*
     * Vídeo em pé no molde B entra inteiro (10/11/2026): nenhum corte, nem o
     * proposto nem o que o Claude escolheu, porque qualquer corte só tira
     * cabeça ou pé. A marca de terceiro é apagada no quadro.
     */
    const emPe = t.molde === "b" && t.enquadramento !== "quadrado" ? (deps.medirEmPe ?? medirVideoEmPe)(origem) : { emPe: false, apagar: [] };
    // Desde 12/12/2026, com o rosto marcado, o corte do vídeo em pé é o zoom em volta dele (`corteNoRosto`, na entrega).
    const corte = emPe.emPe && !t.rosto ? null : t.corte;
    // As palavras pesadas saem disfarçadas no vídeo, como na legenda (29/10/2026).
    const linhas = t.linhas.map((l, i) => (i === t.destaque ? `*${disfarcarPalavrasPesadas(l)}*` : disfarcarPalavrasPesadas(l))).join("|");

    /*
     * A voz do eua.journal (09/12/2026). Falha na voz não segura o Reel: ele
     * sai sem narração, e o motivo fica gravado no post.
     */
    const env = deps.env ?? process.env;
    let voz: Narracao | null = null;
    let vozFalhou: string | null = null;
    if (t.narracao && vozConfigurada(env) && narracaoLigada(projeto)) {
      try {
        voz = await (deps.narrar ?? narrar)(t.narracao.texto, { env, pronuncias: t.narracao.pronuncia });
      } catch (erro) {
        vozFalhou = erro instanceof Error ? erro.message : String(erro);
      }
    }
    // As pausas longas da fala saem antes do encaixe da voz (09/12/2026). No narrado a fala original não entra.
    const enxuto =
      t.narracao?.modo === "narrado" || !t.trechos?.length
        ? { trechos: t.trechos, legendas: t.legendas, cortes: 0 }
        : semPausasLongas(t.trechos, t.legendas, (deps.fala ?? falaPeloAudio)(origem, t.trechos));
    const encaixe =
      voz && t.narracao
        ? encaixarVoz(t.narracao.modo, voz.segundos, enxuto.trechos, enxuto.legendas, c.preparo.cenas ?? [], c.preparo.original?.segundos ?? Infinity)
        : null;
    const trechos = encaixe?.trechos ?? enxuto.trechos;
    const legendasDoReel =
      voz && t.narracao?.modo === "narrado" ? legendasDaNarracao(voz.palavras, ATRASO_DA_VOZ) : (encaixe?.legendas ?? enxuto.legendas);

    await deps.montar({
      video: origem,
      formato: t.molde,
      linhas: [linhas],
      rotulo: disfarcarPalavrasPesadas(t.rotulo),
      categoria: t.categoria,
      corte,
      saida,
      trechos,
      legendas: legendasDoReel?.map((l) => ({ ...l, texto: disfarcarPalavrasPesadas(l.texto) })),
      enquadramento: t.enquadramento,
      ...(emPe.apagar.length ? { apagar: emPe.apagar } : {}),
      ...(t.borrar?.length ? { borrar: t.borrar } : {}),
      tetoDeBytes: TETO_DO_REEL_EM_BYTES,
      ...(encaixe?.segundosDaManchete ? { segundosDaManchete: encaixe.segundosDaManchete } : {}),
    });
    if (voz && t.narracao) {
      const arquivoDaVoz = path.join(dir, "voz.mp3");
      writeFileSync(arquivoDaVoz, voz.audio);
      const comVoz = path.join(dir, "reel-voz.mp4");
      try {
        (deps.misturar ?? misturarVoz)({
          reel: saida,
          voz: arquivoDaVoz,
          saida: comVoz,
          modo: t.narracao.modo,
          segundosDaVoz: voz.segundos,
          atraso: ATRASO_DA_VOZ,
          temOriginal: temFaixaDeAudio(saida),
        });
        writeFileSync(saida, readFileSync(comVoz));
      } catch (erro) {
        vozFalhou = `a mistura da voz falhou: ${erro instanceof Error ? erro.message : String(erro)}`;
        voz = null;
      }
    }

    const bytes = readFileSync(saida);
    const sha256 = sha256De(bytes);
    const medidas = medidasDoVideo(saida);
    // O hash no nome: a versão refeita depois de uma reprovação é outro arquivo, nunca o mesmo sobrescrito.
    const caminho = `${projeto.slug}/${c.id}/reel-${sha256.slice(0, 12)}.mp4`;
    const url = await subirArquivo(deps, saida, caminho, "video/mp4");
    const folha = folhaDeQuadros(saida, path.join(dir, "folha.jpg"), null);
    const folhaUrl = await subirArquivo(deps, folha, `${projeto.slug}/${c.id}/folha-${sha256.slice(0, 12)}.jpg`, "image/jpeg");

    const video: ArtefatoCongelado = {
      url,
      path: caminho,
      filename: path.basename(caminho),
      mime: "video/mp4",
      sha256,
      bytes: statSync(saida).size,
      largura: medidas.largura,
      altura: medidas.altura,
      otimizado: false,
    };
    const r = await deps.gravar(projeto, {
      data: dataDoReel(c, projectToday(projeto)),
      candidato: {
        id: c.id,
        fonte: c.fonte,
        origemId: c.origemId,
        autor: c.autor,
        permalink: c.permalink,
        credito: canalDoCandidato(c.metricas)?.credito ?? null,
      },
      manchete: t.manchete,
      legenda: t.legenda,
      ...(hashtagsLigadasNoProjeto(projeto.settings) ? { hashtags: hashtagsDoReel(t) } : {}),
      molde: t.molde,
      desenho: {
        rotulo: t.rotulo,
        categoria: t.categoria,
        linhas: t.linhas,
        destaque: t.destaque,
        corte,
        ...(emPe.emPe ? { em_pe: true, apagado: emPe.apagar } : {}),
        ...(t.rosto ? { rosto: t.rosto } : {}),
        ...(t.borrar?.length ? { borrado: t.borrar } : {}),
        ...(enxuto.cortes ? { pausas_cortadas: enxuto.cortes } : {}),
        ...(voz && t.narracao
          ? {
              narracao: {
                modo: t.narracao.modo,
                texto: t.narracao.texto,
                segundos: Math.round(voz.segundos * 10) / 10,
                encaixe: encaixe?.como ?? "por_cima",
                modelo: voz.modelo,
              },
            }
          : {}),
        ...(vozFalhou ? { narracao_falhou: vozFalhou } : {}),
        tarefa_id: t.tarefaId,
        ...(t.trechos ? { trechos: t.trechos } : {}),
        ...(t.legendas ? { legendas: t.legendas } : {}),
        ...(t.enquadramento ? { enquadramento: t.enquadramento } : {}),
      },
      video,
      folhaUrl,
      postExistente: c.socialPostId,
    });
    if (!r.ok) throw new Error(r.error);
    return { postId: r.postId, folhaUrl };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A voz entra alguns décimos depois do 0, para não colar no primeiro quadro. */
export const ATRASO_DA_VOZ = 0.3;

/** O Reel montado tem faixa de áudio? Sem ela, a mistura usa só a voz. */
function temFaixaDeAudio(arquivo: string): boolean {
  try {
    return (
      execFileSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=index", "-of", "csv=p=0", arquivo])
        .toString()
        .trim().length > 0
    );
  } catch {
    return false;
  }
}

/**
 * Pura: onde a voz entra (09/12/2026).
 *
 * No gancho, o ideal é a voz falar sobre os segundos de vídeo ANTES da fala
 * escolhida, com a pessoa ainda em quadro: o primeiro trecho começa mais cedo,
 * a legenda da fala anda o mesmo tanto, e a pessoa só começa a falar quando a
 * voz acaba. Só dá quando há vídeo antes do trecho e nenhum corte de cena no
 * caminho; sem isso, a voz entra por cima do começo, com o original baixo.
 * No narrado, nada se desloca: a legenda é a da própria narração.
 */
export function encaixarVoz(
  modo: "gancho" | "narrado",
  segundosDaVoz: number,
  trechos: Array<{ inicio: number; fim: number }> | undefined,
  legendas: Array<{ inicio: number; fim: number; texto: string }> | undefined,
  cenas: number[],
  duracaoDaOrigem = Infinity,
): {
  como: "antes_da_fala" | "por_cima" | "narrado";
  trechos?: Array<{ inicio: number; fim: number }>;
  legendas?: Array<{ inicio: number; fim: number; texto: string }>;
  segundosDaManchete?: number;
} {
  if (modo === "narrado") return { como: "narrado", ...(trechos?.length ? { trechos: trechosParaANarracao(segundosDaVoz, trechos, duracaoDaOrigem) } : {}) };
  // A folga depois da voz era 0,4 s, e com o silêncio do começo da fala virava pausa de mais de 1 s (09/12/2026).
  const d = Math.round((segundosDaVoz + ATRASO_DA_VOZ + 0.15) * 10) / 10;
  const primeiro = trechos?.[0];
  if (primeiro) {
    const novoInicio = Math.round((primeiro.inicio - d) * 100) / 100;
    const corteNoCaminho = cenas.some((c) => c > novoInicio && c < primeiro.inicio);
    if (novoInicio >= 0 && !corteNoCaminho) {
      return {
        como: "antes_da_fala",
        trechos: [{ inicio: novoInicio, fim: primeiro.fim }, ...trechos!.slice(1)],
        legendas: legendas?.map((l) => ({ ...l, inicio: Math.round((l.inicio + d) * 100) / 100, fim: Math.round((l.fim + d) * 100) / 100 })),
        segundosDaManchete: Math.max(4, Math.ceil(d + 1.5)),
      };
    }
  }
  return { como: "por_cima", segundosDaManchete: Math.max(4, Math.ceil(d + 1)) };
}

/*
 * A narração inteira cabe no vídeo (10/12/2026): o Reel da Câmara tinha 15,4 s
 * de vídeo e 15,9 s de voz, e a última frase ("Agora, o texto vai ao Senado")
 * foi cortada. O vídeo do narrado estica até a voz acabar: primeiro o fim do
 * último trecho, depois o começo do primeiro, dentro do vídeo de origem. Sem
 * vídeo bastante, o Reel não sai, em vez de sair com o assunto pela metade.
 */
export const FOLGA_DEPOIS_DA_NARRACAO = 0.8;

export class NarracaoMaiorQueOVideo extends Error {}

export function trechosParaANarracao(
  segundosDaVoz: number,
  trechos: Array<{ inicio: number; fim: number }>,
  duracaoDaOrigem: number,
): Array<{ inicio: number; fim: number }> {
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const precisa = segundosDaVoz + ATRASO_DA_VOZ + FOLGA_DEPOIS_DA_NARRACAO;
  const saida = trechos.map((t) => ({ ...t }));
  let total = saida.reduce((s, t) => s + (t.fim - t.inicio), 0);
  if (total >= precisa) return saida;
  const ultimo = saida[saida.length - 1];
  const maisNoFim = Math.min(precisa - total, Math.max(0, duracaoDaOrigem - ultimo.fim));
  ultimo.fim = r2(ultimo.fim + maisNoFim);
  total += maisNoFim;
  if (total < precisa) {
    const primeiro = saida[0];
    const maisNoComeco = Math.min(precisa - total, primeiro.inicio);
    primeiro.inicio = r2(primeiro.inicio - maisNoComeco);
    total += maisNoComeco;
  }
  if (total + 0.05 < precisa) {
    throw new NarracaoMaiorQueOVideo(
      `a narração dura ${segundosDaVoz.toFixed(1)} s e o vídeo inteiro só tem ${duracaoDaOrigem.toFixed(1)} s: encurte a narração`,
    );
  }
  return saida;
}

/** Um giro: devolve o que ficou preso, prepara um e renderiza um. */
export async function giroDosReels(deps: DepsDoTrabalho): Promise<{ preparados: number; renderizados: number; falhas: string[] }> {
  const saida = { preparados: 0, renderizados: 0, falhas: [] as string[] };
  await deps.candidatos.recuperarPresos(20).catch(() => 0);

  for (const c of await deps.candidatos.filaDePreparo(1)) {
    if (!(await deps.candidatos.reivindicar(c.id))) continue;
    try {
      await prepararCandidato(c, deps);
      saida.preparados += 1;
    } catch (e) {
      const motivo = `preparo: ${e instanceof Error ? e.message : String(e)}`;
      saida.falhas.push(motivo);
      await deps.candidatos.encerrar(c.id, "falhou", motivo);
    }
  }

  for (const c of await deps.candidatos.filaDeRender(1)) {
    if (!(await deps.candidatos.reivindicar(c.id))) continue;
    try {
      const { postId, folhaUrl } = await renderizarCandidato(c, deps);
      /*
       * O revisor olha o Reel montado (12/12/2026). A tarefa abre ANTES de o
       * Reel virar "pronta": o diretor espera enquanto há Reel com o worker, e
       * na ordem inversa o dia podia responder "pronto" no intervalo, deixando
       * a revisão sem ninguém para fazer. Em ensaio nada é segurado, e a falha
       * não derruba o giro.
       */
      const projeto = await deps.projeto(c.projectId).catch(() => null);
      if (projeto && c.texto) {
        await abrirRevisaoDoReel(
          projeto,
          dataDoReel(c, projectToday(projeto)),
          {
            candidatoId: c.id,
            postId,
            manchete: c.texto.manchete,
            folhaFinalUrl: folhaUrl,
            rosto: c.texto.rosto ?? null,
            borrar: c.texto.borrar ?? [],
            narrado: c.texto.narracao?.modo === "narrado",
          },
          deps.tarefas,
          async (motivo) => deps.registrarEvento?.(c.projectId, "revisor_de_video_falhou", { candidatoId: c.id, postId, motivo }),
        );
      }
      await deps.candidatos.pronta(c.id, postId, { ...c.preparo!, folhaFinalUrl: folhaUrl });
      saida.renderizados += 1;
    } catch (e) {
      const motivo = `render: ${e instanceof Error ? e.message : String(e)}`;
      saida.falhas.push(motivo);
      await deps.candidatos.encerrar(c.id, "falhou", motivo);
    }
  }
  return saida;
}

/*
 * As hashtags do Reel de vídeo (09/12/2026). O dono perguntou por elas: o
 * carrossel saía com 3 a 5 e o Reel de vídeo com nenhuma, porque a legenda
 * dele não passava pela regra. É a mesma regra do carrossel, sobre o que o
 * Reel diz: a manchete, a legenda e a etiqueta.
 */
export function hashtagsDoReel(t: { manchete: string; legenda: string; categoria: string }): string[] {
  return hashtagsDaPauta({ titulo: t.manchete, resumo: t.legenda, categoria: t.categoria.toLowerCase(), keyword: "" });
}
