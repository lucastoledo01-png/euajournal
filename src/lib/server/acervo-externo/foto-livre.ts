import { avaliarLicenca } from "@/lib/server/visual/licencas";

/**
 * A foto de licença aberta dentro do acervo (17/12/2026).
 *
 * O catálogo do acervo nasceu só com a Reuters. A foto do Commons e a dos
 * bancos oficiais entram no mesmo catálogo com a `fonte` delas, e a licença vai
 * no fim do crédito ("Gage Skidmore (CC BY-SA 4.0)"), porque o registro do
 * worker não tem campo de licença.
 */
export const FONTES_LIVRES = ["wikimedia_commons", "banco_oficial"] as const;
export type FonteLivre = (typeof FONTES_LIVRES)[number];

export type FotoLivre = { fonte: FonteLivre; autor: string; origem: string; licenca: string; aceita: boolean };

/** O crédito que vai para o catálogo: "Autor/Banco (Licença)" ou "Autor (Licença)". */
export function creditoLivre(autor: string, banco: string, licenca: string): string {
  const quem = [autor, banco].map((t) => t.replace(/\s+/g, " ").trim()).filter((t, i, l) => t && l.indexOf(t) === i).join("/");
  return `${quem || "Wikimedia Commons"} (${licenca.trim()})`;
}

/** Lê de volta o crédito do catálogo; null quando a foto não é de fonte livre. */
export function fotoLivre(r: { fonte?: string; credito?: string }, env: Record<string, string | undefined> = process.env): FotoLivre | null {
  const fonte = FONTES_LIVRES.find((f) => f === r.fonte);
  if (!fonte) return null;
  const m = /^(.*)\s\(([^()]+)\)$/.exec((r.credito ?? "").trim());
  const quem = (m?.[1] ?? r.credito ?? "").trim();
  const licenca = m?.[2] ?? "";
  const barra = fonte === "banco_oficial" ? quem.lastIndexOf("/") : -1;
  return {
    fonte,
    autor: barra > 0 ? quem.slice(0, barra) : quem,
    origem: fonte === "wikimedia_commons" ? "Wikimedia Commons" : barra > 0 ? quem.slice(barra + 1) : quem,
    licenca,
    aceita: Boolean(licenca) && avaliarLicenca(licenca, env).aceita,
  };
}
