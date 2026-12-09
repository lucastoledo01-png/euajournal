import { z } from "zod";
import type { Tarefa, TarefasStore } from "../tarefas-store";

/**
 * O revisor de enquadramento, um por canal (08/12/2026).
 *
 * O dono revisou os 20 carrosséis de 08/12 e devolveu capa por capa: o Trump
 * cortado na borda, o Maduro fora do recorte, o rosto embaixo do texto, o
 * retrato de estúdio, a foto sem relação com a manchete. A foto tinha sido
 * conferida CRUA, na escolha; nada olhava a peça MONTADA antes dele. Este é
 * esse olhar: uma tarefa do Claude que recebe a peça como o leitor vai vê-la,
 * grande e no tamanho do celular, e aprova ou devolve.
 *
 *   post         a capa e os slides congelados (o PNG que vai ao Instagram);
 *   artigo       a capa recortada como o card do portal (16:9, a 25% da altura);
 *   newsletter   a foto da história recortada como o e-mail mostra (600x360).
 *
 * Reprovou: no post dá para mover o recorte (o `foco` da capa) e recongelar;
 * em qualquer canal dá para pedir outra foto, que reabre `escolher_foto` com o
 * motivo, e a foto nova vai para todos os canais da pauta (uma foto por pauta).
 * Até DUAS refações (decisão do dono); na terceira reprovação a peça fica no
 * painel com o aviso. Peça que estava aprovada volta para `aguardando` na
 * primeira reprovação: a aprovação mantida na troca de foto era condicionada
 * ao revisor do canal aprovar.
 *
 * O critério de "parar o scroll" vem da habilidade youtube-thumbnail de
 * charlie947/social-media-skills (licença MIT), adaptado: rosto de 30% a 50%,
 * expressão, um foco, contraste, e conferir no tamanho do feed.
 */

export const TIPO_DA_REVISAO = "revisar_arte" as const;

export type CanalDaRevisao = "post" | "artigo" | "newsletter";

/** Quantas vezes a peça é refeita por reprovação do revisor antes de ir ao painel marcada. */
export const MAXIMO_DE_REFACOES_DA_ARTE = 2;

/** Teto de rodadas por peça, contando as que a troca de foto pelo dono abre: nada fica em laço. */
const TETO_DE_RODADAS = 6;

export const RevisaoDaArteSchema = z.object({
  aprovada: z.boolean().describe("true só se a peça passa em TODOS os pontos da lista."),
  problemas: z
    .array(z.string())
    .max(8)
    .default([])
    .describe("Cada problema numa frase concreta: onde (capa, slide 2) e o quê. Vazio se aprovada."),
  acao: z
    .enum(["ok", "mover_recorte", "trocar_foto"])
    .describe("ok = aprovada; mover_recorte = a foto serve, o corte não (só no post); trocar_foto = a foto não serve neste canal."),
  foco: z
    .object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) })
    .optional()
    .describe("Com mover_recorte: onde está o rosto ou o assunto na FOTO ORIGINAL (a última imagem), em fração da largura e da altura."),
  foto_nova_precisa: z
    .string()
    .optional()
    .describe("Com trocar_foto: o que a foto nova tem de mostrar para servir neste canal (quem, fazendo o quê, em que enquadramento)."),
});

export type RevisaoDaArte = z.infer<typeof RevisaoDaArteSchema>;

const ESQUEMA = z.toJSONSchema(RevisaoDaArteSchema, { io: "input" }) as Record<string, unknown>;

/** Uma imagem que o revisor vê: o arquivo, e o recorte que o canal aplica (ausente, a imagem inteira). */
export type ImagemDaRevisao = {
  rotulo: string;
  url: string;
  recorte?: { largura: number; altura: number; posX: number; posY: number };
  /** Largura da miniatura, para conferir no tamanho do celular. */
  largura: number;
  /** No Reel (09/12/2026), o segundo do vídeo de onde sai o quadro desta tela. */
  segundo?: number;
};

export type MaterialDaRevisao = {
  storyId: string;
  canal: CanalDaRevisao;
  rodada: number;
  manchete: string;
  /** Quantas vezes esta peça já foi reprovada pelo revisor antes desta rodada. */
  reprovacoesAntes: number;
  /** O que identifica a versão revisada (a capa congelada, a capa da matéria, a foto da história). */
  versao: string;
  imagens: ImagemDaRevisao[];
};

const QUEM_VE: Record<CanalDaRevisao, string> = {
  post: "a capa e os slides do carrossel do Instagram, como saem no feed. O texto da peça ocupa a metade de baixo de cada tela",
  artigo: "a capa da matéria no card do portal, recortada em 16:9 a 25% da altura, como a home e a editoria mostram",
  newsletter: "a foto da história no e-mail, recortada em 600x360 a 25% da altura, como chega na caixa de entrada",
};

export function chaveDaRevisao(storyId: string, canal: CanalDaRevisao, rodada: number): string {
  return `${storyId}#arte-${canal}#${rodada}`;
}

function rodadaDaChave(chave: string): number {
  return Number(chave.split("#")[2] ?? 0) || 0;
}

/** As revisões desta pauta neste canal, da primeira para a última. */
export function revisoesDaPeca(doDia: Tarefa[], storyId: string, canal: CanalDaRevisao): Tarefa[] {
  const prefixo = `${storyId}#arte-${canal}#`;
  return doDia
    .filter((t) => t.tipo === TIPO_DA_REVISAO && t.chave.startsWith(prefixo))
    .sort((a, b) => rodadaDaChave(a.chave) - rodadaDaChave(b.chave));
}

/**
 * Pura: qual rodada abrir agora, ou nenhuma.
 *
 * Abre a primeira quando a peça existe e nunca foi revista. Depois, só quando
 * a peça MUDOU desde a última revisão (outra versão): ou porque o revisor
 * pediu e a refação aconteceu, ou porque o dono trocou a foto. Reprovação sem
 * mudança espera a refação; e esgotadas as refações, não abre mais.
 */
export function decidirRevisao(revisoes: Tarefa[], versaoAtual: string): { abrir: number; reprovacoesAntes: number } | null {
  if (!versaoAtual) return null;
  if (revisoes.some((t) => t.estado === "aberta" || t.estado === "reparar")) return null;
  const reprovacoesAntes = revisoes.filter((t) => {
    const x = RevisaoDaArteSchema.safeParse(t.resultado);
    return t.estado === "entregue" && x.success && !x.data.aprovada;
  }).length;
  const ultima = revisoes[revisoes.length - 1];
  if (!ultima) return { abrir: 1, reprovacoesAntes: 0 };
  const rodada = rodadaDaChave(ultima.chave);
  if (rodada >= TETO_DE_RODADAS) return null;
  // A terceira reprovação já marcou a peça no painel: dali em diante quem decide é o dono.
  if (reprovacoesAntes > MAXIMO_DE_REFACOES_DA_ARTE) return null;
  const versaoRevista = String((ultima.material as { versao?: unknown }).versao ?? "");
  if (versaoRevista === versaoAtual) return null;
  return { abrir: rodada + 1, reprovacoesAntes };
}

export function instrucaoDaRevisao(m: MaterialDaRevisao, naoRepetir: string): Record<string, unknown> {
  const system =
    `Você é o revisor de enquadramento do canal ${m.canal} do eua.journal. Você não escreveu a manchete nem escolheu a foto: ` +
    "confira como um editor de arte desconfiado, porque um revisor generoso é inútil. Julgue só o que vê nas imagens.";
  const lista = m.imagens.map((i, n) => `[${n}] ${i.rotulo}`).join("\n");
  const user =
    `MANCHETE: ${m.manchete}\n\nVocê vê ${QUEM_VE[m.canal]}. As imagens anexadas, na ordem:\n${lista}\n\n` +
    "Reprove se QUALQUER ponto falhar, dizendo onde:\n" +
    "1. Quem a manchete nomeia aparece, com o rosto inteiro e visível, perto do centro; nunca cortado na borda, nunca de costas, nunca fora do recorte.\n" +
    "2. O rosto não fica atrás do texto da peça nem da marca.\n" +
    "3. Não é retrato de estúdio nem retrato oficial de fundo liso.\n" +
    "4. A foto conta a mesma história da manchete (a pessoa, a empresa pela marca legível, ou o lugar do fato). Foto de outro assunto reprova.\n" +
    "5. Na miniatura do tamanho do celular, o assunto se reconhece num olhar.\n" +
    "6. Para o scroll: o rosto ocupa boa parte da peça, com expressão, um foco só e contraste. Reprove por isso só quando a fraqueza é clara e uma foto melhor da mesma história é plausível.\n" +
    (m.canal === "post"
      ? "Se a foto serve e só o corte está errado, use mover_recorte com o `foco` medido na FOTO ORIGINAL (a última imagem). "
      : "Neste canal o recorte é fixo: se o corte esconde o assunto, a ação é trocar_foto, dizendo o enquadramento que serve. ") +
    "Se a foto não serve, use trocar_foto e diga em foto_nova_precisa o que a nova tem de mostrar. Aprovada: acao ok e problemas vazio." +
    (naoRepetir ? `\n\n${naoRepetir}` : "");
  return { system, user, orientacao: "Olhe as imagens anexadas e responda SÓ com o JSON do esquema." };
}

export async function abrirRevisao(
  projectId: string,
  data: string,
  material: MaterialDaRevisao,
  naoRepetir: string,
  tarefas: TarefasStore,
): Promise<Tarefa> {
  return tarefas.abrir({
    projectId,
    editionDate: data,
    tipo: TIPO_DA_REVISAO,
    chave: chaveDaRevisao(material.storyId, material.canal, material.rodada),
    instrucao: instrucaoDaRevisao(material, naoRepetir),
    material: material as unknown as Record<string, unknown>,
    esquema: ESQUEMA,
  });
}

export type DepsDaEntregaDaRevisao = {
  tarefas: TarefasStore;
  /** Post: grava o foco novo da capa e recongela a arte. Erro volta como texto. */
  moverRecorte: (projectId: string, data: string, storyId: string, foco: { x: number; y: number }) => Promise<string | null>;
  /** Reabre `escolher_foto` da pauta com os motivos; a foto nova vai a todos os canais. Erro volta como texto. */
  pedirFotoNova: (projectId: string, data: string, storyId: string, motivos: string[]) => Promise<string | null>;
  /** Peça aprovada volta para aguardando: a aprovação mantida dependia do revisor. */
  devolverAAguardando: (projectId: string, data: string, storyId: string, canal: CanalDaRevisao, motivo: string) => Promise<void>;
  /** O aviso no painel, na peça do canal. */
  marcarAviso: (projectId: string, data: string, storyId: string, canal: CanalDaRevisao, aviso: string) => Promise<void>;
};

export type DesfechoDaRevisao =
  | { ok: true; desfecho: "aprovada" | "refazendo" | "marcada"; detalhe: string }
  | { ok: true; desfecho: "reparar"; tarefa: Tarefa; motivos: string[] };

export async function entregarRevisao(tarefa: Tarefa, resultado: unknown, quem: string, deps: DepsDaEntregaDaRevisao): Promise<DesfechoDaRevisao> {
  const m = tarefa.material as unknown as MaterialDaRevisao;
  const lido = RevisaoDaArteSchema.safeParse(resultado);
  if (!lido.success) {
    const motivo = `a resposta não cabe no esquema: ${lido.error.issues[0]?.message ?? ""}`;
    return { ok: true, desfecho: "reparar", motivos: [motivo], tarefa: await deps.tarefas.pedirReparo(tarefa.id, resultado, [motivo], quem) };
  }
  const r = lido.data;
  const aprovada = r.aprovada && r.acao === "ok";
  await deps.tarefas.entregar(tarefa.id, { ...r, aprovada }, quem);
  if (aprovada) return { ok: true, desfecho: "aprovada", detalhe: `${m.canal}: enquadramento aprovado` };

  const problemas = r.problemas.length ? r.problemas : ["o revisor reprovou sem dizer onde"];
  const resumo = `revisor de arte (${m.canal}, rodada ${m.rodada}): ${problemas.join("; ")}`;
  await deps.devolverAAguardando(tarefa.projectId, tarefa.editionDate, m.storyId, m.canal, resumo);

  // Esta reprovação é a terceira: a peça vai ao painel com o aviso, sem nova refação.
  const reprovacoes = (m.reprovacoesAntes ?? 0) + 1;
  if (reprovacoes > MAXIMO_DE_REFACOES_DA_ARTE) {
    await deps.marcarAviso(tarefa.projectId, tarefa.editionDate, m.storyId, m.canal, `REVISAO_DA_ARTE: ${problemas.join("; ")} (${MAXIMO_DE_REFACOES_DA_ARTE} refações não resolveram)`);
    return { ok: true, desfecho: "marcada", detalhe: `${m.canal}: reprovada depois de ${MAXIMO_DE_REFACOES_DA_ARTE} refações, marcada no painel` };
  }

  let erro: string | null;
  if (r.acao === "mover_recorte" && m.canal === "post" && r.foco) {
    erro = await deps.moverRecorte(tarefa.projectId, tarefa.editionDate, m.storyId, r.foco);
  } else {
    const pedido = r.foto_nova_precisa ? [`A foto nova precisa: ${r.foto_nova_precisa}`] : [];
    erro = await deps.pedirFotoNova(tarefa.projectId, tarefa.editionDate, m.storyId, [
      `O revisor de enquadramento do canal ${m.canal} reprovou a foto: ${problemas.join("; ")}.`,
      ...pedido,
      "Escolha outra foto que sirva no post (3:4, texto embaixo), no card do portal (16:9) e no e-mail (600x360): a mesma foto vai para os três.",
    ]);
  }
  if (erro) {
    await deps.marcarAviso(tarefa.projectId, tarefa.editionDate, m.storyId, m.canal, `REVISAO_DA_ARTE: ${problemas.join("; ")} (a refação não rodou: ${erro})`);
    return { ok: true, desfecho: "marcada", detalhe: `${m.canal}: reprovada, e a refação não rodou (${erro})` };
  }
  return { ok: true, desfecho: "refazendo", detalhe: `${m.canal}: ${r.acao === "mover_recorte" ? "recorte movido" : "foto nova pedida"}` };
}
