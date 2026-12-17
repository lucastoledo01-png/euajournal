import type { CandidataParaGravar, CandidatosStore } from "../editorial/candidatos-store";
import { extrairTextoDeHtml } from "../editorial/enriquecimento";
import { gerarStoryId } from "../editorial/history";
import { lerSitemapDeNoticias } from "./collector";

/**
 * O texto da Reuters sem o site da Reuters (17/12/2026).
 *
 * O robots.txt da reuters.com proíbe coleta automática sem autorização por
 * escrito, e o site recusa o servidor. A KFGO, rádio de Fargo, assina o fio da
 * Reuters e publica as matérias inteiras, assinadas "Thomson Reuters", numa
 * lista que o robots.txt dela libera. A pauta entra como as dos outros feeds:
 * os fatos são reescritos, e o endereço é o da KFGO, nunca o da Reuters.
 *
 * SÓ texto. Os termos da KFGO proíbem republicar o material, e as fotos têm 800
 * px. `settings.coleta.reuters_assinante = false` desliga.
 */
export const DOMINIO_DO_ASSINANTE = "kfgo.com";
const LISTA = "https://kfgo.com/feed/google-news/";
const AGENTE = "eua.journal/1.0 (+https://euajournal.com)";
const TETO_POR_RODADA = 40;
const JANELA_HORAS = 12;
/** O robots.txt da KFGO pede um segundo entre uma página e outra. */
const PAUSA_MS = 1_100;

/** Pura: a matéria da Reuters dentro da página, ou null quando é da redação da rádio. */
export function materiaDaReuters(html: string, item: { url: string; title: string; publishedAt: string }): CandidataParaGravar | null {
  const autor = (html.match(/<meta[^>]*\bname=["']author["'][^>]*>/i)?.[0] ?? "").match(/content=["']([^"']*)/i)?.[1] ?? "";
  if (!/reuters/i.test(autor)) return null;
  // O fio traz caracteres invisíveis no meio das palavras.
  const texto = extrairTextoDeHtml(html)
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    // A barra de notícias da rádio, no fim da página, não é a matéria.
    .split("\n\n")
    .filter((p) => !/\b\d+[mh] ago\b/.test(p))
    .join("\n\n")
    .trim();
  const inicio = texto.search(/\(Reuters\)\s*[-–—]/);
  if (inicio < 0 || texto.length < 400) return null;
  const corpo = texto.slice(inicio).replace(/^\(Reuters\)\s*[-–—]\s*/, "");
  return {
    storyId: gerarStoryId({ url: item.url, titulo: item.title }),
    url: item.url,
    sourceDomain: DOMINIO_DO_ASSINANTE,
    title: item.title,
    summary: corpo.slice(0, 600),
    publishedAt: item.publishedAt,
    status: "collected",
    metadata: { origem: "reuters_assinante", fonte: "Reuters, via KFGO", texto_da_fonte: texto.slice(0, 20_000) },
  };
}

export type DesfechoDaReuters = { listadas: number; novas: number; gravadas: number; daRadio: number; falhas: string[]; exemplos: string[] };

export async function coletarReutersDoAssinante(
  projectId: string,
  store: Pick<CandidatosStore, "buscarPorUrls" | "gravarNovas">,
  opcoes: { fetcher?: typeof fetch; agoraMs?: number; pausaMs?: number } = {},
): Promise<DesfechoDaReuters> {
  const fetcher = opcoes.fetcher ?? fetch;
  const agoraMs = opcoes.agoraMs ?? Date.now();
  const pedir = async (url: string) => {
    const r = await fetcher(url, { headers: { "User-Agent": AGENTE }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  };
  const itens = lerSitemapDeNoticias(await pedir(LISTA)).filter((i) => agoraMs - Date.parse(i.publishedAt) <= JANELA_HORAS * 3_600_000 && !/^(soccer|tennis|golf|cricket|rugby|boxing|skiing|motor|cycling|athletics|basketball|baseball)\b.*-/i.test(i.title));
  const conhecidas = await store.buscarPorUrls(projectId, itens.map((i) => i.url));
  const novas = itens.filter((i) => !conhecidas.has(i.url)).slice(0, TETO_POR_RODADA);
  const linhas: CandidataParaGravar[] = [];
  const falhas: string[] = [];
  let daRadio = 0;
  for (const item of novas) {
    try {
      const linha = materiaDaReuters(await pedir(item.url), item);
      if (linha) linhas.push(linha);
      else daRadio += 1;
    } catch (e) {
      falhas.push(`${item.url}: ${(e as Error).message}`);
      // Recusa encerra a leitura: não se insiste com quem disse não.
      if (/HTTP (401|403|429)/.test((e as Error).message)) break;
    }
    await new Promise((r) => setTimeout(r, opcoes.pausaMs ?? PAUSA_MS));
  }
  const g = linhas.length ? await store.gravarNovas(projectId, linhas) : { gravadas: 0, erros: [] as string[] };
  return { listadas: itens.length, novas: novas.length, gravadas: g.gravadas, daRadio, falhas: [...falhas, ...g.erros].slice(0, 5), exemplos: linhas.slice(0, 5).map((l) => l.title) };
}
