import type { CanalDoYoutube } from "./canais";
import { videoDoCanal } from "./canais";
import type { VideoOrdenado } from "./ordem";

/**
 * O vídeo DA PAUTA (04/12/2026, pedido do dono).
 *
 * A descoberta de Reels lia o que estava rendendo nos canais e nos perfis do
 * Instagram, sem saber das pautas do dia. O que sobrava para o plano eram os
 * Reels prontos de perfis de jornal (UOL, Band, Record): já editados, com o
 * logotipo deles e a legenda gravada, e a nossa por cima. O dono quer o vídeo
 * cru da notícia, de quem filmou (Reuters, AP, AFP, a Casa Branca, o C-SPAN),
 * casado com a pauta que o plano vai escolher.
 *
 * Uma busca do YouTube por pauta (`search.list`, 100 unidades da cota de
 * 10.000), só das últimas 48 horas, e só fica o vídeo de um canal da lista: a
 * busca aberta traz qualquer canal, inclusive o que corta e narra por cima. O
 * vídeo vai para os candidatos com nota alta e o `storyId` da pauta, e o
 * plano o mostra ao lado dela. Quem baixa, transcreve e legenda é o caminho de
 * sempre dos canais.
 */

const API = "https://www.googleapis.com/youtube/v3";

/** Nota do vídeo da pauta: acima do que vem pelas visualizações, para ele vir antes. */
export const NOTA_DO_VIDEO_DA_PAUTA = 95;

export type PautaParaVideo = { storyId: string; titulo: string; protagonista: string };

export type LeituraDaPauta = { storyId: string; consulta: string; ok: boolean; mensagem: string | null; achados: number };

const PALAVRAS_VAZIAS = new Set([
  "the", "a", "an", "and", "or", "of", "to", "in", "on", "for", "at", "by", "with", "from", "as", "is", "are", "was",
  "says", "said", "after", "over", "about", "its", "his", "her", "their", "this", "that", "new", "how", "why", "what",
  "o", "a", "os", "as", "de", "do", "da", "dos", "das", "em", "no", "na", "nos", "nas", "e", "com", "por", "para",
  "que", "se", "um", "uma", "eua", "diz",
]);

function semAcento(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/**
 * Pura: a busca da pauta. O protagonista inteiro e as palavras de peso do
 * título, até 6 no total: a busca do YouTube com frase longa casa por acaso.
 */
export function consultaDaPauta(p: PautaParaVideo): string {
  const nome = p.protagonista.trim();
  const doNome = new Set(semAcento(nome).toLowerCase().split(/\s+/));
  const palavras = semAcento(p.titulo)
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !PALAVRAS_VAZIAS.has(w.toLowerCase()) && !doNome.has(w.toLowerCase()));
  const resto = [...new Set(palavras)].slice(0, nome ? 4 : 6);
  return [nome, ...resto].filter(Boolean).join(" ").trim();
}

/** Pura: a busca curta, a segunda tentativa: o protagonista sozinho, ou as três primeiras palavras de peso. */
export function consultaCurta(p: PautaParaVideo): string {
  if (p.protagonista.trim()) return p.protagonista.trim();
  return consultaDaPauta({ ...p, protagonista: "" }).split(" ").slice(0, 3).join(" ");
}

function normalizar(t: string): string {
  return semAcento(t).toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Pura: o canal da lista que publicou o vídeo, pelo id ou pelo nome. */
export function canalDaLista(canais: CanalDoYoutube[], canalId: string, canalNome: string): CanalDoYoutube | null {
  const nome = normalizar(canalNome);
  return (
    canais.find((c) => c.id && c.id === canalId) ??
    canais.find((c) => normalizar(c.nome) === nome || normalizar(c.credito) === nome || (c.handle && normalizar(c.handle) === nome)) ??
    null
  );
}

type ItemDaBusca = { id?: { videoId?: string }; snippet?: { channelId?: string; channelTitle?: string } };

async function pedir<T>(fetcher: typeof fetch, url: string, chave: string): Promise<{ ok: true; json: T } | { ok: false; mensagem: string }> {
  try {
    const r = await fetcher(url, { signal: AbortSignal.timeout(10_000) });
    const texto = await r.text();
    if (!r.ok) return { ok: false, mensagem: `HTTP ${r.status}: ${texto.slice(0, 200).split(chave).join("[redigido]")}` };
    return { ok: true, json: JSON.parse(texto) as T };
  } catch (e) {
    return { ok: false, mensagem: ((e as Error).message ?? String(e)).split(chave).join("[redigido]") };
  }
}

export async function videosDasPautas(
  pautas: PautaParaVideo[],
  canais: CanalDoYoutube[],
  chave: string,
  opcoes: { fetcher?: typeof fetch; agoraMs?: number; janelaHoras?: number; porPauta?: number; duracaoMaxima?: number } = {},
): Promise<{ videos: VideoOrdenado[]; leituras: LeituraDaPauta[]; unidades: number }> {
  if (!chave || canais.length === 0 || pautas.length === 0) return { videos: [], leituras: [], unidades: 0 };
  const fetcher = opcoes.fetcher ?? fetch;
  const agoraMs = opcoes.agoraMs ?? Date.now();
  const janela = opcoes.janelaHoras ?? 48;
  const porPauta = opcoes.porPauta ?? 2;
  const leituras: LeituraDaPauta[] = [];
  const videos: VideoOrdenado[] = [];
  const vistos = new Set<string>();
  let unidades = 0;

  for (const pauta of pautas) {
    /*
     * Duas tentativas (medido em 04/12/2026): a busca com as palavras do título
     * ("Jensen Huang Lawmakers scrutinize Nvidia China") não trouxe nenhum
     * canal da lista entre os primeiros, e a pauta tinha vídeo do depoimento.
     * Sem canal da lista na primeira, vai a mais curta: o protagonista sozinho,
     * ou as primeiras palavras de peso quando não há protagonista.
     */
    const consultas = [...new Set([consultaDaPauta(pauta), consultaCurta(pauta)].filter(Boolean))];
    const leitura: LeituraDaPauta = { storyId: pauta.storyId, consulta: consultas[0] ?? "", ok: true, mensagem: null, achados: 0 };
    leituras.push(leitura);
    const daLista = new Map<string, CanalDoYoutube>();
    for (const consulta of consultas) {
      leitura.consulta = consulta;
      const q = new URLSearchParams({
        part: "snippet",
        type: "video",
        q: consulta,
        order: "relevance",
        maxResults: "50",
        publishedAfter: new Date(agoraMs - janela * 3_600_000).toISOString(),
        key: chave,
      });
      const busca = await pedir<{ items?: ItemDaBusca[] }>(fetcher, `${API}/search?${q}`, chave);
      unidades += 100;
      if (!busca.ok) {
        Object.assign(leitura, { ok: false, mensagem: busca.mensagem });
        break;
      }
      for (const item of busca.json.items ?? []) {
        const id = item.id?.videoId;
        if (!id || vistos.has(id)) continue;
        const canal = canalDaLista(canais, item.snippet?.channelId ?? "", item.snippet?.channelTitle ?? "");
        if (canal) daLista.set(id, { ...canal, id: canal.id ?? item.snippet?.channelId ?? null });
      }
      if (daLista.size > 0) break;
    }
    if (daLista.size === 0) continue;
    const d = new URLSearchParams({ part: "snippet,statistics,contentDetails", id: [...daLista.keys()].join(","), key: chave });
    const detalhes = await pedir<{ items?: Parameters<typeof videoDoCanal>[0][] }>(fetcher, `${API}/videos?${d}`, chave);
    unidades += 1;
    if (!detalhes.ok) {
      Object.assign(leitura, { ok: false, mensagem: `detalhes: ${detalhes.mensagem}` });
      continue;
    }
    for (const v of detalhes.json.items ?? []) {
      if (leitura.achados >= porPauta) break;
      const canal = daLista.get(v.id);
      if (!canal) continue;
      const video = videoDoCanal(v, canal, agoraMs, { duracaoMaxima: opcoes.duracaoMaxima });
      if (!video) continue;
      vistos.add(v.id);
      leitura.achados += 1;
      videos.push({
        ...video,
        metricas: { ...video.metricas, pauta: pauta.storyId },
        nota: NOTA_DO_VIDEO_DA_PAUTA,
        calorDoAssunto: 0,
        historia: pauta.titulo.slice(0, 160),
      });
    }
  }
  return { videos, leituras, unidades };
}
