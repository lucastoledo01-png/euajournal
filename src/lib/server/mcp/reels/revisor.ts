import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Project } from "@/lib/server/projects";
import { resolverCapacidade, type EstadoDaCapacidade } from "@/lib/server/capacidades";
import type { Corte } from "@/lib/server/social/reels/corte";
import type { Tarefa, TarefasStore } from "../tarefas-store";

/**
 * O revisor do Reel pronto (12/12/2026, a mesa de vídeo).
 *
 * As guardas da escrita conferem o que o Claude PEDIU (o rosto marcado, as
 * caixas a desfocar). Ninguém olhava o que SAIU: o rosto pode ter ido para o
 * canto numa cena que não era a principal, a legenda gravada em inglês pode ter
 * mudado de lugar, a manchete pode ter caído em cima de outro texto. O revisor
 * olha a folha de quadros do Reel montado (seis quadros do vídeo final, com a
 * nossa manchete e a nossa legenda) e responde três perguntas do dono:
 *
 *   1. o rosto de quem fala está inteiro e no meio?
 *   2. sobrou texto ou marca de terceiro disputando com o nosso?
 *   3. a nossa manchete e a nossa legenda se leem sem nada por baixo?
 *
 * Em `dry_run` o veredito vai para `platform_events` (`revisor_de_video`) e
 * nada é segurado. Em `enforce` (15/12/2026, pedido do dono: seis de sete
 * Reels do dia saíram com o rosto fora do quadro e o revisor tinha acertado
 * os seis), o Reel reprovado sai da fila de aprovação, cancelado com o que o
 * revisor viu, e nunca chega ao painel.
 */

export const TIPO_DA_REVISAO_DO_REEL = "revisar_reel" as const;

export const RevisaoDoReelSchema = z.object({
  rosto: z
    .object({
      aparece: z.boolean().describe("Alguém fala para a câmera nos quadros?"),
      cabeca_inteira: z.boolean().describe("Em todos os quadros em que a pessoa aparece, a cabeça está inteira, com o alto do cabelo dentro?"),
      centralizado: z.boolean().describe("O rosto está no meio da largura e um pouco acima do meio da altura, sem colar no alto nem no canto?"),
      onde: z.string().default("").describe("Em que quadros (1 a 6) o rosto saiu do lugar, e para onde."),
    })
    .describe("O enquadramento de quem fala."),
  terceiro: z
    .object({
      visivel: z.boolean().describe("Sobrou texto ou marca de outro veículo legível: legenda gravada em outra língua, faixa de manchete, data, logotipo, nome do programa?"),
      o_que: z.array(z.string()).default([]).describe("Cada coisa que sobrou, com o quadro e o lugar (ex.: \"quadro 2, embaixo: legenda em inglês\")."),
    })
    .describe("Texto e marca de terceiro que ficaram no vídeo."),
  leitura: z
    .object({
      manchete_limpa: z.boolean().describe("A nossa manchete se lê sem outro texto atrás dela?"),
      legenda_limpa: z.boolean().describe("A nossa legenda em português se lê sem outra legenda atrás ou colada nela?"),
    })
    .describe("A leitura das nossas camadas."),
  observacao: z.string().default(""),
});

export type RevisaoDoReel = z.infer<typeof RevisaoDoReelSchema>;

export const ESQUEMA_DA_REVISAO_DO_REEL = z.toJSONSchema(RevisaoDoReelSchema, { io: "input" }) as Record<string, unknown>;

export type MaterialDaRevisaoDoReel = {
  candidatoId: string;
  postId: string;
  manchete: string;
  folhaFinalUrl: string;
  /** O que a escrita pediu, para o revisor saber o que já foi tratado. */
  rosto?: Corte | null;
  borrar?: Corte[];
  /** Narrado: ninguém fala para a câmera, e o rosto não é cobrado. */
  narrado?: boolean;
};

const SYSTEM = [
  "Você é o revisor de vídeo do eua.journal. Olha o Reel MONTADO, pronto para ir ao ar, e não o vídeo de origem.",
  "Regras do dono para o Reel de vídeo: o rosto de quem fala fica inteiro e centralizado (no meio da largura, um pouco acima do meio da altura), em todas as cenas; nenhum texto nem marca de outro veículo aparece (legenda gravada em inglês, faixa de manchete, data, logotipo, nome do programa); a nossa manchete (caixas brancas) e a nossa legenda (faixa preta) se leem sem nada atrás.",
  "Julgue só o que você VÊ nos seis quadros. Não aprove por boa vontade: se um quadro tem a cabeça cortada ou uma legenda em inglês atrás da nossa, diga qual.",
  "A marca \"eua.\" no alto e a etiqueta vermelha da editoria são nossas: não conte como terceiro.",
].join("\n");

/** Pura: a instrução do revisor. A folha vem pelo ver_reel, porque a tarefa não carrega imagem. */
export function instrucaoDaRevisaoDoReel(m: MaterialDaRevisaoDoReel): { system: string; user: string; orientacao: string } {
  return {
    system: SYSTEM,
    user: [
      `O REEL: "${m.manchete}".`,
      `Chame ver_reel("${m.candidatoId}") e olhe a folha: são seis quadros do vídeo final, em ordem, numerados da esquerda para a direita e de cima para baixo.`,
      m.narrado ? "É um Reel NARRADO (ninguém fala para a câmera): responda rosto.aparece false e julgue só o terceiro e a leitura." : "",
      m.borrar?.length ? `A escrita pediu ${m.borrar.length} caixa(s) desfocada(s): confira se o texto de terceiro sumiu de verdade.` : "",
    ]
      .filter(Boolean)
      .join("\n\n"),
    orientacao: "Responda SÓ com o JSON do esquema, depois de olhar a folha.",
  };
}

/** Pura: o que o revisor viu de errado, nas palavras que voltariam para a escrita. */
export function julgarRevisaoDoReel(r: RevisaoDoReel, m: Pick<MaterialDaRevisaoDoReel, "narrado">): string[] {
  const falhas: string[] = [];
  if (r.rosto.aparece && !r.rosto.cabeca_inteira) {
    falhas.push(`[ENQUADRAMENTO] a cabeça de quem fala sai cortada${r.rosto.onde ? ` (${r.rosto.onde})` : ""}: marque o rosto da cena que domina e confira a folga acima do cabelo`);
  }
  if (r.rosto.aparece && !r.rosto.centralizado) {
    falhas.push(`[ENQUADRAMENTO] o rosto não fica no meio${r.rosto.onde ? ` (${r.rosto.onde})` : ""}: ajuste o corte ou o rosto marcado`);
  }
  if (!m.narrado && !r.rosto.aparece) falhas.push("[ENQUADRAMENTO] ninguém aparece falando nos quadros: o trecho escolhido não mostra a pessoa da fala");
  if (r.terceiro.visivel) {
    falhas.push(`[TERCEIRO] sobrou texto ou marca de outro veículo${r.terceiro.o_que.length ? `: ${r.terceiro.o_que.slice(0, 4).join("; ")}` : ""}. Mande em borrar uma caixa para cada um`);
  }
  if (!r.leitura.manchete_limpa) falhas.push("[LEITURA] a nossa manchete tem outro texto atrás");
  if (!r.leitura.legenda_limpa) falhas.push("[LEITURA] a nossa legenda disputa com outra legenda no vídeo");
  return falhas;
}

/** O Reel reprovado em `enforce` é cancelado na fila. Falha aqui não derruba a entrega. */
async function retirarDaFila(projeto: Project, client: SupabaseClient, postId: string, falhas: string[]): Promise<boolean> {
  try {
    const { data } = await client
      .from("aprovacoes")
      .select("id, estado")
      .eq("project_id", projeto.id)
      .eq("ramo", "post")
      .eq("peca_id", postId)
      .in("estado", ["aguardando", "refazendo"]);
    const linha = (data ?? [])[0] as { id: string } | undefined;
    if (!linha) return false;
    const { depsDaFila, projetoDaFila } = await import("@/lib/server/aprovacao/integracao");
    const { cancelar } = await import("@/lib/server/aprovacao/fila");
    const p = projetoDaFila(projeto as never, projeto.id);
    if (!p) return false;
    const r = await cancelar(p, linha.id, `CANCELADO pelo revisor de vídeo: ${falhas.join("; ").slice(0, 400)}`, "revisor de vídeo", depsDaFila(client, p));
    return r.ok;
  } catch (e) {
    console.warn(`[REVISOR DE VIDEO] não tirou da fila: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
}

export function modoDoRevisorDeVideo(projeto: Project): EstadoDaCapacidade {
  return resolverCapacidade("revisor_de_video", () => "off", projeto as never);
}

/** Depois de o Reel ficar pronto (no worker): abre a revisão. Falha nunca segura o Reel. */
export async function abrirRevisaoDoReel(
  projeto: Project,
  data: string,
  material: MaterialDaRevisaoDoReel,
  tarefas: TarefasStore,
  /** Onde a falha fica registrada (o worker grava em `platform_events`): log de contêiner ninguém lê. */
  aoFalhar?: (motivo: string) => Promise<void>,
): Promise<Tarefa | null> {
  if (modoDoRevisorDeVideo(projeto) === "off") return null;
  try {
    return await tarefas.abrir({
      projectId: projeto.id,
      editionDate: data,
      tipo: TIPO_DA_REVISAO_DO_REEL,
      chave: `${material.candidatoId}#revisor#${material.postId}`,
      instrucao: instrucaoDaRevisaoDoReel(material),
      material: material as unknown as Record<string, unknown>,
      esquema: ESQUEMA_DA_REVISAO_DO_REEL,
    });
  } catch (e) {
    const motivo = e instanceof Error ? e.message : String(e);
    console.warn(`[REVISOR DE VIDEO] Reel ${material.candidatoId}: a revisão não abriu (${motivo})`);
    await aoFalhar?.(motivo).catch(() => undefined);
    return null;
  }
}

/** A entrega da revisão: grava o veredito e o evento. Esquema errado volta para reparo. */
export async function entregarRevisaoDoReel(
  projeto: Project,
  tarefa: Tarefa,
  resultado: unknown,
  quem: string,
  client: SupabaseClient,
  tarefas: TarefasStore,
): Promise<Record<string, unknown>> {
  const material = tarefa.material as unknown as MaterialDaRevisaoDoReel;
  const lido = RevisaoDoReelSchema.safeParse(resultado);
  if (!lido.success) {
    const motivos = [`a resposta não cabe no esquema da revisão: ${lido.error.issues[0]?.message ?? ""}`];
    return { desfecho: "reparar", motivos, tarefa: await tarefas.pedirReparo(tarefa.id, resultado, motivos, quem) };
  }
  const falhas = julgarRevisaoDoReel(lido.data, material);
  await tarefas.entregar(tarefa.id, { revisao: lido.data, falhas }, quem);
  const modo = modoDoRevisorDeVideo(projeto);
  const { error } = await client.from("platform_events").insert({
    project_id: projeto.id,
    event_type: "revisor_de_video",
    payload: {
      modo,
      candidatoId: material.candidatoId,
      postId: material.postId,
      aprovado: falhas.length === 0,
      falhas,
      revisao: lido.data,
      pedido: { rosto: material.rosto ?? null, borrar: material.borrar ?? [] },
    },
  });
  if (error) console.warn(`[REVISOR DE VIDEO] evento não gravado: ${error.message}`);
  let retirado = false;
  if (modo === "enforce" && falhas.length > 0) retirado = await retirarDaFila(projeto, client, material.postId, falhas);
  return {
    desfecho: "revisado",
    aprovado: falhas.length === 0,
    falhas,
    nota:
      modo !== "enforce"
        ? "ensaio: o veredito foi registrado e nada foi segurado"
        : falhas.length === 0
          ? ""
          : retirado
            ? "o Reel saiu da fila: não chega ao dono"
            : "o Reel foi reprovado, mas não saiu da fila (veja platform_events)",
  };
}
