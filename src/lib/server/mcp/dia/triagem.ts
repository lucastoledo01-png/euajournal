import type { Project } from "@/lib/server/projects";
import type { CandidataParaGravar, CandidataPersistida, CandidatosStore } from "@/lib/server/editorial/candidatos-store";
import {
  decidirPauta,
  entidadesDaClassificacao,
  montarSystemDoClassificador,
  montarUserDoClassificador,
  RespostaDoClassificadorSchema,
  type Classificacao,
  type PautaClassificavel,
} from "@/lib/server/editorial/classificador";
import { carregarConfigEditorial } from "@/lib/server/editorial/config";
import { impressaoDoAcontecimento } from "@/lib/server/editorial/fingerprint";
import { linhaDoProjeto } from "@/lib/server/editorial/linha-do-projeto";
import { z } from "zod";
import type { Tarefa, TarefasStore } from "../tarefas-store";

/**
 * A triagem do dia pelo Claude (29/10/2026): o classificador da esteira, com
 * o Claude no lugar da OpenAI.
 *
 * A coleta é a do projeto de onde vêm as pautas (`settings.mcp.pautas_de`,
 * ou o próprio projeto): o radar e a redação gravam as matérias em
 * `news_candidates`, sem modelo. Aqui elas passam por um pré-filtro
 * determinístico, viram lotes, e cada lote é uma tarefa `classificar` com o
 * system e o user EXATOS do classificador. A entrega passa pelo mesmo esquema
 * e pela mesma regra de decisão (`decidirPauta`), e vira linha do PROJETO DO
 * CLAUDE em `news_candidates`: o pool do Claude é dele, e não se mistura com a
 * classificação que a esteira faz da mesma coleta.
 */

export const TIPO_DA_TRIAGEM = "classificar" as const;
export const PAUTAS_POR_LOTE = 20;
// 80 até 07/12/2026: com 80 matérias da Bloomberg na janela, a Bloomberg ocupava
// a triagem inteira e a Reuters e as outras fontes ficavam de fora.
export const TETO_DA_TRIAGEM = 160;
/** Quanto das vagas da triagem uma fonte prioritária ocupa, no máximo (16/12/2026). */
export const FATIA_DA_FONTE_PRIORITARIA = 0.25;
/** Quanto das vagas as buscas do Google Notícias ocupam antes de as fontes diretas acabarem (16/12/2026). */
export const FATIA_DO_GOOGLE_NOTICIAS = 0.125;

const AGREGADORES = /(^|\.)news\.google\.com$|(^|\.)google\.com$/;

/** O que o pré-filtro olha de uma matéria coletada. */
export type Coletada = Pick<CandidataPersistida, "storyId" | "url" | "title" | "summary" | "sourceDomain" | "status"> & {
  publishedAt: string;
};

function chaveDoTitulo(t: string): string {
  return t
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]+/g, " ")
    .split(/\s+/)
    .filter((p) => p.length > 3)
    .slice(0, 8)
    .join(" ");
}

/**
 * Pura: as coletadas que valem uma classificação. Só o que chegou nas últimas
 * `horas`, sem agregador, sem o que o projeto do Claude já classificou, um
 * título por vez (o mesmo fato coletado de dois feeds), das mais novas para as
 * mais antigas, até o teto. A fonte prioritária vem antes de todas: entra
 * mesmo num dia cheio, e no título repetido é a versão dela que fica.
 *
 * Com `calor` (09/11/2026), a ordem é a do assunto mais quente: quantos
 * veículos contam o mesmo fato. Antes o teto pegava as 80 mais NOVAS, e num
 * dia de 600 coletadas a história que todo mundo contava desde cedo ficava de
 * fora da triagem por ser de manhã.
 */
export function preFiltrar(
  coletadas: Coletada[],
  jaClassificadas: Set<string>,
  opcoes: {
    agoraMs: number;
    horas?: number;
    teto?: number;
    prioritaria?: (dominio: string | null) => boolean | number;
    calor?: (c: Coletada) => number;
  },
): Coletada[] {
  const desde = opcoes.agoraMs - (opcoes.horas ?? 24) * 3_600_000;
  const vistos = new Set<string>();
  const ordenadas = coletadas
    .filter((c) => Date.parse(c.publishedAt) >= desde)
    .filter((c) => !AGREGADORES.test((c.sourceDomain ?? "").toLowerCase()))
    .filter((c) => !jaClassificadas.has(c.url))
    .sort((a, b) => {
      const p = opcoes.prioritaria;
      const frente = p ? Number(p(b.sourceDomain ?? null)) - Number(p(a.sourceDomain ?? null)) : 0;
      const calor = opcoes.calor ? opcoes.calor(b) - opcoes.calor(a) : 0;
      return frente || calor || Date.parse(b.publishedAt) - Date.parse(a.publishedAt);
    })
    .filter((c) => {
      const k = chaveDoTitulo(c.title);
      if (!k || vistos.has(k)) return false;
      vistos.add(k);
      return true;
    });
  const teto = opcoes.teto ?? TETO_DA_TRIAGEM;
  return alternarPrioritarias(ordenadas, opcoes.prioritaria, teto).slice(0, teto);
}

/**
 * As fontes que assinamos vêm antes das buscas do Google Notícias (16/12/2026).
 *
 * Na alternância por site, cada resultado do Google é um site diferente e
 * ganhava uma vaga na primeira volta: com a Bloomberg limitada, 101 das 160
 * vagas foram para ele, e ESPN, NASA e Tecnoblog seguiram de fora. O Google
 * mantém uma fatia, porque é por ele que chega o que está em alta.
 */
function diretasNaFrente(lista: Coletada[], teto: number): Coletada[] {
  const doGoogle = (c: Coletada) => /^https?:\/\/news\.google\./i.test(c.url);
  const google = alternarFontes(lista.filter(doGoogle));
  const corte = Math.ceil(teto * FATIA_DO_GOOGLE_NOTICIAS);
  return [...google.slice(0, corte), ...alternarFontes(lista.filter((c) => !doGoogle(c))), ...google.slice(corte)];
}

/**
 * As fontes prioritárias se alternam na frente (07/12/2026): uma da fonte mais
 * forte, uma da seguinte, e assim por diante, cada uma na ordem do calor. Em
 * ordem pura por peso, a fonte de peso maior ocupava o teto sozinha e a
 * segunda prioritária não entrava. Uma fonte com um quarto das VAGAS no máximo,
 * para as demais fontes do dia também chegarem à triagem.
 *
 * Até 16/12/2026 o limite era metade do que foi COLETADO, e não das vagas: num
 * dia de centenas de notícias ele nunca mordia, a Bloomberg entrou com 111 das
 * 160, e as outras setenta fontes dividiram umas vinte. O dono leu o plano e
 * viu Nvidia, Anthropic e Trump de novo.
 */
function alternarPrioritarias(
  ordenadas: Coletada[],
  prioritaria: ((dominio: string | null) => boolean | number) | undefined,
  teto: number,
): Coletada[] {
  if (!prioritaria) return diretasNaFrente(ordenadas, teto);
  const grupos = new Map<string, Coletada[]>();
  const resto: Coletada[] = [];
  for (const c of ordenadas) {
    if (Number(prioritaria(c.sourceDomain ?? null)) > 0) {
      const g = grupos.get(c.sourceDomain ?? "") ?? [];
      g.push(c);
      grupos.set(c.sourceDomain ?? "", g);
    } else resto.push(c);
  }
  const filas = [...grupos.values()];
  const frente: Coletada[] = [];
  for (let i = 0; filas.some((f) => i < f.length); i++) for (const f of filas) if (i < f.length) frente.push(f[i]);
  const limite = Math.ceil(teto * FATIA_DA_FONTE_PRIORITARIA);
  const porFonte = new Map<string, number>();
  const cabem: Coletada[] = [];
  const sobram: Coletada[] = [];
  for (const c of frente) {
    const n = porFonte.get(c.sourceDomain ?? "") ?? 0;
    if (n < limite) {
      cabem.push(c);
      porFonte.set(c.sourceDomain ?? "", n + 1);
    } else sobram.push(c);
  }
  return [...cabem, ...diretasNaFrente(resto, teto), ...sobram];
}

/**
 * As demais fontes também se alternam (14/12/2026). Em ordem pura de calor, a
 * notícia que só uma fonte dá (o lançamento da Pipoca Moderna, o atleta da
 * ESPN, o produto do Tecnoblog) ficava atrás de dezenas de versões do mesmo
 * assunto quente e caía fora do teto: as fontes dos sete territórios eram
 * coletadas e nunca chegavam à triagem. Agora entra a melhor de cada fonte,
 * depois a segunda de cada uma, e assim por diante, cada fonte na ordem do calor.
 */
export function alternarFontes(ordenadas: Coletada[]): Coletada[] {
  const filas = new Map<string, Coletada[]>();
  for (const c of ordenadas) {
    const k = c.sourceDomain ?? "";
    filas.set(k, [...(filas.get(k) ?? []), c]);
  }
  const lista = [...filas.values()];
  const saida: Coletada[] = [];
  for (let i = 0; lista.some((f) => i < f.length); i++) for (const f of lista) if (i < f.length) saida.push(f[i]);
  return saida;
}

export type MaterialDaTriagem = {
  lote: number;
  pautas: Array<PautaClassificavel & { publicadoEm: string; dominio: string | null }>;
};

const ESQUEMA = z.toJSONSchema(RespostaDoClassificadorSchema, { io: "input" }) as Record<string, unknown>;

export type DepsDaTriagem = {
  tarefas: TarefasStore;
  candidatos: CandidatosStore;
  comInstrucoes: <T>(projeto: Project, fn: () => Promise<T>) => Promise<T>;
  env?: Record<string, string | undefined>;
};

/** Abre um lote por tarefa. Lote já aberto no dia é devolvido como está. */
export async function abrirTriagem(
  projeto: Project,
  data: string,
  coletadas: Coletada[],
  deps: DepsDaTriagem,
  /** A triagem do complemento (10/11/2026) tem chave própria: `triagem-c1-1`. */
  rodada?: string,
): Promise<Tarefa[]> {
  const system = await deps.comInstrucoes(projeto, async () => montarSystemDoClassificador(linhaDoProjeto(projeto)));
  const tarefas: Tarefa[] = [];
  // Triagem cancelada é dia refeito: a chave dela continua ocupada, e o upsert
  // devolvia a tarefa velha, com notícia de ontem, sem abrir a nova (16/12/2026).
  const canceladas = new Set(
    (await deps.tarefas.doDia(projeto.id, data)).filter((t) => t.tipo === TIPO_DA_TRIAGEM && t.estado === "cancelada").map((t) => t.chave),
  );
  const chaveLivre = (base: string): string => {
    let chave = base;
    for (let n = 2; canceladas.has(chave); n++) chave = `${base}-r${n}`;
    return chave;
  };
  for (let i = 0; i * PAUTAS_POR_LOTE < coletadas.length; i++) {
    const lote = coletadas.slice(i * PAUTAS_POR_LOTE, (i + 1) * PAUTAS_POR_LOTE);
    const pautas = lote.map((c) => ({
      id: c.storyId,
      titulo: c.title,
      descricao: c.summary ?? "",
      fonte: c.sourceDomain ?? "",
      url: c.url,
      publicadoEm: c.publishedAt,
      dominio: c.sourceDomain ?? null,
    }));
    const material: MaterialDaTriagem = { lote: i + 1, pautas };
    tarefas.push(
      await deps.tarefas.abrir({
        projectId: projeto.id,
        editionDate: data,
        tipo: TIPO_DA_TRIAGEM,
        chave: chaveLivre(`triagem-${rodada ? `${rodada}-` : ""}${i + 1}`),
        instrucao: {
          system,
          user: montarUserDoClassificador(pautas),
          orientacao: "Classifique TODAS as notícias do lote, com o id de cada uma. Responda SÓ com o JSON do esquema.",
        },
        material: material as unknown as Record<string, unknown>,
        esquema: ESQUEMA,
      }),
    );
  }
  return tarefas;
}

/** Pura: da classificação entregue às linhas de `news_candidates` do projeto do Claude. */
export function linhasDaTriagem(
  material: MaterialDaTriagem,
  classificacoes: Classificacao[],
  projeto: Pick<Project, "settings">,
  env: Record<string, string | undefined> = process.env,
): { linhas: CandidataParaGravar[]; aprovadas: number; faltando: string[] } {
  const config = carregarConfigEditorial(env, projeto);
  const porId = new Map(classificacoes.map((c) => [c.id, c]));
  const linhas: CandidataParaGravar[] = [];
  const faltando: string[] = [];
  let aprovadas = 0;
  for (const p of material.pautas) {
    const c = porId.get(p.id);
    if (!c) {
      faltando.push(p.id);
      continue;
    }
    const decisao = decidirPauta(c, config);
    if (decisao.aprovada) aprovadas += 1;
    linhas.push({
      storyId: p.id,
      url: p.url,
      sourceDomain: p.dominio ?? undefined,
      title: p.titulo,
      summary: p.descricao.slice(0, 4000),
      publishedAt: p.publicadoEm,
      status: decisao.aprovada ? "approved" : "rejected",
      classificacao: c,
      eventFingerprint: impressaoDoAcontecimento(entidadesDaClassificacao(c)) || null,
      // A nota da esteira soma calor e ranking; na triagem vale a relevância, de 0 a 100.
      editorialScore: Math.round(Math.max(0, Math.min(10, c.relevancia)) * 10),
      decisionReason: decisao.motivo,
      metadata: { origem: "claude_triagem", explicacao: decisao.explicacao },
    });
  }
  return { linhas, aprovadas, faltando };
}

export type DesfechoDaTriagem =
  | { ok: true; desfecho: "classificado"; lote: number; aprovadas: number; recusadas: number }
  | { ok: true; desfecho: "reparar"; tarefa: Tarefa; motivos: string[] };

export async function entregarTriagem(
  projeto: Project,
  tarefa: Tarefa,
  resultado: unknown,
  quem: string,
  deps: DepsDaTriagem,
): Promise<DesfechoDaTriagem> {
  const material = tarefa.material as unknown as MaterialDaTriagem;
  const lido = RespostaDoClassificadorSchema.safeParse(resultado);
  if (!lido.success) {
    const motivos = [`a resposta não cabe no esquema do classificador: ${lido.error.message.slice(0, 500)}`];
    return { ok: true, desfecho: "reparar", motivos, tarefa: await deps.tarefas.pedirReparo(tarefa.id, resultado, motivos, quem) };
  }
  const { linhas, aprovadas, faltando } = linhasDaTriagem(material, lido.data.pautas, projeto, deps.env);
  // Pauta sem classificação seria recusada por precaução; antes disso, o Claude completa o lote.
  if (faltando.length && tarefa.tentativas < 2) {
    const motivos = [`faltou classificar ${faltando.length} notícia(s) do lote: ${faltando.join(", ")}`];
    return { ok: true, desfecho: "reparar", motivos, tarefa: await deps.tarefas.pedirReparo(tarefa.id, resultado, motivos, quem) };
  }
  const gravacao = await deps.candidatos.gravarNovas(projeto.id, linhas);
  if (gravacao.erros.length) throw new Error(`triagem não gravada: ${gravacao.erros.join("; ")}`);
  await deps.tarefas.entregar(tarefa.id, resultado, quem);
  return { ok: true, desfecho: "classificado", lote: material.lote, aprovadas, recusadas: linhas.length - aprovadas };
}
