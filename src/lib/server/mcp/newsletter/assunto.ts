import { createHash } from "node:crypto";
import { z } from "zod";
import { FORMA_DO_ASSUNTO, normalizarAssunto, problemasDoAssunto } from "@/lib/server/newsroom/assunto";
import type { Tarefa, TarefasStore } from "../tarefas-store";

/**
 * O agente do assunto da newsletter (08/12/2026).
 *
 * O dono: "agente para título da newsletter". A redação já escreve cinco
 * opções de assunto, cada uma marcada com uma das cinco formas do método do
 * The News. Até aqui o código escolhia a primeira válida da forma da vez, sem
 * ler o texto. Agora um avaliador SEPARADO dá nota às opções válidas, sem
 * saber qual a redação escolheu, calibrado pelos assuntos que mais e menos
 * abriram no Listmonk nos últimos 60 dias.
 *
 * O rodízio das formas é decisão do dono e não muda: quando a edição traz a
 * forma escolhida, só concorrem as opções DAQUELA forma. A fidelidade ao
 * pacote é portão. Adaptado de post-scorer, de charlie947/social-media-skills
 * (licença MIT).
 */

export const TIPO_DA_AVALIACAO_DO_ASSUNTO = "avaliar_assunto" as const;

const Nota = z.number().int().min(1).max(10);

export const AvaliacaoDoAssuntoSchema = z.object({
  notas: z
    .array(
      z.object({
        indice: z.number().int().min(0),
        fiel: z.boolean().describe("false se o assunto afirma, sugere ou exagera algo que os pacotes factuais da edição não dizem."),
        abertura: Nota.describe("Dá vontade de abrir o e-mail na caixa de entrada: curiosidade honesta, nome conhecido, número que surpreende."),
        clareza: Nota.describe("Quem lê entende de que história se trata, mesmo sem saber o desfecho."),
        publico: Nota.describe("Parece com o que o nosso público mais abriu (ver a calibração), no padrão e não no assunto exato."),
        motivo: z.string().max(240),
      }),
    )
    .min(1),
});

export type AvaliacaoDoAssunto = z.infer<typeof AvaliacaoDoAssuntoSchema>;

export const ESQUEMA_DA_AVALIACAO_DO_ASSUNTO = z.toJSONSchema(AvaliacaoDoAssuntoSchema, { io: "input" }) as Record<string, unknown>;

export type CalibracaoDoAssunto = {
  melhores: Array<{ assunto: string; abertura: number }>;
  piores: Array<{ assunto: string; abertura: number }>;
};

export type EdicaoComAssunto = {
  subject?: unknown;
  subject_options?: unknown;
  subject_option_forms?: unknown;
  subject_form?: unknown;
};

/**
 * Pura: o que concorre. Só opção sem problema de forma; com a forma da vez
 * gravada na edição, só as opções dessa forma. A ordem é alfabética, para o
 * avaliador não saber qual a redação escolheu.
 */
export function candidatasDoAssunto(e: EdicaoComAssunto): string[] {
  const opcoes = Array.isArray(e.subject_options) ? e.subject_options.map(String) : [];
  const formas = Array.isArray(e.subject_option_forms) ? e.subject_option_forms : [];
  const forma = typeof e.subject_form === "string" ? e.subject_form : null;
  const vistas = new Set<string>();
  const saida: string[] = [];
  const atual = normalizarAssunto(String(e.subject ?? ""));
  for (const [i, o] of opcoes.entries()) {
    const n = normalizarAssunto(o);
    if (!n || vistas.has(n) || problemasDoAssunto(n).length) continue;
    if (forma && formas.length && formas[i] !== forma) continue;
    vistas.add(n);
    saida.push(n);
  }
  if (atual && !vistas.has(atual) && !problemasDoAssunto(atual).length) saida.push(atual);
  return saida.sort((a, b) => a.localeCompare(b, "pt-BR"));
}

export function chaveDaAvaliacaoDoAssunto(data: string, candidatas: string[]): string {
  return `nl-${data}-assunto-${createHash("sha256").update(candidatas.join("\n")).digest("hex").slice(0, 24)}`;
}

export function totalDoAssunto(n: AvaliacaoDoAssunto["notas"][number]): number {
  return 1.5 * n.abertura + n.clareza + n.publico;
}

/** Pura: o assunto escolhido. Só os fiéis concorrem; no empate fica o da redação. */
export function escolherPelaNota(candidatas: string[], atual: string, avaliacao: AvaliacaoDoAssunto): string {
  const notas = new Map(avaliacao.notas.map((n) => [n.indice, n]));
  const atualNormalizado = normalizarAssunto(atual);
  let melhor: { texto: string; total: number } | null = null;
  for (const [i, texto] of candidatas.entries()) {
    const n = notas.get(i);
    if (!n?.fiel) continue;
    const total = totalDoAssunto(n);
    if (!melhor || total > melhor.total || (total === melhor.total && texto === atualNormalizado)) melhor = { texto, total };
  }
  return melhor?.texto ?? atual;
}

export function instrucaoDoAssunto(entrada: {
  candidatas: string[];
  manchetes: string[];
  pacotes: unknown;
  calibracao: CalibracaoDoAssunto | null;
}): Record<string, unknown> {
  const system =
    "Você é o avaliador do assunto do e-mail da newsletter eua.journal (notícia dos Estados Unidos para brasileiros). " +
    "Você não escreveu nenhuma das opções. Dê nota como um editor exigente: um avaliador generoso é inútil, e 8 ou mais é raro. " +
    "Julgue a fidelidade só pelos pacotes factuais.";
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const calibracao = entrada.calibracao
    ? "CALIBRAÇÃO, a taxa de abertura dos nossos e-mails nos últimos 60 dias:\n" +
      `Os que mais abriram:\n${entrada.calibracao.melhores.map((x) => `- (${pct(x.abertura)}) ${x.assunto}`).join("\n")}\n` +
      `Os que menos abriram:\n${entrada.calibracao.piores.map((x) => `- (${pct(x.abertura)}) ${x.assunto}`).join("\n")}\n\n`
    : "";
  const user =
    `OPÇÕES DE ASSUNTO:\n${entrada.candidatas.map((c, i) => `[${i}] ${c}`).join("\n")}\n\n` +
    `AS HISTÓRIAS DA EDIÇÃO:\n${entrada.manchetes.map((m) => `- ${m}`).join("\n")}\n\n` +
    `PACOTES FACTUAIS:\n${JSON.stringify(entrada.pacotes)}\n\n` +
    calibracao +
    `O MÉTODO: o assunto fala de UMA história, em caixa baixa, de ${FORMA_DO_ASSUNTO.minimoDePalavras} a ${FORMA_DO_ASSUNTO.alvoDePalavras} palavras, ` +
    "sem ponto final; pergunta é permitida. A forma de cada opção já foi conferida em código: julgue o texto.\n\n" +
    "Dê nota a TODAS as opções, uma entrada por índice. `fiel` é portão: afirmação que os pacotes não sustentam é false.";
  return { system, user, orientacao: "Responda SÓ com o JSON do esquema, uma nota por opção.", etapa: "assunto" };
}

export type DepsDoAssunto = {
  tarefas: TarefasStore;
  calibracao?: (projectId: string) => Promise<CalibracaoDoAssunto | null>;
};

/**
 * O assunto da edição pelo avaliador, ou a tarefa que falta. Sem calibração
 * configurada nas deps, ou com menos de duas opções, fica o da redação.
 */
export async function assuntoPeloAvaliador(
  projectId: string,
  data: string,
  edicao: EdicaoComAssunto & { headline?: unknown; stories?: unknown },
  pacotes: unknown,
  doDia: Tarefa[],
  deps: DepsDoAssunto,
): Promise<{ assunto: string } | { tarefa: Tarefa }> {
  const atual = String(edicao.subject ?? "");
  const candidatas = candidatasDoAssunto(edicao);
  if (candidatas.length < 2 || !deps.calibracao) return { assunto: atual };
  const chave = chaveDaAvaliacaoDoAssunto(data, candidatas);
  const feita = doDia.find((t) => t.tipo === TIPO_DA_AVALIACAO_DO_ASSUNTO && t.chave === chave);
  if (feita?.estado === "entregue") {
    const lido = AvaliacaoDoAssuntoSchema.safeParse(feita.resultado);
    return { assunto: lido.success ? escolherPelaNota(candidatas, atual, lido.data) : atual };
  }
  if (feita?.estado === "cancelada") return { assunto: atual };
  if (feita) return { tarefa: feita };
  const stories = Array.isArray(edicao.stories) ? (edicao.stories as Array<{ title?: unknown }>) : [];
  const manchetes = [String(edicao.headline ?? ""), ...stories.map((s) => String(s.title ?? ""))].filter(Boolean);
  const calibracao = await deps.calibracao(projectId).catch(() => null);
  const tarefa = await deps.tarefas.abrir({
    projectId,
    editionDate: data,
    tipo: TIPO_DA_AVALIACAO_DO_ASSUNTO,
    chave,
    instrucao: instrucaoDoAssunto({ candidatas, manchetes, pacotes, calibracao }),
    material: { data, etapa: "assunto", candidatas, atual },
    esquema: ESQUEMA_DA_AVALIACAO_DO_ASSUNTO,
  });
  return { tarefa };
}

/** O que a entrega confere: o esquema, e uma nota para cada opção. */
export function problemaDaAvaliacaoDoAssunto(tarefa: Tarefa, resultado: unknown): string | null {
  const lido = AvaliacaoDoAssuntoSchema.safeParse(resultado);
  if (!lido.success) return `a resposta não cabe no esquema: ${lido.error.issues[0]?.message ?? ""}`;
  const candidatas = ((tarefa.material as { candidatas?: string[] }).candidatas ?? []) as string[];
  const faltam = candidatas.map((_, i) => i).filter((i) => !lido.data.notas.some((n) => n.indice === i));
  return faltam.length ? `faltou nota para as opções ${faltam.join(", ")}` : null;
}
