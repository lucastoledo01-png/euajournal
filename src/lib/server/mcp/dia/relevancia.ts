import { z } from "zod";

/**
 * O revisor de relevância (16/12/2026), a segunda pergunta do revisor da pauta.
 *
 * O carrossel "The Sims, Battlefield e Pokemon Go vão ficar sob o mesmo grupo
 * de mídia da Arábia Saudita" passou pelo plano, pela porta da relevância de
 * 12/12 e por quem escreveu. A porta perguntava "há uma empresa conhecida no
 * fato?", e quem respondia era quem tinha escolhido a pauta. O dono reprovou com
 * a pergunta certa: "o que isso muda na vida de alguém qualificado que quer ir
 * para os EUA?".
 *
 * Por isso aqui:
 *  - quem julga não é quem escolheu: é a tarefa do revisor, com a pauta crua;
 *  - nome famoso não responde a pergunta; negócio entre empresas também não;
 *  - quem decide é o código, pelo efeito e pela nota, e a saída é trocar a
 *    pauta, nunca reescrever o motivo.
 *
 * A conversa de massa (Vingadores, Musk juntando Tesla e SpaceX) continua
 * cabendo, porque o dono a quer, mas com teto por dia e sem contar como efeito.
 */

export const EFEITOS = ["trabalho", "dinheiro", "vida_nos_eua", "imigracao", "produto_que_usa", "brasil_e_eua", "conversa_de_massa", "nenhum"] as const;
export type Efeito = (typeof EFEITOS)[number];

export const LeitorSchema = z.object({
  o_que_muda: z
    .string()
    .min(3)
    .describe("Em uma frase: o que este fato muda na vida de alguém qualificado que quer ir para os EUA. Se não muda nada, escreva \"nada\"."),
  efeito: z.enum(EFEITOS),
  trecho: z.string().default("").describe("O trecho COPIADO do título ou do resumo que mostra esse efeito. Vazio só com efeito \"nenhum\"."),
  nota: z.number().min(0).max(10).describe("De 0 a 10: quanto esse leitor pararia para ler. Seja severo: 5 é \"tanto faz\"."),
});

export type LeituraDoLeitor = z.infer<typeof LeitorSchema>;

/**
 * Calibrado às cegas em 16/12/2026, com 16 pautas reais e um agente que não
 * sabia o que o dono reprovou: EA, Ellison, Cramer, Warsh, AOC e Boston
 * Dynamics caíram por "nenhum"; com piso 6 caíam também Brasil, Canadá e México
 * (5) e o limite para adolescentes no Instagram (4), que o dono aprovou. Daí o
 * piso 5 e os exemplos aprovados na instrução.
 */
export const NOTA_MINIMA_DO_LEITOR = 5;
/** Quantas peças do dia podem entrar só por serem conversa de massa. */
export const TETO_DE_CONVERSA_DE_MASSA = 2;

export const INSTRUCAO_DO_LEITOR = [
  "SEGUNDA PERGUNTA, em `leitor`: O QUE ISSO MUDA NA VIDA DE ALGUÉM QUALIFICADO QUE QUER IR PARA OS EUA? O leitor é um brasileiro adulto, de 25 a 45 anos, com profissão e algum dinheiro guardado, que pensa em morar, trabalhar ou investir nos Estados Unidos.",
  "Você não escolheu estas pautas e não precisa salvá-las. Um revisor generoso é inútil.",
  "efeito: trabalho (vaga, salário, demissão, profissão em alta ou em risco lá); dinheiro (dólar, juros que ele paga, investimento que ele faz, imposto, preço); vida_nos_eua (como é morar lá: serviço, moradia, escola, saúde, segurança, regra nova do dia a dia); imigracao (regra, prazo, fila, decisão); produto_que_usa (algo muda no produto que ele usa: recurso, preço, limite, fim); brasil_e_eua (acordo, tarifa, empresa ou profissional brasileiro nos EUA); conversa_de_massa (não muda nada, mas é O assunto do dia, que ele comentaria com um colega de trabalho adulto); nenhum.",
  "NÃO são efeito: nome famoso no título; empresa que ele conhece trocando de dono, reorganizando o grupo, assinando contrato ou brigando com o conselho, sem mudar produto, preço nem emprego; comentarista, economista ou político que ele não reconhece; cadeia de consequência que o texto não diz (\"o Fed mexe no dólar, que mexe no bolso\"); assunto de criança ou de nicho (jogo, time, celebridade menor).",
  "Exemplo real, reprovado pelo dono em 16/12: \"The Sims, Battlefield e Pokemon Go vão ficar sob o mesmo grupo de mídia da Arábia Saudita\" = efeito nenhum, nota 2. Os nomes são famosos, e nada muda para quem joga nem para quem quer ir para os EUA.",
  "Exemplos que o dono aprovou no mesmo dia: \"Amazon leva entrega de mercado em 30 minutos a mais de 300 cidades\" = vida_nos_eua, 7, mostra como é viver lá; \"Brasil, Canadá e México se unem para ampliar o comércio\" = brasil_e_eua, 7; \"Instagram e Facebook vão limitar adolescentes a duas horas por dia\" = produto_que_usa, 7, quem tem filho ou vai criar um lá sente; \"MacKenzie Scott, ex-mulher de Jeff Bezos, doa US$ 1 bilhão\" = conversa_de_massa, 6.",
  "nota: 8 a 10, muda um plano dele (regra do H-1B, salário, dólar); 5 a 7, mostra ou muda algo do dia a dia de lá, ou é a conversa do dia; abaixo de 5, ele passa reto.",
].join("\n");

const DESFECHO = "Troque por uma pauta que responda à pergunta, ou retire-a; não reescreva o motivo para caber.";

/** Pura: as peças que não servem ao leitor, como motivo para o plano trocar. */
export function motivosDaRelevancia(ids: string[], leituras: Map<string, LeituraDoLeitor>, conversaNoDia = 0): string[] {
  const motivos: string[] = [];
  const massa: Array<{ id: string; nota: number }> = [];
  for (const id of new Set(ids)) {
    const l = leituras.get(id);
    if (!l) continue;
    if (l.efeito === "nenhum") motivos.push(`SEM RELEVÂNCIA: ${id}: não muda nada na vida de alguém qualificado que quer ir para os EUA (${l.o_que_muda}). ${DESFECHO}`);
    else if (l.nota < NOTA_MINIMA_DO_LEITOR) motivos.push(`SEM RELEVÂNCIA: ${id}: nota ${l.nota} do leitor, abaixo de ${NOTA_MINIMA_DO_LEITOR} (${l.o_que_muda}). ${DESFECHO}`);
    else if (l.efeito === "conversa_de_massa") massa.push({ id, nota: l.nota });
  }
  const cabem = Math.max(0, TETO_DE_CONVERSA_DE_MASSA - conversaNoDia);
  for (const m of massa.sort((a, b) => b.nota - a.nota).slice(cabem)) {
    motivos.push(`CONVERSA DEMAIS: ${m.id}: o dia já tem ${TETO_DE_CONVERSA_DE_MASSA} peças que são só o assunto do dia, sem efeito na vida do leitor. ${DESFECHO}`);
  }
  return motivos;
}

/*
 * A cota de vida nos EUA (16/12/2026, teste do dono de duas semanas). O perfil
 * cresceu com política brasileira e o alcance caiu quando ela saiu. O que
 * rendeu sem ela mexe com a vida de quem está ou quer ir para lá: patrocínio de
 * trabalhador, horário de verão, teste de alerta. Parte do Instagram do plano
 * tem de ser disso. A fatia mora em `settings.linha.fatia_vida_nos_eua`, e
 * ausente não há cota. Sem pauta que sirva, o plano diz por quê e passa.
 */
export const EFEITOS_DE_VIDA_NOS_EUA: readonly Efeito[] = ["trabalho", "vida_nos_eua", "imigracao", "dinheiro"];

export type CotaDeVida = { ids: string[]; fatia: number; justificativa?: string };

export function fatiaDeVidaNosEua(settings: unknown): number {
  const v = (settings as { linha?: { fatia_vida_nos_eua?: unknown } } | null)?.linha?.fatia_vida_nos_eua;
  return typeof v === "number" && v > 0 && v <= 1 ? v : 0;
}

/** Pura: o motivo quando o Instagram do plano tem menos peças de vida nos EUA que a cota. */
export function motivosDaCotaDeVida(cota: CotaDeVida | undefined, leituras: Map<string, LeituraDoLeitor>): string[] {
  const ids = [...new Set(cota?.ids ?? [])];
  if (!cota?.fatia || !ids.length) return [];
  const minimo = Math.ceil(ids.length * cota.fatia);
  const tem = ids.filter((id) => EFEITOS_DE_VIDA_NOS_EUA.includes(leituras.get(id)?.efeito ?? "nenhum"));
  if (tem.length >= minimo || (cota.justificativa ?? "").trim().length >= 15) return [];
  return [
    `VIDA NOS EUA: ${tem.length} de ${ids.length} peças do Instagram mexem com a vida de quem está ou quer ir para os EUA (trabalho, dinheiro, dia a dia de lá, imigração); o mínimo é ${minimo}. ` +
      "Troque as mais fracas por pautas assim. Se não há pauta que sirva, diga por quê em porque.vida_nos_eua",
  ];
}
