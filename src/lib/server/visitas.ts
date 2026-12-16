/*
 * O contador próprio do portal (16/12/2026). O GA4 só vê quem aceita os
 * cookies, e em sete dias ele viu duas pessoas. Aqui toda página vista conta,
 * sem cookie, sem IP e sem o navegador da pessoa: o que se grava é o caminho,
 * de onde a visita veio (um nome desta lista ou o domínio) e se era celular.
 *
 * Visita é a página que não veio de outra página do próprio site.
 */
export const INTERNO = "interno";
export const DIRETO = "direto";

const ORIGENS: Array<[string, RegExp]> = [
  ["ChatGPT", /(^|\.)(chatgpt\.com|chat\.openai\.com)$/],
  ["Perplexity", /(^|\.)perplexity\.ai$/],
  ["Gemini", /(^|\.)gemini\.google\.com$/],
  ["Claude", /(^|\.)claude\.ai$/],
  ["Copilot", /(^|\.)copilot\.microsoft\.com$/],
  ["Instagram", /(^|\.)instagram\.com$/],
  ["Facebook", /(^|\.)(facebook\.com|fb\.com)$/],
  ["WhatsApp", /(^|\.)(whatsapp\.com|wa\.me)$/],
  ["X", /^(t\.co|x\.com|twitter\.com)$/],
  ["Google", /(^|\.)google\.[a-z.]+$/],
  ["Bing", /(^|\.)bing\.com$/],
];

export const ORIGENS_DE_IA = ["ChatGPT", "Perplexity", "Gemini", "Claude", "Copilot"];

const ROBO = /bot|crawl|spider|slurp|preview|headless|lighthouse|monitor|facebookexternalhit|curl|wget|python|node|axios|go-http/i;

export function ehRobo(userAgent: string | null): boolean {
  return !userAgent || ROBO.test(userAgent);
}

export function aparelho(userAgent: string | null): "celular" | "computador" {
  return /mobi|android|iphone|ipad/i.test(userAgent ?? "") ? "celular" : "computador";
}

function nomeDoHost(host: string): string | null {
  const h = host.toLowerCase().replace(/^www\./, "");
  return ORIGENS.find(([, r]) => r.test(h))?.[0] ?? (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(h) ? h.slice(0, 80) : null);
}

/**
 * De onde a visita veio. O `utm_source` vence o referenciador, porque o
 * aplicativo costuma apagar o segundo; e o navegador de dentro do Instagram se
 * identifica mesmo quando não manda nenhum dos dois.
 */
export function origemDaVisita(e: { referrer?: unknown; utm?: unknown; interno?: unknown; userAgent: string | null; hostDoSite: string }): string {
  if (e.interno === true) return INTERNO;
  let host = "";
  try {
    host = typeof e.referrer === "string" ? new URL(e.referrer).hostname.toLowerCase() : "";
  } catch {
    host = "";
  }
  const semWww = (h: string) => h.toLowerCase().replace(/^www\./, "");
  if (host && semWww(host) === semWww(e.hostDoSite.split(":")[0])) return INTERNO;
  const utm = typeof e.utm === "string" ? e.utm.trim().toLowerCase() : "";
  if (utm) {
    const conhecida = ORIGENS.find(([n]) => n.toLowerCase() === utm || (n === "Instagram" && utm === "ig"));
    const nome = conhecida?.[0] ?? nomeDoHost(utm);
    if (nome) return nome;
    if (/^[a-z0-9_-]{2,40}$/.test(utm)) return utm;
  }
  if (host) return nomeDoHost(host) ?? DIRETO;
  return /instagram/i.test(e.userAgent ?? "") ? "Instagram" : DIRETO;
}

export type LinhaDeVisita = { path: string; referrer: string | null; user_agent: string | null; created_at: string };

export type ResumoDasVisitas = {
  paginas: number;
  visitas: number;
  deIa: number;
  noCelular: number;
  origens: Array<{ nome: string; visitas: number }>;
  maisLidas: Array<{ caminho: string; vistas: number }>;
  porDia: Array<{ dia: string; visitas: number }>;
};

function contar(nomes: string[]): Array<[string, number]> {
  const m = new Map<string, number>();
  for (const n of nomes) m.set(n, (m.get(n) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function resumirVisitas(linhas: LinhaDeVisita[], fuso: string): ResumoDasVisitas {
  const visitas = linhas.filter((l) => l.referrer !== INTERNO);
  const dia = new Intl.DateTimeFormat("en-CA", { timeZone: fuso });
  const origens = contar(visitas.map((l) => l.referrer || DIRETO));
  return {
    paginas: linhas.length,
    visitas: visitas.length,
    deIa: visitas.filter((l) => ORIGENS_DE_IA.includes(l.referrer ?? "")).length,
    noCelular: visitas.filter((l) => l.user_agent === "celular").length,
    origens: origens.slice(0, 12).map(([nome, n]) => ({ nome, visitas: n })),
    maisLidas: contar(linhas.map((l) => l.path)).slice(0, 15).map(([caminho, vistas]) => ({ caminho, vistas })),
    porDia: contar(visitas.map((l) => dia.format(new Date(l.created_at))))
      .map(([d, n]) => ({ dia: d, visitas: n }))
      .sort((a, b) => b.dia.localeCompare(a.dia)),
  };
}
