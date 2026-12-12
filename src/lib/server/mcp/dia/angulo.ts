import { z } from "zod";

/**
 * O briefing de ângulo (11/12/2026, fase 1 da arquitetura de agentes).
 *
 * O dono reprovou num dia cinco peças verdadeiras e ruins. A do Larry Ellison
 * dizia que ele "defende na Câmara dos EUA contrato cujo custo subiu para 27
 * bilhões" e não dizia que contrato era nem por que o brasileiro se
 * interessaria. Nenhuma etapa perguntava isso: todas as guardas conferem
 * verdade, nenhuma confere interesse.
 *
 * O editor-chefe (o plano do dia) passa a escrever, para cada peça, três
 * linhas que todo produtor recebe:
 *
 *   fato       o que aconteceu, em uma frase, com quem e quanto;
 *   interessa  por que o brasileiro que sonha com os EUA se interessa, dito
 *              em termos dele (bolso, carreira, gente que ele conhece), e não
 *              "é importante" nem a manchete de novo;
 *   pergunta   o contexto que falta para quem nunca ouviu falar do assunto,
 *              como PERGUNTA ("que contrato é esse e o que ele paga?"), ou
 *              "nenhuma".
 *
 * A pergunta é pergunta, e não resposta, de propósito: o plano é escrito
 * antes do pacote de fatos. Contexto escrito de memória pelo editor seria
 * recusado pela ancoragem (SEM_LASTRO) e derrubaria a peça depois de três
 * reparos. A pergunta vai para a apuração, e quem escreve só usa a resposta
 * se ela estiver no pacote.
 *
 * Método adaptado de storytelling-and-narrative e audience-research, de
 * charlie947/social-media-skills (licença MIT).
 */

/**
 * A ponte (12/12/2026, porta da relevância). O dono, sobre o Reel de Trump e
 * Warsh: bem enquadrado, e a pauta não interessa ao brasileiro. O `interessa`
 * só era conferido na forma, e "mexe com o dólar e o bolso do brasileiro" passa
 * em qualquer pauta do Fed. A ponte é dos pilares da fundação, menos a fama e o
 * calor, que medem alcance e não interesse; e a `prova` é um trecho literal do
 * título ou do resumo da própria pauta. A ligação tem de estar no fato, não numa
 * cadeia de consequências escrita pelo editor.
 */
export const PONTES = ["brasil", "empresa_ou_produto", "carreira", "custo_de_vida"] as const;
export type Ponte = (typeof PONTES)[number];

export const AnguloSchema = z.object({
  fato: z.string().describe("O que aconteceu, em uma frase, com quem e quanto."),
  interessa: z
    .string()
    .describe("Por que o brasileiro que sonha com os EUA se interessa, nos termos dele (bolso, carreira, gente que ele conhece). Não repita a manchete."),
  pergunta: z
    .string()
    .describe("O contexto que falta para quem nunca ouviu falar do assunto, como pergunta para a apuração (\"que contrato é esse?\"), ou \"nenhuma\"."),
  ponte: z
    .enum(PONTES)
    .optional()
    .describe("No plano e no complemento: por onde o fato chega ao brasileiro. brasil (Brasil, real, dólar, empresa brasileira); empresa_ou_produto (big tech, marca ou assunto de massa que ele usa ou conhece); carreira (emprego, salário, demissão, contratação); custo_de_vida (preço, aluguel, imposto, tarifa). Fama não é ponte."),
  prova: z
    .string()
    .optional()
    .describe("No plano e no complemento: um trecho LITERAL do título ou do resumo da pauta (do vídeo, no Reel) que mostra a ponte. Copie, não resuma."),
});

export type Angulo = z.infer<typeof AnguloSchema>;

export const REGRA_DO_ANGULO =
  "BRIEFING DE ÂNGULO (11/12/2026, regra do dono): para CADA pauta e CADA vídeo do plano (newsletter, artigos, posts e reels), escreva em `angulos` três campos. " +
  "`fato`: o que aconteceu, em uma frase, com quem e quanto. " +
  "`interessa`: por que o brasileiro que sonha com os EUA SE INTERESSA, nos termos dele: o bolso, a carreira, a vida de quem mora ou quer morar lá, gente que ele conhece. Não vale \"é importante\", \"é relevante\" nem repetir a manchete. Se você não consegue escrever essa linha, a pauta não entra. " +
  "`pergunta`: o contexto que falta para quem nunca ouviu falar do assunto, escrito como PERGUNTA para a apuração (\"que contrato é esse e quanto ele paga?\", \"quem é esse analista?\"), ou \"nenhuma\" quando o fato se explica sozinho. Não escreva a resposta: ela vem da fonte. " +
  "Exemplos do que o dono reprovou em 11/12: \"Larry Ellison defende na Câmara contrato de 27 bilhões\" sem dizer que contrato é nem por que importa; um Reel do Jim Cramer sobre o Fed sem nada que interesse a quem está no Brasil; um Reel em que o repórter pergunta e a pessoa não responde.";

/** A regra em uma linha, para a mensagem de erro das ferramentas. */
export const REGRA_CURTA_DO_ANGULO =
  "{ fato: o que aconteceu, com quem e quanto; interessa: por que o brasileiro que sonha com os EUA se interessa, nos termos dele; pergunta: o contexto que falta, como pergunta, ou \"nenhuma\" }";

const GENERICO = /^(isso\s+|a\s+not[ií]cia\s+|o\s+fato\s+|essa\s+pauta\s+)?(é|e)\s+(muito\s+)?(importante|relevante|interessante|not[ií]cia)\b/i;

function palavras(t: string): string[] {
  return t
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9$%]+/)
    .filter((w) => w.length > 3);
}

/** Pura: quanto de `a` já está em `b`, por palavras de mais de três letras (a contenção do leitor). */
export function contencao(a: string, b: string): number {
  const pa = palavras(a);
  if (!pa.length) return 1;
  const pb = new Set(palavras(b));
  return pa.filter((w) => pb.has(w)).length / pa.length;
}

export const CONTENCAO_MAXIMA = 0.6;

/** Pura: os motivos de recusa do briefing das peças `ids`; vazio quando passa. */
export function motivosDoAngulo(
  ids: string[],
  angulos: Record<string, Angulo> | undefined,
  titulos: Map<string, string>,
): string[] {
  const motivos: string[] = [];
  for (const id of new Set(ids)) {
    const a = angulos?.[id];
    if (!a) {
      motivos.push(`angulos: falta o briefing de ${id} (fato, interessa e pergunta)`);
      continue;
    }
    const fato = a.fato.trim();
    const interessa = a.interessa.trim();
    const pergunta = a.pergunta.trim();
    if (fato.length < 25) motivos.push(`angulos.${id}.fato: uma frase com quem, o que e quanto`);
    if (interessa.length < 30 || GENERICO.test(interessa)) {
      motivos.push(`angulos.${id}.interessa: diga por que o brasileiro que sonha com os EUA se interessa, nos termos dele; "é importante" não serve. Sem isso a pauta não entra`);
    } else if (contencao(interessa, `${titulos.get(id) ?? ""} ${fato}`) >= CONTENCAO_MAXIMA) {
      motivos.push(`angulos.${id}.interessa: repete o fato ou a manchete; diga o que muda para o leitor brasileiro`);
    }
    if (!/^nenhuma\.?$/i.test(pergunta) && !pergunta.endsWith("?")) {
      motivos.push(`angulos.${id}.pergunta: escreva o contexto que falta como pergunta para a apuração, ou "nenhuma"`);
    }
  }
  return motivos;
}

/** Pura: o bloco que vai no fim da instrução de quem escreve. Vazio sem briefing (plano antigo). */
export function blocoDoAngulo(a: Angulo | undefined | null): string {
  if (!a) return "";
  const pergunta = /^nenhuma\.?$/i.test(a.pergunta.trim()) ? "" : a.pergunta.trim();
  return [
    "BRIEFING DO EDITOR-CHEFE (a peça existe para responder a isto; o texto se apoia no pacote, nunca no briefing):",
    `- O fato: ${a.fato.trim()}`,
    `- Por que o brasileiro se interessa: ${a.interessa.trim()}. A peça tem de deixar isso claro para quem nunca ouviu falar do assunto, usando só o que o pacote sustenta.`,
    pergunta
      ? `- O contexto que falta: ${pergunta} Se o pacote responde, a resposta entra cedo, em uma frase. Se não responde, não invente: escreva o fato sem ela.`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Pura: a linha que vai para o extrator de fatos: procurar a resposta à pergunta do editor. */
export function linhaDaPergunta(a: Angulo | undefined | null): string {
  if (!a || /^nenhuma\.?$/i.test(a.pergunta.trim())) return "";
  return `\n\nPERGUNTA DO EDITOR-CHEFE: ${a.pergunta.trim()} Se o texto responde, ponha a resposta entre os fatos, com o dono dela. Se não responde, registre como lacuna.`;
}
