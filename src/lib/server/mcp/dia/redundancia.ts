/**
 * O dia sem redundância (14/12/2026, regra do dono). Num dia de 5 peças, duas
 * sobre o mesmo assunto (o post das corretoras da Anthropic e o Reel do CEO da
 * Anthropic) cansam quem segue o perfil. A regra:
 *
 * - o assunto é a pessoa, a empresa ou o produto no centro da peça: os atores
 *   da classificação no post, e no Reel os nomes do título que alguma pauta do
 *   dia tem como ator (palavra comum do título em inglês nunca vira assunto);
 * - abaixo de 10 peças no Instagram, nenhum assunto se repete;
 * - com 10 ou mais, o mesmo assunto aparece no máximo 2 vezes, e a segunda
 *   precisa de fato novo e de outras notícias no meio.
 *
 * Posts e Reels contam juntos, e o que já está no dia (publicado ou na fila)
 * conta também.
 */

export const PECAS_PARA_REPETIR_ASSUNTO = 10;

const COMUNS = new Set(
  "trump donald eua estados unidos brasil casa branca governo the and for new inc corp group company empresa federal".split(" "),
);

function semAcento(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** As palavras de um nome que identificam o assunto ("Dario Amodei" vira amodei e dario). */
export function chavesDosAtores(atores: string[]): string[] {
  const saida = new Set<string>();
  for (const a of atores.slice(0, 3)) {
    for (const p of semAcento(a).split(/[^a-z0-9]+/)) if (p.length >= 3 && !COMUNS.has(p)) saida.add(p);
  }
  return [...saida];
}

/** No Reel, só vira assunto a palavra do título que já é assunto conhecido do dia. */
export function chavesDoTitulo(titulo: string, conhecidas: Set<string>): string[] {
  return [...new Set(semAcento(titulo).split(/[^a-z0-9]+/).filter((p) => conhecidas.has(p)))];
}

export type PecaComAssunto = { id: string; chaves: string[]; novo?: boolean };

/** Pura: os motivos de recusa. Só acusa assunto que envolve ao menos uma peça nova. */
export function motivosDeRedundancia(pecas: PecaComAssunto[], totalDoDia: number): string[] {
  const limite = totalDoDia >= PECAS_PARA_REPETIR_ASSUNTO ? 2 : 1;
  const porChave = new Map<string, PecaComAssunto[]>();
  for (const p of pecas) for (const k of p.chaves) porChave.set(k, [...(porChave.get(k) ?? []), p]);
  const motivos: string[] = [];
  const vistos = new Set<string>();
  for (const [k, lista] of porChave) {
    const ids = [...new Set(lista.map((p) => p.id))];
    const assinatura = ids.sort().join(",");
    if (ids.length <= limite || !lista.some((p) => p.novo) || vistos.has(assinatura)) continue;
    vistos.add(assinatura);
    motivos.push(
      limite === 1
        ? `redundância: ${ids.length} peças sobre "${k}" (${ids.join(", ")}) num dia de ${totalDoDia} peças; abaixo de ${PECAS_PARA_REPETIR_ASSUNTO} nenhum assunto se repete. Troque por outra notícia`
        : `redundância: ${ids.length} peças sobre "${k}" (${ids.join(", ")}); o dia leva no máximo 2 sobre o mesmo assunto, a segunda com fato novo. Troque por outra notícia`,
    );
  }
  return motivos;
}
