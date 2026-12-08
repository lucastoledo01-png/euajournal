import type { CalibracaoDoAssunto } from "./assunto";

/**
 * A régua do avaliador do assunto: a taxa de abertura das campanhas do
 * Listmonk nos últimos 60 dias (08/12/2026).
 *
 * Só leitura: `GET /api/campaigns`. Nunca `PUT` em nada do Listmonk (ver "O
 * que não fazer" no CLAUDE.md). A credencial é a do projeto, pelo mesmo
 * `envDoListmonk` que o envio usa. Campanha com menos de 20 envios não conta,
 * porque a taxa de um e-mail de teste não diz nada. Falha devolve null e a
 * avaliação segue sem calibração, nunca com número inventado.
 */

const JANELA_DIAS = 60;
const MINIMO_DE_ENVIOS = 20;
const QUANTOS = 6;
const VALIDADE_MS = 6 * 3_600_000;

type Campanha = { subject?: string; status?: string; sent?: number; to_send?: number; views?: number; created_at?: string };

let cache: { em: number; projectId: string; valor: CalibracaoDoAssunto | null } | null = null;

/** Pura: os assuntos que mais e menos abriram. */
export function montarCalibracaoDoAssunto(campanhas: Campanha[], agoraMs: number): CalibracaoDoAssunto | null {
  const desde = agoraMs - JANELA_DIAS * 86_400_000;
  const linhas = campanhas
    .filter((c) => c.status === "finished" && c.subject && Date.parse(c.created_at ?? "") >= desde && (c.sent ?? 0) >= MINIMO_DE_ENVIOS)
    .map((c) => ({ assunto: String(c.subject), abertura: (c.views ?? 0) / (c.sent ?? 1) }))
    .sort((a, b) => b.abertura - a.abertura);
  if (linhas.length < 4) return null;
  const n = Math.min(QUANTOS, Math.floor(linhas.length / 2));
  return { melhores: linhas.slice(0, n), piores: linhas.slice(-n).reverse() };
}

export async function calibracaoDoAssunto(projectId: string, fetcher: typeof fetch = fetch): Promise<CalibracaoDoAssunto | null> {
  const agora = Date.now();
  if (cache && cache.projectId === projectId && agora - cache.em < VALIDADE_MS) return cache.valor;
  try {
    const [{ envDoListmonk }, { getListmonkConfig }] = await Promise.all([import("@/lib/server/credenciais-do-projeto"), import("@/lib/server/listmonk")]);
    const config = getListmonkConfig(await envDoListmonk(projectId));
    if (!config.enabled || config.mode !== "api") return null;
    const url = `${config.url}/api/campaigns?per_page=100&order_by=created_at&order=desc`;
    const user = config.user ?? "apiuser";
    // As mesmas formas de autenticação que o cliente do envio tenta, na mesma ordem.
    for (const auth of [`token ${user}:${config.token}`, `Basic ${Buffer.from(`${user}:${config.token}`).toString("base64")}`]) {
      const r = await fetcher(url, { headers: { Authorization: auth }, signal: AbortSignal.timeout(15_000) });
      if (r.status === 401 || r.status === 403) continue;
      const json = (await r.json().catch(() => ({}))) as { data?: { results?: Campanha[] } };
      if (!r.ok || !Array.isArray(json.data?.results)) throw new Error(`Listmonk ${r.status}`);
      const valor = montarCalibracaoDoAssunto(json.data.results, agora);
      cache = { em: agora, projectId, valor };
      return valor;
    }
    throw new Error("Listmonk recusou a credencial");
  } catch (e) {
    console.warn("[ASSUNTO] calibração indisponível:", e instanceof Error ? e.message : e);
    return null;
  }
}
