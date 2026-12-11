import type { SupabaseClient } from "@supabase/supabase-js";
import { depsDaFila } from "@/lib/server/aprovacao/integracao";
import { modoDaFila } from "@/lib/server/aprovacao/modo";
import { visaoDaFila } from "@/lib/server/aprovacao/painel";
import { comoProjetoDaFila } from "@/lib/server/aprovacao/rotas";
import { projectToday } from "@/lib/server/projects";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";
import { linkDoPainel, pecasDaFila, resumoDoDia } from "./dia";
import { agendarPost, montarPost, type FormatoDaPeca, type PedidoDoPost } from "./post/agendar";
import { formatoDoPost, planosSupabase, postsDoPlano } from "./dia/plano-store";
import { depsDoPost, projetoDaFonte } from "./post/deps";
import { entregarTarefaDoPost, iniciarPost } from "./post/fluxo";
import { pautasDisponiveis } from "./post/material";
import { ehTipoDeTarefa, tarefasSupabase } from "./tarefas-store";
import { entregarDoDia, proximoSeHouverDia, tarefaParaOClaude } from "./dia/servico";
import type { AcessoDoMcp } from "./tokens";

/**
 * O que cada ferramenta do MCP faz, num lugar só (27/10/2026).
 *
 * As ferramentas chegam por dois caminhos: as rotas `/api/mcp/<ferramenta>`,
 * que o servidor local (stdio) chama por HTTP, e o MCP online em `/api/mcp`,
 * que o Claude do usuário acessa direto, de Mac ou Windows, sem instalar nada.
 * Os dois chamam estas funções, então a regra é uma só.
 *
 * Toda função recebe o acesso já conferido (`requireTokenDoMcp`) e devolve o
 * corpo da resposta: `{ ok: true, ... }` ou `{ ok: false, error, status }`.
 * Nenhuma aprova, reprova ou cancela peça: isso é só do painel.
 */

export type Resposta = { ok: true; [chave: string]: unknown } | { ok: false; error: string; status: number };

function recusa(status: number, error: string): Resposta {
  return { ok: false, error, status };
}

function dataOuHoje(data: unknown, acesso: AcessoDoMcp): string | null {
  if (data === undefined || data === null || data === "") return projectToday(acesso.projeto);
  return typeof data === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data) ? data : null;
}

function pedidoDePost(args: Record<string, unknown>, acesso: AcessoDoMcp): { storyId: string; data: string } | null {
  const storyId = typeof args.story_id === "string" ? args.story_id.trim() : "";
  const data = dataOuHoje(args.data, acesso);
  return storyId && data ? { storyId, data } : null;
}

const DATA_INVALIDA = "data inválida: use AAAA-MM-DD";
const POST_INVALIDO = "informe story_id e, se quiser, data (AAAA-MM-DD)";

export async function estadoDoDia(acesso: AcessoDoMcp, args: { data?: unknown }, client: SupabaseClient = getSupabaseAdminClient()): Promise<Resposta> {
  const data = dataOuHoje(args.data, acesso);
  if (!data) return recusa(400, DATA_INVALIDA);
  const p = comoProjetoDaFila(acesso.projeto);
  const [visao, tarefas] = await Promise.all([
    visaoDaFila(p, depsDaFila(client, p)),
    tarefasSupabase(client).doDia(acesso.projeto.id, data),
  ]);
  return {
    ok: true,
    projeto: { slug: acesso.projeto.slug, nome: acesso.projeto.name },
    ...resumoDoDia({ data, modoDaFila: modoDaFila(p), fila: visao.fila, tarefas }),
  };
}

export async function verFila(acesso: AcessoDoMcp, client: SupabaseClient = getSupabaseAdminClient()): Promise<Resposta> {
  const p = comoProjetoDaFila(acesso.projeto);
  const visao = await visaoDaFila(p, depsDaFila(client, p));
  return { ok: true, modo: visao.modo, painel: linkDoPainel(acesso.projeto.slug), pecas: pecasDaFila(visao.fila, acesso.projeto.slug) };
}

/**
 * As pautas com pacote factual e foto. No passo 2 do plano elas vêm dos posts
 * que a esteira produziu (`settings.mcp.pautas_de`), só lidas. A janela é de
 * 30 dias, de 1 a 60: os posts feitos à mão não guardam o pacote factual, e
 * numa semana só deles a janela curta voltava vazia.
 */
export async function pautas(acesso: AcessoDoMcp, args: { dias?: unknown }, client: SupabaseClient = getSupabaseAdminClient()): Promise<Resposta> {
  const fonte = await projetoDaFonte(acesso.projeto);
  if (!fonte) return recusa(404, "o projeto de pautas declarado não existe");
  // Dois dias por padrão (29/10/2026): com 30, o Claude oferecia pauta de semanas atrás como se fosse do dia.
  const pedidos = Number(args.dias ?? 2);
  const dias = Number.isFinite(pedidos) ? Math.min(60, Math.max(1, Math.round(pedidos))) : 2;
  const desdeIso = new Date(Date.now() - dias * 24 * 60 * 60 * 1000).toISOString();
  const lista = await pautasDisponiveis(client, { projectIdDaFonte: fonte.id, projectIdDoClaude: acesso.projeto.id, desdeIso });
  return { ok: true, fonte: fonte.slug, dias, pautas: lista };
}

export async function iniciar(acesso: AcessoDoMcp, args: Record<string, unknown>, client: SupabaseClient = getSupabaseAdminClient()): Promise<Resposta> {
  const pedido = pedidoDePost(args, acesso);
  if (!pedido) return recusa(400, POST_INVALIDO);
  const r = await iniciarPost(acesso.projeto, pedido, depsDoPost(client));
  return r.ok ? { ok: true, tarefa: r.tarefa } : recusa(422, r.error);
}

export async function proximaTarefa(acesso: AcessoDoMcp, args: { tipo?: unknown }, client: SupabaseClient = getSupabaseAdminClient()): Promise<Resposta> {
  const tipo = args.tipo;
  if (tipo !== undefined && tipo !== null && tipo !== "" && !ehTipoDeTarefa(tipo)) {
    return recusa(400, `tipo de tarefa desconhecido: ${String(tipo)}`);
  }
  const tarefa = await tarefasSupabase(client).proxima(acesso.projeto.id, ehTipoDeTarefa(tipo) ? tipo : undefined);
  if (!tarefa) return { ok: true, tarefa: null };
  // A foto vai como imagem, e o material pesado fica na plataforma (29/10/2026).
  const { tarefa: compacta, imagens } = await tarefaParaOClaude(tarefa);
  return { ok: true, tarefa: compacta, imagens };
}

export async function entregar(acesso: AcessoDoMcp, args: { id?: unknown; resultado?: unknown }, client: SupabaseClient = getSupabaseAdminClient()): Promise<Resposta> {
  const id = typeof args.id === "string" ? args.id : "";
  if (!id || args.resultado === undefined) return recusa(400, "informe id e resultado");
  const tarefas = tarefasSupabase(client);
  const tarefa = await tarefas.porId(id);
  if (tarefa && tarefa.projectId !== acesso.projeto.id) return recusa(422, "tarefa não encontrada neste projeto");
  /*
   * Entrega repetida não é erro (02/12/2026). Quando a resposta demora, o
   * Claude reenvia; se a primeira já tinha sido gravada, a segunda era
   * recusada e parecia que a plataforma não gravava nada. Agora ela confirma
   * que estava registrada e devolve o próximo passo.
   */
  if (tarefa && tarefa.estado === "entregue") {
    const proximo = await proximoSeHouverDia(acesso, tarefa.editionDate, client, tarefa).catch(() => null);
    return {
      ok: true,
      ja_registrada: true,
      nota: "esta entrega já estava registrada (provavelmente da tentativa anterior): não reenvie, siga o próximo passo",
      ...(proximo ? { proximo } : {}),
    };
  }
  if (tarefa && tarefa.estado === "cancelada") {
    return recusa(
      422,
      `esta tarefa foi encerrada (${tarefa.motivos.slice(-1)[0] ?? "sem motivo"}): não reenvie; chame fazer_o_dia (ou estado_do_dia) para o passo atual`,
    );
  }
  if (tarefa && tarefa.tipo !== "escrever_post" && tarefa.tipo !== "auditar_post" && tarefa.tipo !== "avaliar_manchete") {
    // As tarefas do dia (29/10/2026): triagem, plano, fotos, pacotes, matéria, newsletter e Reel.
    const r = await entregarDoDia(acesso, tarefa, args.resultado, client);
    if (r) return r;
    return recusa(422, `a entrega de "${tarefa.tipo}" ainda não existe`);
  }
  const r = await entregarTarefaDoPost(acesso.projeto, { id, resultado: args.resultado, quem: acesso.quem }, depsDoPost(client));
  if (!r.ok) return recusa(422, r.error);
  // O leitor frio lê o post pronto (11/12/2026); em ensaio, nada é segurado.
  if (r.desfecho === "pronto" && tarefa) {
    const { abrirLeituraDoPost } = await import("./dia/leitura");
    await abrirLeituraDoPost(acesso.projeto, tarefa.editionDate, r.storyId, client, tarefasSupabase(client));
  }
  const proximo = tarefa ? await proximoSeHouverDia(acesso, tarefa.editionDate, client, tarefa) : null;
  /*
   * A tarefa seguinte já vai em `proximo`, compacta. Devolver também a
   * `tarefa` crua do fluxo mandava a mesma instrução duas vezes, e a resposta
   * passava de 100 KB (08/12/2026).
   */
  if (proximo && "tarefa" in r) {
    const { tarefa: _repetida, ...semTarefa } = r;
    return { ...semTarefa, proximo };
  }
  return { ...r, ...(proximo ? { proximo } : {}) };
}

/**
 * O formato e o foco do post avulso (09/11/2026). Sem `formato`, vale o do
 * plano aprovado; fora do plano, o Reel de foto, que é o padrão desde 30/10.
 * Desde 02/12/2026 o padrão fora do plano era o carrossel (benchmark do Not
 * Journal); desde 09/12/2026 é o Reel, que é o mesmo carrossel montado como
 * vídeo sem música. O que não fecha cai no Reel de foto em `agendar.ts`.
 */
async function pedidoDeMontagem(args: Record<string, unknown>, acesso: AcessoDoMcp, client: SupabaseClient): Promise<PedidoDoPost | null> {
  const base = pedidoDePost(args, acesso);
  if (!base) return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : undefined);
  const focoBruto = (args.foco ?? null) as { x?: unknown; y?: unknown } | null;
  const foco = focoBruto && typeof focoBruto === "object" ? { x: num(focoBruto.x), y: num(focoBruto.y) } : undefined;
  let formato: FormatoDaPeca;
  if (args.formato === "reel" || args.formato === "estatico" || args.formato === "carrossel") formato = args.formato;
  else {
    const plano = await planosSupabase(client).doDia(acesso.projeto.id, base.data);
    formato = postsDoPlano(plano.itens).includes(base.storyId) ? formatoDoPost(plano.itens, base.storyId) : "carrossel";
  }
  return { ...base, formato, ...(foco && (foco.x !== undefined || foco.y !== undefined) ? { foco } : {}) };
}

export async function montar(acesso: AcessoDoMcp, args: Record<string, unknown>, client: SupabaseClient = getSupabaseAdminClient()): Promise<Resposta> {
  const pedido = await pedidoDeMontagem(args, acesso, client);
  if (!pedido) return recusa(400, POST_INVALIDO);
  const r = await montarPost(acesso.projeto, pedido, depsDoPost(client));
  if (!r.ok) return recusa(422, r.error);
  return {
    ok: true,
    formato: r.formato,
    manchete: r.manchete,
    legenda: r.legenda,
    ...(r.formato === "reel"
      ? { nota: `${r.nota ? `${r.nota}. ` : ""}O carrossel não fechou e saiu como Reel de foto: a imagem é o primeiro quadro do vídeo de 10 s, sem música. Rosto cortado? Agende com foco {x, y} onde está o rosto.` }
      : r.nota
        ? { nota: r.nota }
        : {}),
    ...(r.telas?.length ? { telas: r.telas.map((t) => ({ mime: "image/jpeg", base64: t.toString("base64") })) } : {}),
    imagem: { mime: "image/jpeg", base64: r.png.toString("base64") },
  };
}

export async function agendar(acesso: AcessoDoMcp, args: Record<string, unknown>, client: SupabaseClient = getSupabaseAdminClient()): Promise<Resposta> {
  const pedido = await pedidoDeMontagem(args, acesso, client);
  if (!pedido) return recusa(400, POST_INVALIDO);
  const r = await agendarPost(acesso.projeto, pedido, depsDoPost(client));
  if (!r.ok) return recusa(422, r.error);
  const { quadro, ...resto } = r;
  return {
    ...resto,
    painel: linkDoPainel(acesso.projeto.slug),
    aguardando: "aprovação no painel",
    ...(quadro ? { imagens: [{ mime: "image/jpeg", base64: quadro.toString("base64") }] } : {}),
  };
}


/**
 * O dono forçou no chat que o post entre agora ou de madrugada (09/12/2026).
 * Sem isso, a liberação empurra o que cai entre 22:30 e 06:15 para a manhã.
 * Post ainda não liberado: a liberação respeita a marca depois da aprovação.
 * Post já agendado: sai no próximo giro do worker.
 */
export async function publicarDeMadrugada(
  acesso: AcessoDoMcp,
  args: { aprovacao_id?: unknown },
  client: SupabaseClient = getSupabaseAdminClient(),
): Promise<Resposta> {
  const id = typeof args.aprovacao_id === "string" ? args.aprovacao_id.trim() : "";
  if (!id) return recusa(400, "informe aprovacao_id (de ver_fila)");
  const projeto = comoProjetoDaFila(acesso.projeto);
  const a = await depsDaFila(client, projeto).store.porId(id);
  if (!a || a.projectId !== acesso.projeto.id) return recusa(404, "a peça não está na fila deste projeto");
  if (a.ramo !== "post") return recusa(422, "só post do Instagram tem horário de madrugada");
  const { data: post, error } = await client
    .from("social_posts")
    .select("id, status, scheduled_at, content_json")
    .eq("id", a.pecaId)
    .eq("project_id", acesso.projeto.id)
    .maybeSingle();
  if (error || !post) return recusa(404, `o post não foi lido: ${error?.message ?? "não existe"}`);
  if (post.status === "published") return recusa(409, "o post já foi publicado");
  const agora = new Date();
  const jaLiberado = Boolean(a.liberadoEm) && post.status === "scheduled";
  const { error: erro } = await client
    .from("social_posts")
    .update({
      content_json: { ...((post.content_json ?? {}) as Record<string, unknown>), publicar_de_madrugada: true },
      ...(jaLiberado ? { scheduled_at: agora.toISOString() } : {}),
      updated_at: agora.toISOString(),
    })
    .eq("id", post.id)
    .eq("project_id", acesso.projeto.id)
    .neq("status", "published");
  if (erro) return recusa(500, `a marca não foi gravada: ${erro.message}`);
  return {
    ok: true,
    aprovacao_id: id,
    situacao: jaLiberado
      ? "o post já estava agendado e sai no próximo giro do worker, mesmo de madrugada"
      : "marcado: depois que o dono aprovar no painel, o post sai no horário dele mesmo de madrugada, sem ir para a manhã",
  };
}

/**
 * `narracao_dos_reels` (11/12/2026, pedido do dono: "Claude, vamos desligar a
 * narração"). Liga ou desliga a voz dos Reels do projeto em
 * `settings.reels.narracao`, mexendo só nessa chave. Vale para o próximo Reel
 * que abrir a tarefa de texto e para todo render a partir de agora.
 */
export async function narracaoDosReels(
  acesso: AcessoDoMcp,
  args: { ligada?: unknown },
  client: SupabaseClient = getSupabaseAdminClient(),
): Promise<Resposta> {
  if (typeof args.ligada !== "boolean") return recusa(400, "informe ligada: true para ligar a narração, false para desligar");
  const { data, error } = await client.from("projects").select("settings").eq("id", acesso.projeto.id).maybeSingle();
  if (error || !data) return recusa(500, `o projeto não foi lido: ${error?.message ?? "não existe"}`);
  const settings = (data.settings ?? {}) as Record<string, unknown>;
  const reels = (settings.reels ?? {}) as Record<string, unknown>;
  const { error: erro } = await client
    .from("projects")
    .update({ settings: { ...settings, reels: { ...reels, narracao: args.ligada } }, updated_at: new Date().toISOString() })
    .eq("id", acesso.projeto.id);
  if (erro) return recusa(500, `a chave não foi gravada: ${erro.message}`);
  return {
    ok: true,
    narracao: args.ligada ? "ligada" : "desligada",
    efeito: args.ligada
      ? "os próximos Reels voltam a oferecer a narração (gancho ou narrado), quando o vídeo pedir"
      : "os próximos Reels saem sem voz: a manchete na tela segura o Reel sozinha. Reel que já tem texto com narração sai sem a voz.",
  };
}
