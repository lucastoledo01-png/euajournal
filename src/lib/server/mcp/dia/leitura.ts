import type { SupabaseClient } from "@supabase/supabase-js";
import type { Project } from "@/lib/server/projects";
import { resolverCapacidade, type EstadoDaCapacidade } from "@/lib/server/capacidades";
import { montarLegenda } from "@/lib/server/social/copy";
import type { CopyDoPost } from "@/lib/server/social/copy";
import {
  ESQUEMA_DA_LEITURA_FRIA,
  instrucaoDaLeituraFria,
  julgarLeitura,
  LeituraFriaSchema,
  postVisivel,
  reelVisivel,
  TIPO_DA_LEITURA_FRIA,
  type PecaVisivel,
  type VeredictoDaLeitura,
} from "../leitor-frio";
import type { Tarefa, TarefasStore } from "../tarefas-store";
import { anguloDasMetricas } from "../reels/tarefa";
import { planosSupabase } from "./plano-store";

/**
 * O leitor frio ligado ao dia (11/12/2026). Por ora só `dry_run`: a leitura é
 * aberta depois de a peça ficar pronta, e o veredito vai para
 * `platform_events` (`leitor_frio`). Nada é segurado. O `enforce` (devolver ao
 * texto o que o leitor não entendeu) só entra depois de o ensaio mostrar que o
 * "não" acerta.
 */

export function modoDoLeitorFrio(projeto: Project): EstadoDaCapacidade {
  return resolverCapacidade("leitor_frio", () => "off", projeto as never);
}

export type MaterialDaLeituraFria = {
  formato: PecaVisivel["formato"];
  peca: PecaVisivel;
  pergunta: string | null;
  storyId?: string;
  candidatoId?: string;
};

function perguntaDe(a: { pergunta?: string } | null | undefined): string | null {
  const p = a?.pergunta?.trim() ?? "";
  return !p || /^nenhuma\.?$/i.test(p) ? null : p;
}

async function abrir(projeto: Project, data: string, chave: string, material: MaterialDaLeituraFria, tarefas: TarefasStore): Promise<Tarefa> {
  return tarefas.abrir({
    projectId: projeto.id,
    editionDate: data,
    tipo: TIPO_DA_LEITURA_FRIA,
    chave,
    instrucao: instrucaoDaLeituraFria(material.peca, material.pergunta),
    material: material as unknown as Record<string, unknown>,
    esquema: ESQUEMA_DA_LEITURA_FRIA,
  });
}

/** A leitura que não abriu fica no banco (12/12/2026): log de contêiner ninguém lê. */
async function registrarFalha(client: SupabaseClient, projeto: Project, payload: Record<string, unknown>): Promise<void> {
  try {
    await client.from("platform_events").insert({ project_id: projeto.id, event_type: "leitor_frio_falhou", payload });
  } catch {
    // Sem banco, sobra o log.
  }
}

/** Depois de o post ficar pronto: a leitura fria da versão pronta. Falha nunca segura o post. */
export async function abrirLeituraDoPost(projeto: Project, data: string, storyId: string, client: SupabaseClient, tarefas: TarefasStore): Promise<void> {
  if (modoDoLeitorFrio(projeto) === "off") return;
  try {
    const escrita = (await tarefas.doDia(projeto.id, data)).find((t) => t.tipo === "escrever_post" && t.chave === storyId);
    const copy = (escrita?.resultado as { copy?: CopyDoPost } | null)?.copy;
    if (!escrita || !copy) return;
    const plano = await planosSupabase(client).doDia(projeto.id, data);
    const material: MaterialDaLeituraFria = {
      formato: "post",
      peca: postVisivel(copy as never, montarLegenda(copy)),
      pergunta: perguntaDe(plano.itens.angulos?.[storyId]),
      storyId,
    };
    await abrir(projeto, data, `${storyId}#leitor#${escrita.tentativas}`, material, tarefas);
  } catch (e) {
    const motivo = e instanceof Error ? e.message : String(e);
    console.warn(`[LEITOR FRIO] post ${storyId}: a leitura não abriu (${motivo})`);
    await registrarFalha(client, projeto, { storyId, motivo });
  }
}

/** Depois de o texto do Reel ser aceito: a leitura fria do que vai à tela. */
export async function abrirLeituraDoReel(
  projeto: Project,
  data: string,
  candidatoId: string,
  client: SupabaseClient,
  tarefas: TarefasStore,
): Promise<void> {
  if (modoDoLeitorFrio(projeto) === "off") return;
  try {
    const { data: linha } = await client.from("reels_candidatos").select("texto, metricas").eq("id", candidatoId).maybeSingle();
    const texto = (linha?.texto ?? null) as { manchete?: string; narracao?: { modo?: string; texto?: string }; legendas?: Array<{ texto: string }>; tarefaId?: string } | null;
    if (!texto?.manchete) return;
    const material: MaterialDaLeituraFria = {
      formato: "reel",
      peca: reelVisivel({ manchete: texto.manchete, narracao: texto.narracao ?? null, legendas: texto.legendas ?? [] }),
      pergunta: perguntaDe(anguloDasMetricas((linha?.metricas ?? {}) as Record<string, unknown>)),
      candidatoId,
    };
    await abrir(projeto, data, `${candidatoId}#leitor#${texto.tarefaId ?? "1"}`, material, tarefas);
  } catch (e) {
    const motivo = e instanceof Error ? e.message : String(e);
    console.warn(`[LEITOR FRIO] Reel ${candidatoId}: a leitura não abriu (${motivo})`);
    await registrarFalha(client, projeto, { candidatoId, motivo });
  }
}

/** A entrega da leitura: confere os trechos na peça, grava o veredito e o evento. Esquema errado volta para reparo. */
export async function entregarLeituraFria(
  projeto: Project,
  tarefa: Tarefa,
  resultado: unknown,
  quem: string,
  client: SupabaseClient,
  tarefas: TarefasStore,
): Promise<Record<string, unknown>> {
  const material = tarefa.material as unknown as MaterialDaLeituraFria;
  const lido = LeituraFriaSchema.safeParse(resultado);
  if (!lido.success) {
    const motivos = [`a resposta não cabe no esquema da leitura: ${lido.error.issues[0]?.message ?? ""}`];
    return { desfecho: "reparar", motivos, tarefa: await tarefas.pedirReparo(tarefa.id, resultado, motivos, quem) };
  }
  const veredicto: VeredictoDaLeitura = julgarLeitura(lido.data, material.peca, material.pergunta);
  await tarefas.entregar(tarefa.id, { leitura: lido.data, veredicto }, quem);
  const modo = modoDoLeitorFrio(projeto);
  await client
    .from("platform_events")
    .insert({
      project_id: projeto.id,
      event_type: "leitor_frio",
      payload: {
        modo,
        formato: material.formato,
        storyId: material.storyId ?? null,
        candidatoId: material.candidatoId ?? null,
        entendeu: veredicto.naoEntendeu.length === 0,
        naoEntendeu: veredicto.naoEntendeu,
        avisos: veredicto.avisos,
        capa: material.peca.partes[0]?.texto ?? "",
      },
    })
    .then(({ error }) => {
      if (error) console.warn(`[LEITOR FRIO] evento não gravado: ${error.message}`);
    });
  return {
    desfecho: "lido",
    entendeu: veredicto.naoEntendeu.length === 0,
    naoEntendeu: veredicto.naoEntendeu,
    avisos: veredicto.avisos,
    nota: modo === "enforce" ? "" : "ensaio: o veredito foi registrado e nada foi segurado",
  };
}
