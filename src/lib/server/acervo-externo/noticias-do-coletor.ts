import { gerarStoryId } from "../editorial/history";
import type { CandidataParaGravar } from "../editorial/candidatos-store";

/**
 * As notícias que o coletor do computador traz (07/12/2026).
 *
 * A Reuters recusa o servidor (401 nos sitemaps, sem RSS) e é a fonte que o
 * dono quer na frente de todas. O coletor local, que já abre a Reuters no
 * Chrome de quem produz o dia para buscar fotos, passa a ler também as
 * seções de EUA, negócios e mercados e a mandar título, resumo e texto para
 * cá. Elas entram como `collected` na mesma tabela que a triagem lê, com o
 * texto junto, porque o pacote factual não consegue abrir a matéria daqui.
 */

export const HOSTS_DO_COLETOR = ["reuters.com"];
export const TETO_DE_ITENS = 60;
export const TETO_DO_TEXTO = 20_000;
/** A janela da pauta é de 24 horas; a folga cobre fuso e relógio do computador. */
export const JANELA_HORAS = 30;

export type ItemDoColetor = {
  url?: unknown;
  title?: unknown;
  summary?: unknown;
  published_at?: unknown;
  texto?: unknown;
};

export type ResultadoDaLeitura = {
  linhas: CandidataParaGravar[];
  recusadas: Array<{ url: string; motivo: string }>;
};

function texto(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function hostDoColetor(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:") return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    return HOSTS_DO_COLETOR.find((h) => host === h || host.endsWith(`.${h}`)) ?? null;
  } catch {
    return null;
  }
}

function semConsulta(url: string): string {
  const u = new URL(url);
  u.search = "";
  u.hash = "";
  return u.toString();
}

export function lerNoticiasDoColetor(itens: unknown, agora = new Date()): ResultadoDaLeitura {
  const linhas: CandidataParaGravar[] = [];
  const recusadas: ResultadoDaLeitura["recusadas"] = [];
  if (!Array.isArray(itens)) return { linhas, recusadas: [{ url: "", motivo: "itens não é lista" }] };

  const vistas = new Set<string>();
  for (const bruto of itens.slice(0, TETO_DE_ITENS) as ItemDoColetor[]) {
    const urlBruta = texto(bruto?.url);
    const dominio = hostDoColetor(urlBruta);
    if (!dominio) {
      recusadas.push({ url: urlBruta, motivo: "host fora da lista" });
      continue;
    }
    const url = semConsulta(urlBruta);
    if (vistas.has(url)) continue;
    vistas.add(url);

    const titulo = texto(bruto.title);
    if (titulo.length < 10) {
      recusadas.push({ url, motivo: "sem título" });
      continue;
    }

    const quando = new Date(texto(bruto.published_at));
    if (Number.isNaN(quando.getTime())) {
      recusadas.push({ url, motivo: "sem data" });
      continue;
    }
    const horas = (agora.getTime() - quando.getTime()) / 3_600_000;
    if (horas > JANELA_HORAS || horas < -2) {
      recusadas.push({ url, motivo: "fora da janela de 24 horas" });
      continue;
    }

    const corpo = texto(bruto.texto).slice(0, TETO_DO_TEXTO);
    linhas.push({
      storyId: gerarStoryId({ url, titulo }),
      url,
      sourceDomain: dominio,
      title: titulo,
      summary: texto(bruto.summary),
      publishedAt: quando.toISOString(),
      status: "collected",
      metadata: { origem: "coletor_reuters", fonte: "Reuters", ...(corpo ? { texto_da_fonte: corpo } : {}) },
    });
  }
  return { linhas, recusadas };
}

/** O texto que o coletor trouxe, para o pacote quando a fonte recusa o servidor. */
export function textoGuardadoPeloColetor(metadata: unknown): string {
  if (!metadata || typeof metadata !== "object") return "";
  const t = (metadata as Record<string, unknown>).texto_da_fonte;
  return typeof t === "string" ? t : "";
}
