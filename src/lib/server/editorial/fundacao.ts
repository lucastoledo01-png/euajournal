/**
 * A fundação do perfil (11/12/2026), aprovada pelo dono a partir do rascunho
 * em `docs/fundacao.md`: os pilares, a voz e os antiexemplos que o
 * editor-chefe e quem escreve leem no motor Claude.
 *
 * O LEITOR não está aqui: ele mora em `linha-editorial.ts`, que é a fonte
 * única da linha. Isto é o que fica em volta dela.
 */

export const PILARES = [
  "Os pilares do perfil, nesta ordem (dono, 11/12/2026):",
  "1. Brasil e EUA pelo bolso: dólar, tarifa, exportação, empresa ou profissional brasileiro lá.",
  "2. Gente conhecida do brasileiro no centro.",
  "3. Grande assunto de massa: IA e robôs, big techs e seus produtos, NASA, Wall Street, cripto, ataque hacker, cultura pop com dinheiro em jogo.",
  "4. O que está quente agora, de hoje ou de ontem.",
  "5. Utilidade para quem quer trabalhar, investir ou morar lá: salário, profissão, custo de vida.",
  "Pauta sem nenhum dos cinco só entra sem alternativa, e dita como fria.",
].join("\n");

export const VOZ_DO_PERFIL = [
  "A voz (dono, 11/12/2026): o Instagram fala como jornal, em terceira pessoa; a newsletter fala como conversa entre duas pessoas informadas.",
  "Em qualquer canal: o fato, nunca a reportagem; português primeiro; quem não é conhecido aqui entra pelo cargo e pela empresa; manchete com quem, o que fez e quanto; num perfil sobre os EUA, \"dos EUA\" e \"americano\" sobram quando o nome já situa.",
].join("\n");

export type Antiexemplo = { peca: string; erro: string; regra: string };

/** Os antiexemplos que o dono aprovou no rascunho da fundação. Os novos chegam pela reprovação marcada no painel. */
export const ANTIEXEMPLOS_FIXOS: Antiexemplo[] = [
  {
    peca: "Larry Ellison defende na Câmara dos EUA contrato cujo custo subiu para 27 bilhões",
    erro: "não diz que contrato é nem por que importa ao brasileiro; \"dos EUA\" sobra",
    regra: "o interesse e o contexto que falta vêm antes de escrever",
  },
  {
    peca: "Reel do Jim Cramer: o Fed quer os preços caindo, inclusive na bolsa",
    erro: "comentarista que o brasileiro não conhece, sem nada que mude a vida de quem está no Brasil",
    regra: "o portão \"o brasileiro se interessa?\" vale para vídeo",
  },
  {
    peca: "Reel do Jensen Huang chegando à audiência sobre chips",
    erro: "mostra a pergunta do repórter e não a resposta",
    regra: "clipe é um pensamento completo",
  },
  {
    peca: "Carrossel dos óculos do Google",
    erro: "a pauta era boa (produto de big tech); a foto ampliada escondia o produto e o texto não contava o que ele faz",
    regra: "o objeto da notícia aparece inteiro e o texto diz para que ele serve",
  },
  {
    peca: "Reels de economista do Fed e \"AOC vai disputar o Senado em 2028\"",
    erro: "nome que o brasileiro não reconhece",
    regra: "gente conhecida e grande assunto primeiro",
  },
  {
    peca: "Perfil do Warren Buffett três dias depois da morte; atriz na Calçada da Fama",
    erro: "anedota sem efeito na vida do leitor, e assunto velho",
    regra: "relevância e fato de hoje",
  },
  {
    peca: "The Sims, Battlefield e Pokemon Go vão ficar sob o mesmo grupo de mídia da Arábia Saudita",
    erro: "nomes famosos num negócio entre empresas: não muda nada na vida de alguém qualificado que quer ir para os EUA",
    regra: "nome conhecido não é relevância; pergunte o que muda para quem lê",
  },
];

/** Pura: a fundação inteira, para o system do editor-chefe. Estável: não muda o hash da tarefa no meio do dia. */
export function blocoDaFundacao(): string {
  return `${PILARES}\n\n${VOZ_DO_PERFIL}`;
}

/** Pura: o bloco de antiexemplos (fixos mais os marcados no painel), para o user de quem decide e escreve. */
export function blocoDosAntiexemplos(marcados: Antiexemplo[] = []): string {
  const todos = [...marcados, ...ANTIEXEMPLOS_FIXOS];
  return [
    "ANTIEXEMPLOS (peças que o dono reprovou; não repita o erro, mesmo com outro assunto):",
    ...todos.map((a) => `- "${a.peca}": ${a.erro}. Regra: ${a.regra}.`),
  ].join("\n");
}
