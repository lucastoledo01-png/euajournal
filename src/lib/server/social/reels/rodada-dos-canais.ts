import type { SupabaseClient } from "@supabase/supabase-js";
import type { Project } from "@/lib/server/projects";
import { modoDosReels, configDosReels, escolherComPrioridade } from "./descoberta";
import { canalDoCandidato, videosDosCanais, type CanalDoYoutube } from "./canais";
import { ordenarVideos, type VideoOrdenado } from "./ordem";
import { depsDeProducao, rankingGravado } from "./producao";

/**
 * A rodada agendada dos canais oficiais (17/12/2026), sem computador ligado.
 *
 * Os sites da Reuters, da CNBC e da C-SPAN recusam o servidor, e só o coletor
 * do Mac os lia. Os canais oficiais das três no YouTube são lidos pela API do
 * YouTube, e o worker baixa o vídeo escolhido. Até aqui essa leitura só
 * acontecia dentro do "faça o dia". Agora roda sozinha a cada 3 horas.
 *
 * Só os canais, e não a busca por termo: canal custa cerca de 1 unidade da
 * cota do YouTube, e a busca, 101.
 *
 * Quem chama é o relógio da publicação, que já roda de minuto em minuto. A
 * linha da rodada em `platform_events` é gravada ANTES da leitura: é ela que
 * impede a segunda chamada de começar a mesma rodada, e é ela que faz a
 * rodada continuar de onde parou depois de um deploy.
 */

export const EVENTO_DA_RODADA_DOS_CANAIS = "reels_rodada_agendada";
export const HORAS_ENTRE_RODADAS = 3;
const MS_DA_RODADA = HORAS_ENTRE_RODADAS * 3_600_000;
const TENTATIVAS = 3;
/** Rodada iniciada e sem desfecho depois disto morreu com o processo (deploy no meio). */
const MS_PARA_REPETIR = 10 * 60_000;
const HORAS_DE_JANELA = 24;
const MAXIMO_POR_RODADA = 100;
/** A AP o coletor da VPS lê no site dela, em maior qualidade: o canal repetiria o mesmo vídeo. */
const LIDOS_NO_SITE = new Set(["AP"]);

export type LinhaDaRodada = { created_at: string; payload: { vaga?: string; estado?: string } | null };

/** A vaga da rodada: 0h, 3h, 6h... em UTC, que são 21h, 0h, 3h... em Brasília. */
export function vagaDaRodada(agoraMs: number): string {
  return new Date(Math.floor(agoraMs / MS_DA_RODADA) * MS_DA_RODADA).toISOString();
}

/** Pura: a rodada desta vaga deve começar agora? */
export function deveRodar(linhas: LinhaDaRodada[], agoraMs: number): boolean {
  const daVaga = linhas.filter((l) => l.payload?.vaga === vagaDaRodada(agoraMs));
  if (daVaga.some((l) => l.payload?.estado === "ok")) return false;
  if (daVaga.length >= TENTATIVAS) return false;
  return daVaga.every((l) => agoraMs - Date.parse(l.created_at) >= MS_PARA_REPETIR);
}

/** "Nvidia cuts Huang's pay to $1 | Reuters" e "Nvidia cuts Huang’s pay to $1" são o mesmo vídeo. */
export function chaveDoTitulo(credito: string, titulo: string): string {
  const limpo = titulo
    .replace(/\s*[|]\s*[^|]*$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return `${credito.toLowerCase()}:${limpo}`;
}

/** Pura: tira o vídeo que o mesmo veículo já tem na lista com o mesmo título (o do site, o de ontem). */
export function semRepetidos(videos: VideoOrdenado[], existentes: Set<string>): { novos: VideoOrdenado[]; repetidos: number } {
  const vistos = new Set(existentes);
  const novos: VideoOrdenado[] = [];
  for (const v of videos) {
    const chave = chaveDoTitulo(canalDoCandidato(v.metricas)?.credito ?? v.autor, v.titulo);
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    novos.push(v);
  }
  return { novos, repetidos: videos.length - novos.length };
}

export function canaisDaRodada(canais: CanalDoYoutube[]): CanalDoYoutube[] {
  return canais.filter((c) => !LIDOS_NO_SITE.has(c.credito));
}

/** Os títulos dos candidatos dos últimos três dias, menos os do próprio YouTube (esses, o id já reconhece). */
export async function titulosGravados(client: SupabaseClient, projectId: string, agoraMs: number): Promise<Set<string>> {
  const chaves = new Set<string>();
  const desde = new Date(agoraMs - 72 * 3_600_000).toISOString();
  for (let de = 0; ; de += 1000) {
    const { data, error } = await client
      .from("reels_candidatos")
      .select("autor, titulo, metricas")
      .eq("project_id", projectId)
      .neq("fonte", "youtube")
      .gte("criada_em", desde)
      .order("id")
      .range(de, de + 999);
    if (error) throw new Error(`candidatos ilegíveis: ${error.message}`);
    const linhas = (data ?? []) as Array<{ autor: string | null; titulo: string | null; metricas: Record<string, unknown> | null }>;
    for (const l of linhas) if (l.titulo) chaves.add(chaveDoTitulo(canalDoCandidato(l.metricas)?.credito ?? l.autor ?? "", l.titulo));
    if (linhas.length < 1000) return chaves;
  }
}

export async function rodarCanais(projeto: Project, client: SupabaseClient, agoraMs = Date.now()) {
  const config = configDosReels(projeto);
  const deps = depsDeProducao(client, projeto.id);
  if (!deps.chaveDoYoutube) throw new Error("YOUTUBE_API_KEY ausente");
  const avisos = [...config.avisosDosCanais];
  const ranking = await rankingGravado(client, projeto.id).catch((e: unknown) => (avisos.push(`termômetro ilegível: ${(e as Error).message}`), []));
  const leitura = await videosDosCanais(canaisDaRodada(config.canaisYoutube), deps.chaveDoYoutube, {
    agoraMs,
    janelaHoras: HORAS_DE_JANELA,
    duracaoMaxima: config.duracaoMaximaDoCanal,
  });
  if (leitura.leituras.length > 0 && leitura.leituras.every((l) => !l.ok)) {
    throw new Error(`nenhum canal respondeu: ${leitura.leituras[0].mensagem}`);
  }
  const { ordenados, foraDoNicho } = ordenarVideos(leitura.videos, ranking);
  const { novos, repetidos } = semRepetidos(ordenados, await titulosGravados(client, projeto.id, agoraMs));
  const escolhidos = escolherComPrioridade(novos, MAXIMO_POR_RODADA);
  const r = escolhidos.length ? await deps.gravar(escolhidos) : { gravados: 0, erro: null };
  if (r.erro) throw new Error(`candidatos não gravados: ${r.erro}`);
  return {
    achados: leitura.videos.length,
    foraDoNicho: foraDoNicho.length,
    repetidos,
    gravados: r.gravados,
    unidadesDoYoutube: leitura.unidades,
    canais: leitura.leituras.map((l) => ({ canal: l.canal, ok: l.ok, mensagem: l.mensagem, videos: l.videos.length })),
    avisos,
  };
}

/**
 * Chamada de minuto em minuto: começa a rodada da vaga, se ninguém começou.
 * Nunca levanta: uma falha aqui não pode atrasar a publicação.
 */
export async function rodadaAgendadaDosCanais(
  projeto: Project,
  client: SupabaseClient,
  opcoes: { agoraMs?: number; rodar?: typeof rodarCanais } = {},
): Promise<"rodou" | "falhou" | "fora da hora" | "desligada"> {
  if (modoDosReels(projeto) !== "enforce" || configDosReels(projeto).canaisYoutube.length === 0) return "desligada";
  const agoraMs = opcoes.agoraMs ?? Date.now();
  const vaga = vagaDaRodada(agoraMs);
  try {
    const { data, error } = await client
      .from("platform_events")
      .select("created_at, payload")
      .eq("event_type", EVENTO_DA_RODADA_DOS_CANAIS)
      .eq("project_id", projeto.id)
      .gte("created_at", vaga)
      .order("created_at", { ascending: false })
      .limit(10);
    if (error) throw new Error(error.message);
    if (!deveRodar((data ?? []) as LinhaDaRodada[], agoraMs)) return "fora da hora";

    const inicio = await client
      .from("platform_events")
      .insert({ event_type: EVENTO_DA_RODADA_DOS_CANAIS, project_id: projeto.id, payload: { vaga, estado: "iniciada" } })
      .select("id")
      .single();
    if (inicio.error) throw new Error(inicio.error.message);
    const fechar = (payload: Record<string, unknown>) =>
      client.from("platform_events").update({ payload: { vaga, ...payload } }).eq("id", (inicio.data as { id: string }).id);
    try {
      const desfecho = await (opcoes.rodar ?? rodarCanais)(projeto, client, agoraMs);
      const { error: erroAoFechar } = await fechar({ estado: "ok", ...desfecho });
      if (erroAoFechar) throw new Error(erroAoFechar.message);
      return "rodou";
    } catch (e) {
      await fechar({ estado: "falhou", erro: e instanceof Error ? e.message : String(e) });
      return "falhou";
    }
  } catch (e) {
    console.error("[REELS] rodada dos canais:", e instanceof Error ? e.message : e);
    return "falhou";
  }
}
