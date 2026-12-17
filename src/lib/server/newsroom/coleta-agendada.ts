import type { SupabaseClient } from "@supabase/supabase-js";
import { nomeDoTitulo } from "../acervo-externo/consultas";
import { enfileirarNoWorker, workerConfigurado } from "../acervo-externo/worker";
import { criarCandidatosStore } from "../editorial/candidatos-store";
import type { Project } from "../projects";
import { rodarNaVaga } from "../rodada-agendada";
import { modoDoRadar, rodarRadar } from "./radar";
import { coletarReutersDoAssinante } from "./reuters-assinante";

/**
 * A coleta de pautas no relógio da VPS (17/12/2026), sem computador ligado.
 *
 * As fontes só eram lidas quando alguém pedia o dia no Claude, e o texto da
 * Reuters só vinha do coletor do Mac. De 3 em 3 horas, o servidor lê todas as
 * fontes, o texto da Reuters pelo assinante e põe na fila de fotos os nomes que
 * mais veículos citaram. Nada aqui escolhe pauta nem publica.
 */
export const EVENTO_DA_COLETA = "coleta_agendada";
const HORAS_DOS_TERMOS = 6;
const TERMOS_POR_RODADA = 6;

type Titulo = { story_id: string; title: string; source_domain: string | null };

/** Palavra que abre título em maiúscula ou nomeia meio mundo: a foto dela não ilustra nada. */
const NAO_SERVE = /^(top|house|senate|banco|governo|justiça|presidente|president|republicans?|democrats?|wall|stocks?|dollar|dólar|brasil|brazil|china|eua|us|uk|eu|reuters|explainer|live|video|watch)$/i;

/**
 * Pura: os nomes próprios citados por mais veículos. Vale o nome que aparece ao
 * menos uma vez fora do começo do título: "Senators press..." não é um nome.
 */
export function termosDoMomento(titulos: Titulo[], maximo = TERMOS_POR_RODADA): Array<{ termo: string; storyId: string; veiculos: number }> {
  const nomes = new Map<string, { termo: string; storyId: string }>();
  for (const t of titulos) {
    const termo = nomeDoTitulo(t.title);
    if (termo.length < 3 || NAO_SERVE.test(termo) || nomes.has(termo.toLowerCase())) continue;
    nomes.set(termo.toLowerCase(), { termo, storyId: t.story_id });
  }
  return [...nomes.values()]
    .map(({ termo, storyId }) => {
      const literal = termo.replace(/[^\p{L}\p{N} ]/gu, ".");
      const palavra = new RegExp(`(^|[^\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}])`, "u");
      const citam = titulos.filter((t) => palavra.test(t.title));
      return { termo, storyId, veiculos: new Set(citam.map((t) => t.source_domain)).size, noMeio: citam.some((t) => !t.title.startsWith(termo)) };
    })
    .filter((g) => g.noMeio && g.veiculos >= 2)
    .sort((a, b) => b.veiculos - a.veiculos || a.termo.localeCompare(b.termo))
    .slice(0, maximo)
    .map(({ termo, storyId, veiculos }) => ({ termo, storyId, veiculos }));
}

export async function coletarPautas(projeto: Project, client: SupabaseClient, agoraMs = Date.now()) {
  const erros: string[] = [];
  const semErro = <T>(onde: string, p: Promise<T>) => p.catch((e: unknown) => (erros.push(`${onde}: ${(e as Error).message}`), null));

  const ligada = (projeto.settings as { coleta?: { reuters_assinante?: boolean } } | null)?.coleta?.reuters_assinante !== false;
  const reuters = ligada ? await semErro("Reuters pelo assinante", coletarReutersDoAssinante(projeto.id, criarCandidatosStore(client), { agoraMs })) : null;
  const radar = await rodarRadar(projeto);
  if (!radar.ok) erros.push(...radar.erros.map((e) => `radar: ${e}`));

  let termos: ReturnType<typeof termosDoMomento> = [];
  let naFila = 0;
  if (workerConfigurado()) {
    const { data, error } = await client
      .from("news_candidates")
      .select("story_id, title, source_domain")
      .eq("project_id", projeto.id)
      .gte("created_at", new Date(agoraMs - HORAS_DOS_TERMOS * 3_600_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(1000);
    if (error) erros.push(`termos: ${error.message}`);
    termos = termosDoMomento((data ?? []) as Titulo[]);
    const fila = await enfileirarNoWorker(termos);
    if (fila.ok) naFila = fila.novos;
    else erros.push(`fila de fotos: ${fila.motivo}`);
  }
  if (!radar.ok && !reuters?.gravadas) throw new Error(erros.join("; ") || "nenhuma fonte respondeu");
  return { radar: { lidas: radar.lidas, gravadas: radar.gravadas, maisNova: radar.maisNova }, reuters, termos, termosNaFila: naFila, erros };
}

export async function coletaAgendada(projeto: Project, client: SupabaseClient, agoraMs = Date.now()) {
  if (modoDoRadar(projeto) !== "enforce") return "desligada" as const;
  return rodarNaVaga(client, EVENTO_DA_COLETA, projeto.id, () => coletarPautas(projeto, client, agoraMs), agoraMs);
}
