import { z } from "zod";
import type { Project } from "@/lib/server/projects";
import type { Tarefa, TarefasStore } from "../tarefas-store";
import { INSTRUCAO_DO_LEITOR, LeitorSchema, motivosDaCotaDeVida, motivosDaRelevancia, type CotaDeVida } from "./relevancia";

/**
 * O revisor de perecidade (16/12/2026).
 *
 * O dono, sobre o Reel de Trump defendendo a volta de Jensen Huang: "me parece
 * ser uma notícia muito antiga". Era: o vídeo era da véspera, e a volta, de
 * 23/11. Toda régua de data que existia media a MATÉRIA ou o VÍDEO, e na hora
 * da triagem. Ninguém perguntava quando o FATO aconteceu, nem quantas horas ele
 * teria na hora de ir ao ar.
 *
 * Duas pontas:
 *
 * 1. Antes de o plano (ou o complemento) valer, esta tarefa investiga a data do
 *    fato de cada peça, com o que a coleta e o perfil já tinham sobre o assunto
 *    nos últimos 30 dias. Quem julga é o CÓDIGO, pela data; fato de antes da
 *    véspera volta para o plano trocar a pauta.
 * 2. A data fica gravada na pauta, e a fila confere de novo na hora de publicar
 *    (`aprovacao/fila.ts`): peça que passou do prazo só sai com o dono
 *    confirmando.
 */

export const TIPO_DA_PERECIDADE = "revisar_perecidade" as const;

export const TIPOS_DO_FATO = ["acontecimento", "em_curso", "repercussao", "analise"] as const;

const FatoSchema = z.object({
  fato: z.string().min(8).describe("O acontecimento que sustenta a peça, em uma frase."),
  fato_em: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("O dia em que o FATO aconteceu, AAAA-MM-DD. Nunca o dia da matéria, do vídeo ou do comentário."),
  tipo: z.enum(TIPOS_DO_FATO),
  prova: z.string().min(8).describe("Trecho COPIADO de um título ou resumo do material que mostra a data ou o fato; ou a frase da página que você leu."),
  fonte_url: z.string().default("").describe("O link da página que você leu para confirmar, quando a prova não está no material."),
  leitor: LeitorSchema.describe("A segunda pergunta: o que o fato muda para o leitor. Ver relevancia.ts."),
});

export type FatoDaPauta = z.infer<typeof FatoSchema>;

export const PerecidadeSchema = z.object({ itens: z.record(z.string(), FatoSchema) });

export const ESQUEMA_DA_PERECIDADE = z.toJSONSchema(PerecidadeSchema, { io: "input" }) as Record<string, unknown>;

export type ItemDaPerecidade = {
  id: string;
  titulo: string;
  resumo: string;
  publicadoEm: string | null;
  /** O que a coleta já tinha sobre os mesmos nomes nos últimos 30 dias. */
  historico: Array<{ titulo: string; publicadoEm: string }>;
  /** O que o nosso perfil já publicou sobre os mesmos nomes. */
  noPerfil: Array<{ titulo: string; publicadoEm: string }>;
};

export type MaterialDaPerecidade = { data: string; origemId: string; itens: ItemDaPerecidade[]; antiexemplos?: string };

const SYSTEM = [
  "Você é o revisor de pauta do eua.journal, e responde a duas perguntas sobre cada peça. PRIMEIRA: QUANDO o fato aconteceu? O perfil só publica o que aconteceu nas últimas 24 horas.",
  "A data da matéria e a data do vídeo não respondem. Exemplo real: em 15/12 a Bloomberg publicou Trump dizendo que o conselho da Nvidia acertou ao trazer Jensen Huang de volta. A fala é de 15/12, mas a notícia é a volta, de 23/11: fato_em = 2026-11-23, tipo repercussao.",
  "tipo: \"acontecimento\" (algo novo ocorreu: decisão, lançamento, número divulgado, acordo, morte); \"em_curso\" (uma situação que segue: fato_em é o dia do desdobramento NOVO que a peça traz); \"repercussao\" (alguém comenta, elogia ou critica um fato anterior: fato_em é o dia do fato ANTERIOR, salvo quando a fala anuncia decisão ou informação inédita, que aí é acontecimento); \"analise\" (perfil, reportagem, entrevista, opinião: fato_em é o dia em que saiu a informação inédita; sem nada inédito, o dia do último acontecimento de que ela fala).",
  "Leia o histórico: se os mesmos nomes e o mesmo fato já aparecem dias antes, ou se o nosso perfil já publicou, o fato é aquele, e não o de hoje. Lançamento conta no dia do lançamento, não no dia da primeira avaliação.",
  "Na dúvida, confirme com a busca na web e ponha o link em fonte_url. Não escolha a data que salva a pauta: é melhor trocar a pauta que publicar notícia velha.",
  INSTRUCAO_DO_LEITOR,
].join("\n");

/** Pura: a instrução da tarefa. */
export function instrucaoDaPerecidade(m: MaterialDaPerecidade): { system: string; user: string; orientacao: string } {
  const linhas = (l: Array<{ titulo: string; publicadoEm: string }>) => l.map((h) => `    ${h.publicadoEm.slice(0, 10)} ${h.titulo}`).join("\n");
  const itens = m.itens
    .map((i) =>
      [
        `- ${i.id} | ${i.titulo} | matéria ou vídeo de ${i.publicadoEm?.slice(0, 16).replace("T", " ") ?? "data desconhecida"} UTC`,
        i.resumo ? `  ${i.resumo.slice(0, 500)}` : "",
        i.noPerfil.length ? `  NOSSO PERFIL JÁ PUBLICOU:\n${linhas(i.noPerfil)}` : "",
        i.historico.length ? `  NO NOTICIÁRIO, NOS ÚLTIMOS 30 DIAS:\n${linhas(i.historico)}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
  return {
    system: SYSTEM,
    user: `A PEÇA VAI AO AR EM: ${m.data}\n\nRESPONDA PARA CADA ID:\n\n${itens}${m.antiexemplos ? `\n\n${m.antiexemplos}` : ""}`,
    orientacao: "Responda SÓ com o JSON do esquema, com uma entrada em `itens` para cada id.",
  };
}

const plano = (t: string) =>
  t
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Pura: o que está errado na resposta (id faltando, prova inventada, data no futuro). */
export function conferirPerecidade(r: z.infer<typeof PerecidadeSchema>, m: MaterialDaPerecidade): string[] {
  const motivos: string[] = [];
  for (const i of m.itens) {
    const f = r.itens[i.id];
    if (!f) {
      motivos.push(`falta a data do fato de ${i.id} (${i.titulo.slice(0, 60)})`);
      continue;
    }
    if (Number.isNaN(Date.parse(`${f.fato_em}T12:00:00Z`))) motivos.push(`${i.id}: fato_em não é uma data`);
    else if (f.fato_em > m.data) motivos.push(`${i.id}: fato_em (${f.fato_em}) é depois da publicação`);
    const texto = plano([i.titulo, i.resumo, ...i.historico.map((h) => h.titulo), ...i.noPerfil.map((h) => h.titulo)].join(" \n "));
    if (!texto.includes(plano(f.prova)) && !/^https?:\/\//.test(f.fonte_url)) {
      motivos.push(`${i.id}: a prova não está no material; copie um trecho de título ou resumo, ou ponha em fonte_url a página que você leu`);
    }
    // O efeito tem de estar no texto da própria pauta, e não na cabeça de quem julga.
    const trecho = plano(f.leitor.trecho);
    if (f.leitor.efeito !== "nenhum" && (trecho.length < 3 || !plano(`${i.titulo} \n ${i.resumo}`).includes(trecho))) {
      motivos.push(`${i.id}: leitor.trecho tem de ser copiado do título ou do resumo desta pauta; se nenhum trecho mostra o efeito "${f.leitor.efeito}", o efeito é "nenhum"`);
    }
  }
  return motivos;
}

/** Pura: a data de ontem em relação a `data` (AAAA-MM-DD). */
export function vespera(data: string): string {
  return new Date(Date.parse(`${data}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

/** Pura: as peças cujo fato é de antes da véspera da publicação, como motivo para o plano trocar. */
export function motivosDosVencidos(ids: string[], fatos: Map<string, FatoDaPauta>, data: string): string[] {
  const limite = vespera(data);
  return ids.flatMap((id) => {
    const f = fatos.get(id);
    if (!f || f.fato_em >= limite) return [];
    const [a, mes, dia] = f.fato_em.split("-");
    return [
      `NOTÍCIA VELHA: ${id}: o fato (${f.fato}) é de ${dia}/${mes}/${a}, e a peça sairia em ${data}. Troque a pauta por uma de fato novo, ou retire-a; reescrever o ângulo não resolve.`,
    ];
  });
}

const FUSO = "-03:00";

/**
 * Pura: o instante do fato. Fato do mesmo dia da matéria usa a hora da matéria;
 * de outro dia, o fim daquele dia, que é a leitura mais generosa possível.
 */
export function instanteDoFato(fatoEm: string | null, publicadoEm: string | null): number | null {
  const pub = publicadoEm ? Date.parse(publicadoEm) : NaN;
  if (!fatoEm) return Number.isFinite(pub) ? pub : null;
  const diaDaMateria = Number.isFinite(pub) ? new Date(pub - 3 * 3_600_000).toISOString().slice(0, 10) : null;
  if (diaDaMateria === fatoEm) return pub;
  const fim = Date.parse(`${fatoEm}T23:59:00${FUSO}`);
  return Number.isFinite(fim) ? fim : null;
}

export const HORAS_DE_VALIDADE = 24;

/** `settings.perecidade.horas`; ausente ou torto vale 24, a regra do dono. */
export function horasDeValidade(projeto: { settings?: unknown } | null | undefined): number {
  const h = Number(((projeto?.settings ?? {}) as { perecidade?: { horas?: unknown } }).perecidade?.horas);
  return Number.isFinite(h) && h > 0 ? h : HORAS_DE_VALIDADE;
}

export type DepsDaPerecidade = {
  /** Os fatos já revistos, por id de pauta ou de vídeo. */
  fatos: (ids: string[]) => Promise<Map<string, FatoDaPauta>>;
  /** O material da revisão destes ids. */
  itens: (ids: string[]) => Promise<ItemDaPerecidade[]>;
  gravar: (fatos: Record<string, FatoDaPauta>) => Promise<void>;
  /** As peças que o dono reprovou como antiexemplo, em texto. */
  antiexemplos?: () => Promise<string>;
};

export type DesfechoDaPerecidade = { tipo: "revisar"; tarefa: Tarefa } | { tipo: "vencidas"; motivos: string[] } | { tipo: "ok" };

/**
 * O portão do plano e do complemento: o que falta rever abre a tarefa; o que
 * já foi revisto é julgado pela data.
 */
export async function passarPelaPerecidade(
  projeto: Project,
  origem: Tarefa,
  data: string,
  ids: string[],
  deps: DepsDaPerecidade & { tarefas: TarefasStore },
  cota?: CotaDeVida,
): Promise<DesfechoDaPerecidade> {
  const unicos = [...new Set(ids)];
  if (!unicos.length) return { tipo: "ok" };
  const fatos = await deps.fatos(unicos);
  const faltam = unicos.filter((id) => !fatos.has(id));
  if (faltam.length) {
    const material: MaterialDaPerecidade = { data, origemId: origem.id, itens: await deps.itens(faltam), antiexemplos: await deps.antiexemplos?.().catch(() => "") };
    if (material.itens.length) {
      const tarefa = await deps.tarefas.abrir({
        projectId: projeto.id,
        editionDate: origem.editionDate,
        tipo: TIPO_DA_PERECIDADE,
        chave: `${origem.chave}#perecidade#${origem.tentativas}`,
        instrucao: instrucaoDaPerecidade(material),
        material: material as unknown as Record<string, unknown>,
        esquema: ESQUEMA_DA_PERECIDADE,
      });
      if (tarefa.estado === "aberta" || tarefa.estado === "reparar") return { tipo: "revisar", tarefa };
    }
  }
  const leituras = new Map([...fatos].map(([id, f]) => [id, f.leitor]));
  const motivos = [...motivosDosVencidos(unicos, fatos, data), ...motivosDaRelevancia(unicos, leituras), ...motivosDaCotaDeVida(cota, leituras)];
  return motivos.length ? { tipo: "vencidas", motivos } : { tipo: "ok" };
}

/** A entrega da revisão: confere, grava a data em cada pauta e diz qual tarefa retomar. */
export async function entregarPerecidade(
  tarefa: Tarefa,
  resultado: unknown,
  quem: string,
  deps: DepsDaPerecidade & { tarefas: TarefasStore },
): Promise<{ desfecho: "reparar"; motivos: string[]; tarefa: Tarefa } | { desfecho: "revisto"; origemId: string; fatos: Record<string, FatoDaPauta> }> {
  const material = tarefa.material as unknown as MaterialDaPerecidade;
  const lido = PerecidadeSchema.safeParse(resultado);
  const motivos = lido.success ? conferirPerecidade(lido.data, material) : [`a resposta não cabe no esquema: ${lido.error.issues[0]?.message ?? ""}`];
  if (!lido.success || motivos.length) {
    return { desfecho: "reparar", motivos, tarefa: await deps.tarefas.pedirReparo(tarefa.id, resultado, motivos, quem) };
  }
  const fatos = Object.fromEntries(material.itens.map((i) => [i.id, lido.data.itens[i.id]]));
  await deps.gravar(fatos);
  await deps.tarefas.entregar(tarefa.id, lido.data, quem);
  return { desfecho: "revisto", origemId: material.origemId, fatos };
}
