import { hashDaPeca } from "./hash";

/**
 * O rascunho que espera a foto (16/12/2026, pedido do dono).
 *
 * Nenhuma candidata serviu: o texto é escrito e conferido do mesmo jeito, e o
 * post entra na revisão como rascunho, sem arte e sem horário, dizendo "falta
 * a foto". A exigência continua: sem arquivo congelado o portão responde
 * `APROVACAO_SEM_ARTEFATO`, e nem aprovar dá. Quando a foto chega, o post
 * inteiro nasce numa linha nova e este rascunho é encerrado.
 */
export const FALTA_A_FOTO = "FALTA A FOTO";

type Linha = { content_json?: unknown; error_message?: unknown; status?: unknown };

export function ehRascunhoSemFoto(l: Linha | null | undefined): boolean {
  return ((l?.content_json ?? {}) as { falta_a_foto?: unknown }).falta_a_foto === true;
}

/** O rascunho ainda espera: não foi encerrado nem cancelado. */
export function rascunhoEmAberto(l: Linha | null | undefined): boolean {
  return ehRascunhoSemFoto(l) && l?.status === "draft" && String(l?.error_message ?? "").startsWith(FALTA_A_FOTO);
}

/** O hash da linha da fila: só o texto. Nunca casa com o do portão, que exige arquivo. */
export function hashDoRascunhoSemFoto(legenda: string): string {
  return hashDaPeca({ ramo: "post", conteudo: { legenda, artefatos: [] } });
}
