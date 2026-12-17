import type { AvisoDaPeca } from "@/lib/server/aprovacao/contrato";
import { avaliarLicenca } from "./licencas";

/**
 * Tamanho, agência e licença da foto, num lugar só (16/12/2026, pedido do dono).
 *
 * A falta de licença cadastrada é PENDÊNCIA na revisão editorial, e não recusa:
 * a foto da agência continua na busca, o rascunho é criado, e quem decide é o
 * dono, com o aviso na frente. Até aqui toda foto do banco entrava como
 * "Reuters" e `verified`, o que não era verdade nem para a Reuters. O que
 * descarta a foto é a restrição escrita por quem a fez.
 */

/** A largura NATIVA mínima, para o banco e para a web. Não se amplia miniatura. */
export const LARGURA_MINIMA_DA_FOTO = 1000;
/** Mais larga que isto é panorama: não cabe em nenhum recorte da casa. */
const PROPORCAO_MAXIMA = 2.2;

export function tamanhoServe(largura: number, altura: number): boolean {
  return largura >= LARGURA_MINIMA_DA_FOTO && altura > 0 && largura / altura <= PROPORCAO_MAXIMA;
}

const AGENCIAS: Array<[RegExp, string]> = [
  [/\bassociated press\b|\bap photo\b|(^|\/|\bvia )ap\b/i, "AP"],
  [/\bafp\b/i, "AFP"],
  [/\bgetty\b/i, "Getty Images"],
  [/\breuters\b/i, "Reuters"],
  [/\bbloomberg\b/i, "Bloomberg"],
  [/\bepa\b/i, "EPA"],
  [/\befe\b/i, "EFE"],
];
const PELO_HOST: Array<[RegExp, string]> = [
  [/(^|\.)reuters(connect)?\.com$/, "Reuters"],
  [/(^|\.)apnews\.com$/, "AP"],
  [/(^|\.)afp\.com$/, "AFP"],
  [/(^|\.)gettyimages\.com$/, "Getty Images"],
  [/(^|\.)bloomberg\.com$/, "Bloomberg"],
];
const PELA_FONTE: Record<string, string> = { reuters: "Reuters", reuters_connect: "Reuters", ap: "AP", cnbc: "CNBC", cnn: "CNN", cspan: "C-SPAN" };

/** Quem distribui a foto: o crédito diz primeiro, depois a fonte do registro, depois o site. */
export function agenciaDaFoto(f: { credito?: string; fonte?: string; pagina?: string }): string {
  const doCredito = AGENCIAS.find(([r]) => r.test(f.credito ?? ""))?.[1];
  if (doCredito) return doCredito;
  const daFonte = PELA_FONTE[(f.fonte ?? "").toLowerCase()];
  if (daFonte) return daFonte;
  try {
    const host = new URL(f.pagina ?? "").hostname.replace(/^www\./, "");
    return PELO_HOST.find(([r]) => r.test(host))?.[1] ?? host;
  } catch {
    return "";
  }
}

/** As agências com licença contratada: `AGENCIAS_LICENCIADAS="Reuters,AP"` no serviço web. Vazio, todas pendentes. */
export function agenciaLicenciada(agencia: string, env: Record<string, string | undefined> = process.env): boolean {
  const lista = (env.AGENCIAS_LICENCIADAS ?? "").split(",").map((a) => a.trim().toLowerCase()).filter(Boolean);
  return Boolean(agencia) && lista.includes(agencia.toLowerCase());
}

/*
 * Só o que proíbe o NOSSO uso (rede social e site, comercial, a partir do
 * Brasil). "No resales" e "no archives" falam de revenda e de guarda: ficam
 * para o dono ver no texto original.
 */
const RESTRICOES: Array<[RegExp, string]> = [
  [/\bno (?:use (?:on|in) )?social(?: media)?\b/i, "proíbe uso em rede social"],
  [/\bno (?:internet|online|web|digital)(?: use)?\b|\bprint(?: use)? only\b/i, "proíbe uso na internet"],
  [/\bno commercial\b|\bnot for commercial\b|\bnon-?commercial\b/i, "proíbe uso comercial"],
  [/\bbrazil out\b|\bno (?:use )?(?:in )?brazil\b/i, "proíbe uso no Brasil"],
  [/\bdo not use\b|\bkill(?:ed)? photo\b|\bphoto kill\b/i, "a agência mandou não usar a foto"],
];

/** A restrição que a própria fonte escreveu contra este uso, ou null. */
export function restricaoExplicita(...textos: Array<string | null | undefined>): string | null {
  const t = textos.filter(Boolean).join(" ");
  return RESTRICOES.find(([r]) => r.test(t))?.[1] ?? null;
}

/** A licença declarada para uma foto da web: aceita, proibida ou por conferir. */
export function direitosDaWeb(licenca: string, agencia: string, env: Record<string, string | undefined> = process.env): { status: "verified" | "needs_review"; recusa?: string } {
  const restricao = restricaoExplicita(licenca);
  if (restricao) return { status: "needs_review", recusa: restricao };
  if (licenca && /cc[ -]by[ -]n[cd]|no derivatives/i.test(licenca)) return { status: "needs_review", recusa: "a licença proíbe uso comercial ou recorte" };
  return { status: (licenca && avaliarLicenca(licenca, env).aceita) || agenciaLicenciada(agencia, env) ? "verified" : "needs_review" };
}

export const LICENCA_PENDENTE = "LICENCA_PENDENTE";

export type FotoComDireitos = { rightsStatus?: unknown; agencia?: unknown; creditoOriginal?: unknown; attribution?: unknown; author?: unknown } | null | undefined;

export function licencaPendente(f: FotoComDireitos): boolean {
  return f?.rightsStatus === "needs_review" || f?.rightsStatus === "unknown";
}

/** Um aviso por foto pendente, com o crédito que a fonte escreveu. */
export function avisosDeLicenca(fotos: Array<{ onde: string; foto: FotoComDireitos }>): AvisoDaPeca[] {
  return fotos
    .filter(({ foto }) => licencaPendente(foto))
    .map(({ onde, foto }) => {
      const txt = (v: unknown) => (typeof v === "string" ? v.trim() : "");
      const credito = txt(foto?.creditoOriginal) || txt(foto?.attribution) || txt(foto?.author) || "sem crédito informado";
      const agencia = txt(foto?.agencia);
      return { codigo: LICENCA_PENDENTE, detalhe: `${onde}: ${credito}${agencia && !credito.toLowerCase().includes(agencia.toLowerCase()) ? ` (${agencia})` : ""}` };
    });
}

/** A foto mudou: saem os avisos de licença da anterior e entram os da nova. */
export function trocarAvisosDeLicenca(avisos: AvisoDaPeca[], novos: AvisoDaPeca[]): AvisoDaPeca[] {
  return [...avisos.filter((a) => a.codigo !== LICENCA_PENDENTE), ...novos];
}

/** A foto do banco guardada antes de 16/12/2026 dizia "Reuters editorial" e `verified` sem licença nenhuma: é relida. */
export function comDireitosDeAgora<T extends { source?: string; author?: string; license?: string; rightsStatus?: string; sourcePageUrl?: string; metadata?: Record<string, unknown> | null }>(a: T, env: Record<string, string | undefined> = process.env): T {
  if (a.source !== "acervo_worker" || a.metadata?.agencia) return a;
  const agencia = agenciaDaFoto({ credito: a.author, pagina: a.sourcePageUrl }) || "Reuters";
  const licenciada = agenciaLicenciada(agencia, env);
  return { ...a, license: licenciada ? `${agencia}, licença contratada` : "", rightsStatus: licenciada ? "verified" : "needs_review", metadata: { ...a.metadata, agencia, creditoOriginal: a.author ?? "" } };
}

/** O asset no formato que `avisosDeLicenca` lê. */
export function direitosDoAsset(a: { rightsStatus?: string; attribution?: string; author?: string; metadata?: Record<string, unknown> | null } | null | undefined): FotoComDireitos {
  if (!a) return null;
  return { rightsStatus: a.rightsStatus, attribution: a.attribution, author: a.author, agencia: a.metadata?.agencia, creditoOriginal: a.metadata?.creditoOriginal };
}

/** O que a linha do post guarda da foto além do crédito (`content_json.visual`). */
export function registroDaFoto(a: { width?: number; height?: number; metadata?: Record<string, unknown> | null }): Record<string, unknown> {
  // O banco conceitual grava 1200x800 fixo, que não é a medida da foto.
  const medida = a.metadata?.provedor ? {} : { largura: a.width || null, altura: a.height || null };
  return { ...medida, agencia: a.metadata?.agencia ?? null, creditoOriginal: a.metadata?.creditoOriginal ?? null };
}

/** Os ramos passam aviso como texto: este leva o código na frente, e `avisoDoTexto` o devolve. */
export function licencaEmTexto(fotos: Array<{ onde: string; foto: FotoComDireitos }>): string[] {
  return avisosDeLicenca(fotos).map((a) => `${LICENCA_PENDENTE}: ${a.detalhe}`);
}

export function avisoDoTexto(texto: string, codigo: string): AvisoDaPeca {
  const marca = `${LICENCA_PENDENTE}: `;
  return texto.startsWith(marca) ? { codigo: LICENCA_PENDENTE, detalhe: texto.slice(marca.length) } : { codigo, detalhe: texto };
}
