import { restricaoExplicita, tamanhoServe } from "@/lib/server/visual/direitos";

/*
 * Os quatro níveis da foto (03/12/2026, decisão do dono):
 *
 *   1. o coletor no computador de quem produz o dia, lendo a fila das pautas
 *      aprovadas no Acervo Worker;
 *   2. o banco do worker (o catálogo), exato e de reserva;
 *   3. o Apify, pago e raro, chamado na hora;
 *   4. o Commons e os bancos oficiais, pela busca de sempre da plataforma.
 *
 * Quem decide a descida é o Claude, na tarefa da foto, lendo o estado de cada
 * nível. Não há prazo nem relógio: o coletor relata `captcha`, `bloqueado` ou
 * `sem_resultado`, ou some (sem sinal há mais de 120 s), e o Claude desce.
 *
 * Este módulo é o cliente do worker. O worker só escuta na rede interna do
 * EasyPanel; o token dele nunca sai do servidor web.
 */

/** O nome com que o próprio servidor lê a fila quando o computador está desligado (`fotos-online.ts`). */
export const NOME_DO_SERVIDOR = "servidor (fotos livres)";

export type RegistroDoWorker = {
  hash_url: string;
  caminho_relativo?: string;
  pauta: string;
  titulo_materia?: string;
  legenda_completa?: string;
  credito?: string;
  url_materia: string;
  data_coleta: string;
  largura: number;
  altura: number;
  /** De onde o coletor tirou a foto ("reuters", "ap"...). */
  fonte?: string;
};

export type EstadoDosNiveis = {
  termo: string;
  nivel1_coletor: {
    online: boolean;
    visto?: string;
    nome?: string;
    segundos_desde_o_ultimo_sinal?: number;
    pauta?: { estado: string; fotos: number; motivo: string | null; atualizada: string } | null;
  };
  nivel2_banco: { exatas: number; reserva: number; mais_recente: string | null };
  nivel3_apify: { configurado: boolean; gasto_hoje: number; teto: number; disponivel: boolean };
};

/** `status` é o do worker; ausente quando ele nem respondeu. */
type Chamada = { ok: true; corpo: unknown } | { ok: false; motivo: string; status?: number };

export function workerConfigurado(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.ACERVO_WORKER_URL && env.ACERVO_API_TOKEN);
}

export async function chamarWorker(
  caminho: string,
  opcoes: { metodo?: "GET" | "POST"; corpo?: unknown; prazoMs?: number; coletor?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<Chamada> {
  const env = opcoes.env ?? process.env;
  const base = env.ACERVO_WORKER_URL?.replace(/\/$/, "");
  const token = env.ACERVO_API_TOKEN;
  if (!base || !token) return { ok: false, motivo: "ACERVO_WORKER_URL ou ACERVO_API_TOKEN ausente no serviço web" };
  try {
    const r = await fetch(`${base}${caminho}`, {
      method: opcoes.metodo ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(opcoes.corpo !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(opcoes.coletor ? { "X-Coletor": opcoes.coletor.slice(0, 80) } : {}),
      },
      ...(opcoes.corpo !== undefined ? { body: JSON.stringify(opcoes.corpo) } : {}),
      signal: AbortSignal.timeout(opcoes.prazoMs ?? 10_000),
      cache: "no-store",
    });
    const texto = await r.text();
    let corpo: unknown = texto;
    try {
      corpo = JSON.parse(texto);
    } catch {
      /* corpo que não é JSON segue como texto */
    }
    if (!r.ok) return { ok: false, motivo: `worker respondeu ${r.status}: ${String(texto).slice(0, 200)}`, status: r.status };
    return { ok: true, corpo };
  } catch (erro) {
    return { ok: false, motivo: `worker inalcançável: ${(erro as Error).name}: ${(erro as Error).message}` };
  }
}

/** Nível 1: põe as pautas aprovadas na fila do coletor. Termo vazio sai. */
export async function enfileirarNoWorker(
  termos: Array<{ termo: string; storyId: string }>,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ ok: true; novos: number } | { ok: false; motivo: string }> {
  const lista = termos.filter((t) => t.termo.trim()).map((t) => ({ termo: t.termo.trim(), story_id: t.storyId }));
  if (!lista.length) return { ok: true, novos: 0 };
  const r = await chamarWorker("/fila", { metodo: "POST", corpo: { termos: lista }, env });
  if (!r.ok) return r;
  return { ok: true, novos: Number((r.corpo as { novos?: number })?.novos ?? 0) };
}

export async function niveisDoWorker(termo: string, env: NodeJS.ProcessEnv = process.env): Promise<EstadoDosNiveis | { erro: string }> {
  const r = await chamarWorker(`/niveis?termo=${encodeURIComponent(termo)}`, { env, prazoMs: 5_000 });
  return r.ok ? (r.corpo as EstadoDosNiveis) : { erro: r.motivo };
}

/** Quanto a foto espera o coletor, no máximo, desde a última notícia da pauta. */
export const ESPERA_MAXIMA_DO_COLETOR_MS = 30 * 60_000;

/**
 * O coletor ligado ainda está trazendo a foto desta pauta: pendente ou
 * coletando, com notícia nos últimos 30 minutos. Erro, coletor desligado ou
 * estado final (ok, sem resultado, captcha, bloqueado, erro) não seguram.
 */
export function coletorAindaBuscando(n: EstadoDosNiveis | { erro: string } | null, agora: Date = new Date()): boolean {
  if (!n || "erro" in n) return false;
  const c = n.nivel1_coletor;
  if (!c?.online || !c.pauta) return false;
  if (c.pauta.estado !== "pendente" && c.pauta.estado !== "coletando") return false;
  const desde = Date.parse(c.pauta.atualizada);
  return Number.isFinite(desde) && agora.getTime() - desde < ESPERA_MAXIMA_DO_COLETOR_MS;
}

/** Nível 2: as fotos do banco para o termo, as exatas primeiro e depois as de reserva. */
export async function bancoDoWorker(
  termo: string,
  excluir: string[] = [],
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ ok: true; imagens: RegistroDoWorker[]; reserva: boolean } | { ok: false; motivo: string }> {
  const r = await chamarWorker("/search", { metodo: "POST", corpo: { query: termo, exclude: excluir }, env });
  if (!r.ok) return r;
  const c = r.corpo as { images?: RegistroDoWorker[]; reserva?: boolean };
  return { ok: true, imagens: c.images ?? [], reserva: Boolean(c.reserva) };
}

/** Nível 3: o Apify, pago, chamado agora. Grava no banco e devolve as fotos. */
export async function apifyNoWorker(
  termo: string,
  quantos: number,
  env: NodeJS.ProcessEnv = process.env,
): Promise<{ ok: true; imagens: RegistroDoWorker[]; gastoHoje: number; teto: number } | { ok: false; motivo: string }> {
  const r = await chamarWorker("/apify", { metodo: "POST", corpo: { termo, quantos }, prazoMs: 280_000, env });
  if (!r.ok) return r;
  const c = r.corpo as { ok?: boolean; motivo?: string; imagens?: RegistroDoWorker[]; gasto_hoje?: number; teto?: number };
  if (!c.ok) return { ok: false, motivo: c.motivo ?? "o Apify não devolveu nada" };
  return { ok: true, imagens: c.imagens ?? [], gastoHoje: c.gasto_hoje ?? 0, teto: c.teto ?? 0 };
}

/** A foto serve para publicar: id válido, página da matéria, tamanho mínimo e nenhuma proibição escrita pela fonte. */
export function registroPublicavel(r: RegistroDoWorker): boolean {
  return /^[a-f0-9]{16}$/.test(r.hash_url) && Boolean(r.url_materia) && tamanhoServe(r.largura, r.altura) && !restricaoExplicita(r.legenda_completa, r.credito);
}

/** O texto que a tarefa da foto mostra ao Claude, e a regra da descida. */
export function textoDosNiveis(termo: string, estado: EstadoDosNiveis | { erro: string } | null): string {
  if (!estado) return "";
  if ("erro" in estado) {
    return (
      `OS QUATRO NÍVEIS DA FOTO (termo "${termo}"): o Acervo Worker não respondeu (${estado.erro}). ` +
      "Siga pelas candidatas acima e pelo nível 4 (buscar_imagens, web).\n\n"
    );
  }
  const c = estado.nivel1_coletor;
  const p = c.pauta;
  const coletor = !c.online
    ? `OFFLINE${c.segundos_desde_o_ultimo_sinal !== undefined ? ` (último sinal há ${c.segundos_desde_o_ultimo_sinal} s)` : " (nunca deu sinal)"}`
    : c.nome === NOME_DO_SERVIDOR
      ? "DESLIGADO; o servidor atende a fila com foto livre (Commons e bancos oficiais), e foto nova da Reuters não chega"
      : `online (${c.nome ?? "coletor"})`;
  const pauta = p ? `pauta ${p.estado}${p.fotos ? `, ${p.fotos} foto(s)` : ""}${p.motivo ? `, motivo: ${p.motivo}` : ""}` : "pauta fora da fila";
  const b = estado.nivel2_banco;
  const a = estado.nivel3_apify;
  return (
    `OS QUATRO NÍVEIS DA FOTO (termo "${termo}"):\n` +
    `1. Coletor no computador: ${coletor}; ${pauta}.\n` +
    `2. Banco: ${b.exatas} foto(s) da pauta, ${b.reserva} de reserva${b.mais_recente ? `, a mais recente de ${b.mais_recente.slice(0, 10)}` : ""}.\n` +
    `3. Apify: ${a.configurado ? `${a.gasto_hoje} de ${a.teto} itens usados hoje${a.disponivel ? "" : ", ESGOTADO"}` : "não configurado"}.\n` +
    "4. Commons, bancos oficiais e web: buscar_imagens, imagens_da_pagina e a sua busca.\n" +
    "VOCÊ DECIDE A DESCIDA, sem esperar prazo: use fotos_do_acervo com nivel \"estado\" para reler. " +
    "Coletor online com a pauta pendente ou coletando: as fotos estão a caminho; releia o estado antes de descer. " +
    "Coletor offline, ou a pauta em captcha, bloqueado, sem_resultado ou erro: o nível 1 falhou, desça. " +
    "Nível 2: fotos_do_acervo com nivel \"banco\". Banco sem foto que sirva: nivel \"apify\" (pago, uma chamada por pauta, só quando o banco falhou). " +
    "Apify sem foto ou esgotado: nível 4. Foto do acervo entra na entrega com imagem_id. " +
    // 07/12/2026: a Reuters quase não tem político brasileiro; a Câmara e o Senado têm foto nova e licenciada.
    "Político ou autoridade do Brasil: a foto da Câmara ou do Senado nas candidatas (banco_oficial) vale como o nível 2; com ela servindo, não espere o coletor nem chame o Apify.\n\n"
  );
}

/**
 * O status que a rota pública devolve quando o worker recusa: o 4xx dele passa
 * adiante (pedido errado é do coletor, não do worker), e o resto vira 502.
 */
export function statusDaRecusa(r: { status?: number }): number {
  return r.status && r.status >= 400 && r.status < 500 ? r.status : 502;
}
