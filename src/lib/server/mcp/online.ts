import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { criarServidorMcp, RecusaDaPlataforma, type Backend, type NomeDaFerramenta } from "@/mcp/ferramentas";
import * as servico from "./servico";
import { depsDoReelNoMcp, produzirReel, reelsSugeridos, verReel } from "./reels/servico";
import { aguardar, complementarODia, fazerODia, pautaDoLink } from "./dia/servico";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";
import type { Resposta } from "./servico";
import type { AcessoDoMcp } from "./tokens";
import { buscarImagens, fotosDoAcervo, imagensDaPagina, trocarImagem, verImagem } from "./imagem";

/**
 * O MCP online (27/10/2026): o caminho do produto.
 *
 * O Claude do usuário, no Mac ou no Windows, conecta a `https://<site>/api/mcp`
 * com o token no cabeçalho `Authorization`, e não instala nada. As ferramentas
 * são as mesmas do servidor local (`@/mcp/ferramentas`); aqui elas chamam a
 * camada de serviço direto, sem ida e volta por HTTP.
 *
 * O transporte é o Streamable HTTP, SEM sessão: cada pedido monta o servidor,
 * responde e acaba. O contêiner web não guarda conversa, então o MCP funciona
 * igual com um processo ou com vários, e um deploy no meio não derruba
 * ninguém. As respostas saem em JSON, e não em fluxo: nenhuma ferramenta
 * manda notificação no meio do caminho.
 */

const CHAMADAS: Record<NomeDaFerramenta, (acesso: AcessoDoMcp, args: Record<string, unknown>) => Promise<Resposta>> = {
  estado_do_dia: (a, args) => servico.estadoDoDia(a, args),
  ver_fila: (a) => servico.verFila(a),
  pautas_disponiveis: (a, args) => servico.pautas(a, args),
  iniciar_post: (a, args) => servico.iniciar(a, args),
  proxima_tarefa: (a, args) => servico.proximaTarefa(a, args),
  entregar_tarefa: (a, args) => servico.entregar(a, args),
  montar_post: (a, args) => servico.montar(a, args),
  agendar_post: (a, args) => servico.agendar(a, args),
  reels_sugeridos: (a, args) => reelsSugeridos(a, args, depsDoReelNoMcp(getSupabaseAdminClient())),
  produzir_reel: (a, args) => produzirReel(a, args, depsDoReelNoMcp(getSupabaseAdminClient())),
  ver_reel: (a, args) => verReel(a, args, depsDoReelNoMcp(getSupabaseAdminClient())),
  fazer_o_dia: (a, args) => fazerODia(a, args, getSupabaseAdminClient()),
  aguardar: (a, args) => aguardar(a, args, getSupabaseAdminClient()),
  complementar_o_dia: (a, args) => complementarODia(a, args, getSupabaseAdminClient()),
  pauta_do_link: (a, args) => pautaDoLink(a, args, getSupabaseAdminClient()),
  buscar_imagens: (a, args) => buscarImagens(a, args),
  fotos_do_acervo: (a, args) => fotosDoAcervo(a, args),
  ver_imagem: (a, args) => verImagem(a, args),
  imagens_da_pagina: (a, args) => imagensDaPagina(a, args),
  trocar_imagem: (a, args) => trocarImagem(a, args),
  publicar_de_madrugada: (a, args) => servico.publicarDeMadrugada(a, args),
  narracao_dos_reels: (a, args) => servico.narracaoDosReels(a, args),
};

/** Acima disto, a chamada é registrada como lenta: o Claude do usuário costuma desistir perto de 60 s. */
export const CHAMADA_LENTA_MS = 20_000;

/**
 * Toda chamada que falha ou demora fica no banco (02/12/2026), em
 * `platform_events` do tipo `mcp_chamada`, com a ferramenta, o tempo e o
 * erro. A Bruna relatava "esgotou o tempo" e "erro de armazenamento", e o
 * porquê só existia no log do contêiner, que ninguém alcança.
 */
type RegistroDaChamada = { ferramenta: string; ms: number; erro: string | null; status: number | null; args: Record<string, unknown> };

function argsResumidos(args: Record<string, unknown>): Record<string, unknown> {
  const fora: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    if (k === "resultado") fora[k] = "(entrega)";
    else if (typeof v === "string") fora[k] = v.slice(0, 200);
    else if (typeof v === "number" || typeof v === "boolean" || v === null) fora[k] = v;
  }
  return fora;
}

async function registrarChamada(acesso: AcessoDoMcp, r: RegistroDaChamada): Promise<void> {
  const { error } = await getSupabaseAdminClient()
    .from("platform_events")
    .insert({ event_type: "mcp_chamada", project_id: acesso.projeto.id, payload: { ...r, quem: acesso.quem } });
  if (error) console.error("[MCP] registro da chamada falhou:", error.message);
}

export function backendDireto(
  acesso: AcessoDoMcp,
  chamadas = CHAMADAS,
  registrar: (acesso: AcessoDoMcp, r: RegistroDaChamada) => Promise<void> = registrarChamada,
): Backend {
  return async (nome, args) => {
    const inicio = Date.now();
    const anotar = (erro: string | null, status: number | null) => {
      const ms = Date.now() - inicio;
      if (erro === null && ms < CHAMADA_LENTA_MS) return;
      void registrar(acesso, { ferramenta: nome, ms, erro, status, args: argsResumidos(args) }).catch(() => undefined);
    };
    let r: Resposta;
    try {
      r = await chamadas[nome](acesso, args);
    } catch (e) {
      anotar(e instanceof Error ? e.message.slice(0, 2000) : String(e), null);
      throw e;
    }
    if (!r.ok) {
      anotar(r.error.slice(0, 2000), r.status);
      throw new RecusaDaPlataforma(r.status, r.error);
    }
    anotar(null, null);
    return r;
  };
}

/** Responde UM pedido MCP do Claude, já com o acesso conferido. */
export async function responderMcp(req: Request, backend: Backend): Promise<Response> {
  const transporte = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  const servidor = criarServidorMcp(backend);
  await servidor.connect(transporte);
  try {
    return await transporte.handleRequest(req);
  } finally {
    // Sem sessão, nada sobrevive ao pedido: o servidor fecha junto com a resposta.
    void servidor.close().catch(() => undefined);
  }
}
