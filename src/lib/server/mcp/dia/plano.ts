import { chavesDosAtores, chavesDoTitulo, motivosDeRedundancia, type PecaComAssunto } from "./redundancia";
import { z } from "zod";
import { AnguloSchema, motivosDoAngulo, PONTES, REGRA_DO_ANGULO, type Angulo, type Ponte } from "./angulo";
import { blocoDaFundacao } from "@/lib/server/editorial/fundacao";
import type { Project } from "@/lib/server/projects";
import { cadenciaDoProjeto } from "@/lib/server/cadencia";
import { nomesDoTitulo } from "@/lib/server/editorial/termometro";
import { FAMOSOS_PARA_O_PUBLICO_BRASILEIRO } from "@/lib/server/social/manchete-com-contexto";
import type { CandidataPersistida } from "@/lib/server/editorial/candidatos-store";
import type { CandidatoDeReel } from "@/lib/server/social/reels/candidatos";
import { canalDoCandidato } from "@/lib/server/social/reels/canais";
import type { Tarefa, TarefasStore } from "../tarefas-store";
import type { DesfechoDaPerecidade } from "./perecidade";
import { pautasDoPlano, FORMATOS_DO_POST, type ItensDoPlano, type PlanoDoDia, type PlanosStore } from "./plano-store";

/**
 * O plano do dia (29/10/2026): o Claude propõe quais pautas viram newsletter,
 * matéria, post e Reel, a plataforma confere as regras que não dependem de
 * gosto, e o dono aprova no painel. Só o aprovado é produzido.
 *
 * O calor aqui é léxico, sem vetor (zero OpenAI no motor Claude): quantos
 * veículos diferentes publicaram, nas últimas 24 horas, título com dois nomes
 * próprios em comum com o da pauta. Mais grosso que o cosseno da esteira, e
 * suficiente para o Claude saber o que está todo mundo falando.
 */

export const TIPO_DO_PLANO = "propor_plano" as const;

export const ItensDoPlanoSchema = z.object({
  newsletter: z.array(z.string()).default([]),
  artigos: z.array(z.string()).default([]),
  posts: z.array(z.string()).default([]),
  reels: z.array(z.string()).default([]),
  porque: z.record(z.string(), z.string()).default({}),
  cenas: z
    .record(z.string(), z.object({ consulta: z.string().min(2), objeto: z.string().default("") }))
    .default({})
    .describe("Para cada storyId do plano: a busca em inglês de uma foto de contexto (sem pessoa identificável nem texto) e o objeto em português."),
  formatos: z
    .record(z.string(), z.enum(FORMATOS_DO_POST))
    .default({})
    .describe("Para cada storyId de `posts`: \"carrossel\" (notícia em slides com fotos). Desde 02/12/2026 todo post de notícia é carrossel; o Reel é só de vídeo de verdade, em `reels`."),
  angulos: z
    .record(z.string(), AnguloSchema)
    .default({})
    .describe("Para cada storyId e cada id de vídeo do plano: o briefing de ângulo (fato, interessa, pergunta)."),
});

const ESQUEMA = z.toJSONSchema(ItensDoPlanoSchema, { io: "input" }) as Record<string, unknown>;

export type PautaDoPlano = {
  storyId: string;
  titulo: string;
  fonte: string | null;
  publicadoEm: string | null;
  eixo: string | null;
  pais: string | null;
  relevancia: number | null;
  veiculos: number;
  /** Três veículos ou mais contando o mesmo fato: a pauta que está todo mundo falando. */
  quente?: boolean;
  resumo: string;
  /** De uma fonte que o dono pôs na frente (`settings.fontes_prioritarias`); o número é a ordem na lista, maior primeiro. */
  prioritaria?: boolean | number;
  /** O fato liga o Brasil aos EUA. Ver `interesseDoPublico`. */
  brasil?: boolean;
  /** O fato é só do Brasil, sem os EUA nele: não serve ao perfil. */
  soBrasil?: boolean;
  /** Uma pessoa conhecida do grande público brasileiro está no fato. */
  famoso?: boolean;
  /** O fato é de um grande assunto de massa (IA, big tech, Wall Street, dólar, bitcoin, ataque hacker, Marvel, GTA). Ver `GRANDE_ASSUNTO`. */
  grandeAssunto?: boolean;
  /** Política brasileira sem dinheiro nem acordo com os EUA: fora da linha desde 09/12/2026. */
  politicaBr?: boolean;
  /** Os três primeiros atores da classificação: o assunto da peça para a regra de redundância (14/12/2026). */
  atores?: string[];
  /**
   * A primeira notícia com os mesmos nomes nos últimos dias (ISO), quando é de
   * antes de ontem (04/12/2026): o caso Buffett, morte de 01/12 voltando em
   * 04/12 por um perfil de hoje.
   */
  assuntoDesde?: string;
};

export type MaterialDoPlano = {
  data: string;
  /** O bloco de antiexemplos do perfil (11/12/2026): os fixos da fundação e os marcados no painel. */
  antiexemplos?: string;
  volumes: { newsletter: { minimo: number; maximo: number }; artigos: number; instagram: number };
  pautas: PautaDoPlano[];
  reels: Array<{ id: string; fonte: string; autor: string | null; titulo: string | null; nota: number; link: string | null; publicado?: string | null; pauta?: string; prioritario?: boolean }>;
  jaUsadas: { newsletter: string[]; artigos: string[]; instagram: string[] };
  /** O que já foi ao feed nos últimos dias (manchete ou primeira linha da legenda): nem pauta nem vídeo repete. */
  noPerfil?: string[];
  reprovacao?: string;
};

/** Pura: quantos veículos diferentes contam o mesmo fato, pelos nomes do título. */
export function veiculosLexicos(titulo: string, doDia: Array<{ titulo: string; dominio: string }>): number {
  const nomes = nomesDoTitulo(titulo);
  if (nomes.size === 0) return 0;
  const dominios = new Set<string>();
  for (const m of doDia) {
    const comuns = [...nomesDoTitulo(m.titulo)].filter((n) => nomes.has(n)).length;
    if (comuns >= Math.min(2, nomes.size) && m.dominio) dominios.add(m.dominio);
  }
  return dominios.size;
}

export const VEICULOS_DA_PAUTA_QUENTE = 3;

/** Quanto tempo um assunto pode ter antes de virar "requentado": hoje e ontem. */
export const IDADE_DO_ASSUNTO_FRESCO_H = 36;

/*
 * Pura: a primeira vez que os nomes do título apareceram na coleta, quando é
 * de antes da janela de hoje e ontem (04/12/2026). A morte de Warren Buffett
 * saiu em 01/12, e em 04/12 a Bloomberg Línea publicou "a vida simples do
 * bilionário": a régua de 36 horas olhava a data da MATÉRIA, que era de hoje,
 * e não a do FATO. Com os mesmos nomes do título (a mesma régua de
 * `veiculosLexicos`), a notícia mais antiga diz desde quando o assunto corre.
 * É informação para o editor, não veto: o Jensen depondo hoje tem nomes de
 * duas semanas atrás e um fato novo.
 */
export function assuntoDesde(
  titulo: string,
  historico: Array<{ titulo: string; publicadoEm: string }>,
  agora: Date = new Date(),
): string | null {
  const nomes = nomesDoTitulo(titulo);
  if (nomes.size === 0) return null;
  let maisAntiga: string | null = null;
  for (const h of historico) {
    if (!h.publicadoEm) continue;
    const comuns = [...nomesDoTitulo(h.titulo)].filter((n) => nomes.has(n)).length;
    if (comuns < Math.min(2, nomes.size)) continue;
    if (!maisAntiga || h.publicadoEm < maisAntiga) maisAntiga = h.publicadoEm;
  }
  if (!maisAntiga) return null;
  const horas = (agora.getTime() - Date.parse(maisAntiga)) / 3_600_000;
  return horas > IDADE_DO_ASSUNTO_FRESCO_H ? maisAntiga : null;
}

/*
 * As duas regras do dono de 04/12/2026, em texto, lidas pelo plano e pelo
 * complemento. A pauta tem de mexer com dinheiro, poder, carreira, negócio,
 * custo de vida ou a relação Brasil e EUA; curiosidade e anedota não entram
 * nem para completar o dia.
 */
export const REGRA_DA_RELEVANCIA =
  "O QUE NÃO ENTRA NEM PARA COMPLETAR O DIA (regra do dono, 04/12/2026): curiosidade e anedota sem efeito na vida, no bolso ou na carreira de quem sonha com os EUA. " +
  "Folclore e bicho (o Pé-Grande, o jacaré no jogo), ritual e brincadeira de político (o perdão do peru de Ação de Graças), discurso ou homenagem de celebridade sem consequência (atriz discursando na Calçada da Fama), " +
  "detalhe de conteúdo de filme, série ou jogo. O NEGÓCIO por trás entra: o faturamento da Rockstar com GTA, Miami transformada para o lançamento do jogo, a bilheteria que move uma empresa. " +
  "A pergunta é sempre: isto muda dinheiro, poder, trabalho, custo de vida ou a relação Brasil e EUA? Se não, fica de fora, mesmo QUENTE e mesmo com gente conhecida. " +
  "ENTRETENIMENTO (07/12/2026, depois de o dono retirar a bilheteria de um filme que \"ninguém conhece\"): filme, série, música e celebridade só entram quando o nome é conhecido do brasileiro comum (Taylor Swift, Marvel, Netflix, um Oscar) E há fato grande (recorde, compra, demissão, processo). " +
  "Ranking semanal de bilheteria, estreia de franquia de nicho e premiere com elenco jovem ficam de fora, mesmo liderando nos EUA. Na dúvida, a pergunta é: um brasileiro que não acompanha cinema reconheceria o nome? Se não, fica de fora.";

/*
 * O termômetro da pauta (10/12/2026, regra do dono): o dia é feito de gente
 * famosa e de grande assunto de massa. A pauta sem nenhum dos dois, sem o
 * Brasil e sem estar QUENTE (o exemplo do dono: "AOC vai disputar o Senado em
 * 2028", o filme que ninguém conhece) só entra quando não há alternativa, e o
 * plano diz isso com todas as letras.
 */
export const REGRA_DA_PAUTA_FRIA =
  "O TERMÔMETRO (regra do dono, 10/12/2026): o dia é feito de GENTE CONHECIDA do brasileiro comum (Trump, Musk, Bill Gates, Bezos, Zuckerberg, Jensen Huang, Sam Altman, Taylor Swift) e de GRANDE ASSUNTO de massa: inteligência artificial e robôs, as big techs (Nvidia, Apple, Google, Microsoft, Amazon, OpenAI, Anthropic, Tesla, SpaceX), a NASA, Wall Street, o dólar, o bitcoin, ataque hacker, e a cultura pop com dinheiro em jogo (a bilheteria de Homem-Aranha ou Vingadores, o GTA 6 e a Take-Two). " +
  "Não é só tecnologia: a pergunta é se o brasileiro que rola o feed reconhece o nome ou o assunto na hora. " +
  "A pauta marcada FRIA (sem gente conhecida, sem grande assunto, sem o Brasil e sem estar QUENTE) é nicho: político americano que o brasileiro não conhece (\"AOC vai disputar o Senado em 2028\"), filme que ninguém conhece, empresa sem nome no Brasil. " +
  "Ela SÓ entra quando não há alternativa melhor na lista, e então o `porque` dela começa com \"FRIA:\" e diz qual falta ela cobre (por exemplo \"FRIA: só sobrou ela de economia, as demais já saíram\"). " +
  "Vale também para os vídeos: Reel de pessoa que o brasileiro não reconhece (analista, deputado, executivo sem nome) só entra sem vídeo melhor, com o `porque` começando com \"FRIA:\".";

export const REGRA_DO_ASSUNTO_ANTIGO =
  "ASSUNTO DESDE dd/mm quer dizer que os mesmos nomes já estavam no noticiário antes de ontem. A pauta só entra se trouxer um FATO NOVO de hoje (um depoimento, uma decisão, um número novo). " +
  "Perfil, retrospectiva, homenagem, \"a vida de\", \"o que se sabe\" e repercussão de um fato de dias atrás não são fato novo: ficam de fora (a morte de Warren Buffett foi em 01/12, e o perfil da vida dele publicado em 04/12 não entra).";

/*
 * O que o público do perfil quer ver (auditoria do Instagram de 02/12/2026).
 * Medido em 124 posts de 26/10 a 02/12: o Brasil nos EUA (Flávio e Eduardo
 * nos EUA, Trump falando do Brasil, Rubio e Lula, dólar) tinha mediana de
 * 2.266 views e era 52% do feed; depois de 10/11 virou 9%, e o lugar foi
 * para notícia de empresa americana sem rosto, com mediana de 265. A conta
 * caiu de 8 a 22 mil de alcance por dia para menos de 2 mil. Contar veículos
 * favorece justamente a notícia de mercado americano, que todo veículo dá;
 * por isso o peso da pauta passou a somar o Brasil e a gente conhecida.
 */
const GANCHO_DO_BRASIL =
  /\b(brasil|brasileir[oa]s?|lula|bolsonaro|moraes|stf|planalto|itamaraty|ibovespa|petrobras|embraer|bradesco|haddad|alckmin|tarcisio|caiado|pix|reais)\b|r\$/;

function semAcento(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/*
 * O perfil é um jornal dos EUA (02/12/2026, regra do dono): o Brasil só vale
 * quando o fato o liga aos Estados Unidos. Notícia só do Brasil (STF, briga
 * política interna, Congresso) não entra, nem com gente conhecida no centro.
 */
const GANCHO_DOS_EUA =
  /\b(eua|estados unidos|american[oa]s?|washington|casa branca|trump|vance|rubio|biden|obama|fed|federal reserve|wall street|nasdaq|nova york|nova iorque|miami|florida|california|texas|vale do silicio|dolar|musk|bezos|zuckerberg|tesla|spacex|nvidia|apple|google|amazon|meta|openai|microsoft)\b|us\$/;

/*
 * Sem política brasileira (09/12/2026, decisão do dono): o perfil é dos EUA e
 * da relação Brasil e EUA. Político brasileiro, eleição, STF e Congresso
 * pesam contra, salvo quando o fato é dinheiro ou acordo entre os dois países
 * (tarifa, comércio, dólar, juros, investimento).
 */
const POLITICO_BRASILEIRO =
  /\b(lula|bolsonaro|flavio|eduardo bolsonaro|michelle bolsonaro|moraes|stf|tse|tarcisio|caiado|nikolas|haddad|alckmin|gleisi|boulos|ciro gomes|hugo motta|alcolumbre)\b/;
const POLITICA_INSTITUCIONAL = /\b(eleicao|eleitoral|campanha|candidat[oa]s?|pesquisa eleitoral|congresso|senado|camara dos deputados|deputad[oa]s?|senador(a|es)?|partido|planalto|impeachment|cpi)\b/;
const ASSUNTO_DE_DINHEIRO = /\b(tarifas?|tarifaco|comercio|comercial|exporta\w*|importa\w*|dolar|cambio|juros|investimentos?|acordo comercial|petroleo|soja|cafe|carne|etanol)\b/;

/** Pura: o fato é política brasileira, fora da linha desde 09/12/2026. */
export function politicaBrasileira(titulo: string, resumo = ""): boolean {
  const texto = semAcento(`${titulo} ${resumo.slice(0, 240)}`);
  const doBrasil = GANCHO_DO_BRASIL.test(texto);
  const politica = POLITICO_BRASILEIRO.test(texto) || (doBrasil && POLITICA_INSTITUCIONAL.test(texto));
  return politica && !ASSUNTO_DE_DINHEIRO.test(texto);
}

/** Pura: se o fato liga o Brasil aos EUA, se é só do Brasil, e se tem gente conhecida no centro. */
export function interesseDoPublico(
  titulo: string,
  resumo = "",
): { brasil: boolean; soBrasil: boolean; famoso: boolean } {
  const texto = semAcento(`${titulo} ${resumo.slice(0, 240)}`);
  const doBrasil = GANCHO_DO_BRASIL.test(texto);
  const dosEua = GANCHO_DOS_EUA.test(texto);
  const soBrasil = doBrasil && !dosEua;
  // O nome inteiro da lista, ou o sobrenome que sozinho identifica ("Musk", "Trump").
  // Sobrenome solto da lista não vale: "Francisco" casaria "São Francisco".
  // A régua de palavras não vê os EUA em todo fato que os tem ("Flávio abraça
  // Jim Caviezel" foi nos EUA e rendeu 10 mil views): SÓ BRASIL é um alerta
  // para o Claude conferir no resumo, e por isso desce pouco e não apaga a fama.
  const famoso =
    FAMOSOS_PARA_O_PUBLICO_BRASILEIRO.some((f) => texto.includes(semAcento(f))) || SOBRENOME_FAMOSO.test(texto);
  return { brasil: doBrasil && dosEua, soBrasil, famoso };
}

const SOBRENOME_FAMOSO =
  /\b(trump|biden|obama|musk|bezos|zuckerberg|buffett|putin|milei|zelensky|netanyahu|macron|lula|bolsonaro|moraes|haddad|alckmin|swift|altman|huang|bill gates|nadella|tim cook)\b/;

/*
 * Grande assunto de massa (10/12/2026, regra do dono): o que o brasileiro
 * reconhece sem precisar de explicação. Em português e em inglês, porque o
 * título da Reuters e da CNBC chega em inglês. "Meta" fica de fora (é "meta"
 * em português) e "AI" só como palavra solta, em maiúscula no título.
 */
const GRANDE_ASSUNTO =
  /\b(inteligencia artificial|artificial intelligence|chatgpt|robos?|robots?|robotaxis?|humanoides?|humanoids?|nvidia|openai|anthropic|meta platforms|facebook|instagram|whatsapp|youtube|tiktok|claude|gemini|apple|iphone|google|microsoft|amazon|tesla|spacex|starlink|nasa|wall street|nasdaq|dow jones|s&p 500|dolar|dollar|bitcoin|criptomoedas?|cripto|crypto|ataques? hackers?|hackers?|ciberataques?|cyberattacks?|ransomware|vazamento de dados|data breach|marvel|vingadores|avengers|homem-aranha|spider-man|bilheteria|box office|gta|rockstar|take-two|netflix|disney)\b/;

const PROVA_DA_PONTE: Record<Ponte, RegExp> = {
  brasil:
    // "r$" fica fora do \b final: entre "$" e o espaço não há fronteira de palavra,
    // e "R$ 57,4 bilhões" nunca casava (14/12/2026).
    /\b(brasil|brazil|brasileir\w*|brazilian\w*|reais|real brasileiro|dolar|dollar|cambio|embraer|petrobras|vale s\.?a|itau|nubank|jbs|ambev|weg|gol|azul|latam|marfrig|suzano|natura|btg|xp inc)\b|\br\$/,
  empresa_ou_produto: GRANDE_ASSUNTO,
  carreira:
    /\b(salari\w*|salary|salaries|wages?|empregos?|empregad\w*|jobs?|vagas? de emprego|demiss\w*|demit\w*|layoffs?|lays? off|contrata\w*|hiring|hires?|profiss\w*|carreira|careers?|trabalhador\w*|workers?|workforce|desemprego|unemployment|h-1b|visto de trabalho)\b/,
  custo_de_vida:
    /\b(precos?|prices?|aluguel|alugueis|rents?|inflacao|inflation|gasolina|gas prices?|custo de vida|cost of living|tarifas?|tariffs?|impostos?|tax|taxes|hipotecas?|mortgages?|seguros?|insurance|plano de saude|passagens?|airfares?|ingressos?|mensalidades?|tuition|aposentadoria|retirement)\b/,
};

export const REGRA_DA_PONTE =
  "PORTA DA RELEVÂNCIA (12/12/2026, regra do dono, depois do Reel de Trump e Warsh: bem feito, e a pauta não interessa ao brasileiro): em cada briefing de `angulos` do plano, diga a `ponte` e a `prova`. " +
  "`ponte`: brasil (o Brasil, o real, o dólar, empresa brasileira), empresa_ou_produto (big tech, marca ou assunto de massa que o brasileiro usa ou conhece), carreira (emprego, salário, demissão, contratação) ou custo_de_vida (preço, aluguel, imposto, tarifa). " +
  "Fama NÃO é ponte: Trump falando do Fed não chega ao brasileiro só por ser Trump. Cadeia de consequência também não (\"o Fed mexe nos juros, que mexem no dólar, que mexe no seu bolso\"): a ligação tem de estar no próprio fato. " +
  "`prova`: um trecho COPIADO do título ou do resumo da pauta (do título do vídeo, no Reel) que mostra a ponte. Se você não acha esse trecho, a pauta não tem ponte: troque por outra ou deixe de fora. Não force.";

/**
 * Pura: a porta da relevância (12/12/2026). Recusa a peça do plano cuja ponte
 * não tem prova literal no texto da própria pauta. Só o plano e o complemento
 * chamam: o link e o vídeo que o dono manda são decisão dele.
 */
export function motivosDaPonte(ids: string[], angulos: Record<string, Angulo> | undefined, textos: Map<string, string>): string[] {
  const motivos: string[] = [];
  for (const id of new Set(ids)) {
    const a = angulos?.[id];
    if (!a) continue; // a falta do briefing já é motivo em motivosDoAngulo
    const troque = "troque a pauta ou retire-a do plano; NÃO reescreva o interessa para caber";
    if (!a.ponte || !PONTES.includes(a.ponte)) {
      motivos.push(`angulos.${id}.ponte: diga por onde o fato chega ao brasileiro (${PONTES.join(", ")}). Sem ponte, ${troque}`);
      continue;
    }
    const prova = semAcento((a.prova ?? "").replace(/\s+/g, " ").trim()).replace(/^["'“”]+|["'“”.]+$/g, "");
    const texto = semAcento((textos.get(id) ?? "").replace(/\s+/g, " "));
    if (prova.length < 3 || !texto.includes(prova)) {
      motivos.push(`angulos.${id}.prova: copie do título ou do resumo o trecho que mostra a ponte "${a.ponte}"; "${a.prova ?? ""}" não está no texto da pauta. Se o trecho não existe, ${troque}`);
      continue;
    }
    if (!PROVA_DA_PONTE[a.ponte].test(prova) && !(a.ponte === "empresa_ou_produto" && /\bAI\b/.test(a.prova ?? ""))) {
      motivos.push(`angulos.${id}.prova: "${a.prova}" não mostra a ponte "${a.ponte}". Fama e cadeia de consequência não contam: ${troque}`);
    }
  }
  return motivos;
}

/** Pura: o fato é de um grande assunto de massa. Ver `GRANDE_ASSUNTO`. */
export function grandeAssunto(titulo: string, resumo = ""): boolean {
  if (/\bAI\b/.test(titulo)) return true;
  return GRANDE_ASSUNTO.test(semAcento(`${titulo} ${resumo.slice(0, 240)}`));
}

/**
 * Pura: o peso da pauta na ordem. Veículos contam até 6; o Brasil ligado aos
 * EUA vale 4, a gente conhecida 2, e o fato sem os EUA à vista perde 3.
 */
export function pesoDaPauta(
  p: Pick<PautaDoPlano, "veiculos" | "brasil" | "soBrasil" | "famoso" | "politicaBr" | "grandeAssunto" | "quente">,
): number {
  if (p.politicaBr) return Math.min(p.veiculos, 6) - 8;
  // 10/12/2026: a gente conhecida subiu de 2 para 3 e o grande assunto vale 2; a fria perde 2.
  return (
    Math.min(p.veiculos, 6) +
    (p.brasil ? 4 : 0) +
    (p.famoso ? 3 : 0) +
    (p.grandeAssunto ? 2 : 0) -
    (p.soBrasil ? 3 : 0) -
    (pautaFria(p) ? 2 : 0)
  );
}

/** Pura: a pauta é nicho (10/12/2026): sem gente conhecida, sem grande assunto, sem o Brasil e sem estar QUENTE. */
export function pautaFria(p: Pick<PautaDoPlano, "veiculos" | "brasil" | "famoso" | "grandeAssunto" | "quente">): boolean {
  const quente = p.quente ?? p.veiculos >= VEICULOS_DA_PAUTA_QUENTE;
  return !quente && !p.brasil && !p.famoso && !p.grandeAssunto;
}

/** Pura: a pauta FRIA escolhida tem de dizer no `porque` que é fria e por que entrou (10/12/2026). */
export function motivosDaPautaFria(ids: string[], pautas: PautaDoPlano[], porque: Record<string, string>, canal: string): string[] {
  const motivos: string[] = [];
  for (const id of ids) {
    const p = pautas.find((x) => x.storyId === id);
    if (!p || !pautaFria(p)) continue;
    const frase = (porque[id] ?? "").trim();
    if (!/^fria\s*:/i.test(frase) || frase.length < 20) {
      motivos.push(
        `${canal}: ${id} é FRIA (sem gente conhecida, sem grande assunto, sem o Brasil, não está QUENTE). Troque por uma pauta mais forte da lista ou, se não há alternativa, comece o porque com "FRIA:" e diga qual falta ela cobre`,
      );
    }
  }
  return motivos;
}

/** Pura: a ordem das pautas no plano e no complemento. Fonte prioritária, depois o peso, depois a nota. */
export function ordemDasPautas(a: PautaDoPlano, b: PautaDoPlano): number {
  return (
    Number(b.prioritaria ?? 0) - Number(a.prioritaria ?? 0) ||
    pesoDaPauta(b) - pesoDaPauta(a) ||
    (b.relevancia ?? 0) - (a.relevancia ?? 0)
  );
}

/**
 * Pura: a lista que o editor-chefe lê, com lugar para todos os assuntos (16/12/2026).
 *
 * A ordem pura por fonte prioritária, cortada em 30, devolvia só Bloomberg,
 * Reuters e Not Journal, quase tudo Nvidia, Trump e bolsa, mesmo com 43 fontes
 * na triagem: o plano não podia escolher o que não via. Agora as fontes
 * prioritárias ocupam até metade da lista, e a outra metade alterna os
 * assuntos (eixo), cada um na ordem de sempre. Falta de um lado, o outro completa.
 */
export function listaVariada(pautas: PautaDoPlano[], quantas: number): PautaDoPlano[] {
  const ordenadas = [...pautas].sort(ordemDasPautas);
  const fortes = ordenadas.filter((p) => Number(p.prioritaria ?? 0) > 0);
  const porEixo = new Map<string, PautaDoPlano[]>();
  for (const p of ordenadas.filter((x) => !(Number(x.prioritaria ?? 0) > 0))) {
    const eixo = p.eixo ?? "outro";
    porEixo.set(eixo, [...(porEixo.get(eixo) ?? []), p]);
  }
  const filas = [...porEixo.values()];
  const outras: PautaDoPlano[] = [];
  for (let i = 0; filas.some((f) => i < f.length); i++) for (const f of filas) if (i < f.length) outras.push(f[i]);
  const metade = Math.ceil(quantas / 2);
  const dasFortes = fortes.slice(0, Math.max(metade, quantas - outras.length));
  return [...dasFortes, ...outras].slice(0, quantas);
}

/** Pura: as marcas da pauta na lista que o Claude lê. */
export function marcasDaPauta(p: PautaDoPlano): string {
  const desde = p.assuntoDesde ? ` | ASSUNTO DESDE ${p.assuntoDesde.slice(8, 10)}/${p.assuntoDesde.slice(5, 7)}` : "";
  return `${desde}${p.quente ? " | QUENTE" : ""}${p.brasil ? " | BRASIL E EUA" : ""}${p.soBrasil ? " | SÓ BRASIL" : ""}${p.famoso ? " | GENTE CONHECIDA" : ""}${p.grandeAssunto ? " | GRANDE ASSUNTO" : ""}${!p.politicaBr && pautaFria(p) ? " | FRIA" : ""}${p.prioritaria ? " | FONTE PRIORITÁRIA" : ""}${p.politicaBr ? " | POLÍTICA BRASILEIRA (fora)" : ""}`;
}
/*
 * O feed é vídeo e carrossel (10/11/2026, decisão do dono): a imagem estática
 * saiu, e o dia levava de 1 a 2 carrosséis, com o resto em Reel de foto.
 *
 * 02/12/2026, depois do benchmark do Not Journal (150 posts: 74% carrossel,
 * 25% vídeo de verdade, nenhum Reel de foto com música): todo post de notícia
 * é carrossel, e o Reel fica para o vídeo de verdade, em `reels`. O carrossel
 * mais curto (capa, um passo e o fechamento) serve à pauta de pouco material,
 * então não há pauta que exija o Reel de foto. Ele só aparece como rede,
 * quando o carrossel não fecha (`agendar.ts`).
 */
export const FORMATO_DO_POST_DE_NOTICIA = "carrossel" as const;

/*
 * 80% Reel, 20% carrossel (09/12/2026, decisão do dono depois da análise do
 * perfil): o crescimento vem do Reel. O post de notícia em "reel" é o mesmo
 * carrossel (capa, passos com foto, fechamento) montado como vídeo, SEM
 * música (`social/reel-do-carrossel.ts`); "carrossel" fica para a pauta que
 * rende guia, comparação ou lista para salvar. O Reel de vídeo de terceiros
 * continua em `reels` e conta como Reel.
 */
export const FORMATOS_DE_NOTICIA = ["reel", "carrossel"] as const;
export const FATIA_DE_CARROSSEL = 0.2;

/** Pura: quantos carrosséis cabem em `pecas` do Instagram (posts e Reels juntos). */
export function tetoDeCarrosseis(pecas: number): number {
  if (pecas <= 0) return 0;
  return Math.max(1, Math.round(pecas * FATIA_DE_CARROSSEL));
}

/** Pura: cada post de notícia sai em "reel" ou "carrossel", e o carrossel não passa do teto. Vale no plano e no complemento. */
export function motivosDeFormato(posts: string[], formatos: Record<string, string>, tetoDeCarrossel = Number.POSITIVE_INFINITY): string[] {
  const motivos: string[] = [];
  for (const id of posts) {
    const f = formatos[id];
    if (!f) motivos.push(`formatos: falta o formato do post ${id} ("reel" ou "carrossel")`);
    else if (!(FORMATOS_DE_NOTICIA as readonly string[]).includes(f)) {
      motivos.push(
        `formatos: ${id} está em "${f}"; o post de notícia sai em "reel" (o carrossel montado como vídeo, sem música, o padrão) ou em "carrossel" (só guia, comparação ou lista para salvar)`,
      );
    }
  }
  const carrosseis = posts.filter((id) => formatos[id] === "carrossel").length;
  if (carrosseis > tetoDeCarrossel) {
    motivos.push(
      `formatos: ${carrosseis} carrossel(éis), o teto é ${tetoDeCarrossel} (metade do Instagram em Reel, metade em carrossel). Passe os outros para "reel"`,
    );
  }
  return motivos;
}

/*
 * Vídeo primeiro (09/11/2026, pedido do dono): o Reel de vídeo, a fala da
 * pessoa legendada, é o formato que mais rende. Com vídeo sugerido, o plano
 * leva até 2 deles, sem passar dos vídeos que existem e deixando ao menos uma
 * vaga do Instagram para os posts.
 */
/*
 * 80% Reel de vídeo e 20% carrossel (09/12/2026, decisão do dono). O Reel é o
 * vídeo de verdade de terceiros; o carrossel é a notícia em slides separados.
 */
// 0.8 até 14/12/2026: com 22 peças na cadência e de 3 a 5 vídeos bons por dia, o
// dia saía com 5 peças. O dono fixou de 10 a 12 por dia, metade Reel e metade
// carrossel, sem o mesmo assunto repetido (ver `redundancia.ts`).
export const FATIA_DE_REELS_DE_VIDEO = 0.5;

/** Quantos Reels de vídeo o dia leva: 80% das peças, limitado ao que há de vídeo sugerido. */
export function reelsDeVideoDoDia(tetoDoInstagram: number): number {
  return tetoDoInstagram <= 1 ? 0 : Math.min(tetoDoInstagram - 1, Math.round(tetoDoInstagram * FATIA_DE_REELS_DE_VIDEO));
}

export function minimoDeReelsDeVideo(sugeridos: number, tetoDoInstagram: number): number {
  return Math.max(0, Math.min(reelsDeVideoDoDia(tetoDoInstagram), sugeridos));
}

/*
 * Teto de carrossel: 20% das peças, e ponto (10/12/2026, regra do dono). Até
 * aqui o carrossel completava o dia quando faltava vídeo, e o dia 10/12 saiu
 * com 12 carrosséis e 1 Reel. Sem vídeo bom, o dia fica com menos peças.
 */
export function tetoDeCarrosseisDoDia(tetoDoInstagram: number, _reelsNoPlano = 0): number {
  return Math.max(1, tetoDoInstagram - reelsDeVideoDoDia(tetoDoInstagram));
}

/*
 * No máximo 2 posts sobre o mesmo assunto no dia (10/12/2026): o dia saiu com
 * três carrosséis do Fed (a alta, o dólar depois da alta, Trump contra o
 * Warsh). O assunto é o nome próprio que se repete nos títulos; Trump, EUA e
 * Brasil ficam de fora da conta, porque estão em fatos diferentes todo dia.
 */
export const MAXIMO_POR_ASSUNTO = 2;
const NOMES_DE_TODO_DIA = new Set(["trump", "donald", "eua", "brasil", "estados", "unidos", "casa", "branca", "governo"]);

// Palavra com maiúscula que não nomeia assunto (início de frase, verbo, artigo, em português e em inglês).
const NAO_E_ASSUNTO = new Set(
  "the a an and of for how why what who when new after over with from into its as at by on in to is are was says said will could may can este esta isso nos nas dos das com para por sem sob apos depois antes entre mais menos como quando onde quem que governo empresa empresas acoes mercado mercados dolar juros alta queda novo nova novos novas veja entenda saiba".split(" "),
);

/** Pura: os nomes próprios do título que dizem o assunto ("fed", "warsh", "nvidia"). */
export function nomesDoAssunto(titulo: string): Set<string> {
  const saida = new Set<string>();
  for (const p of titulo.split(/[^\p{L}\p{N}]+/u).filter(Boolean)) {
    if (!/^\p{Lu}/u.test(p) || p.length < 3) continue;
    const chave = semAcento(p);
    if (!NAO_E_ASSUNTO.has(chave)) saida.add(chave);
  }
  return saida;
}

export function motivosDeAssuntoRepetido(titulos: Array<{ id: string; titulo: string }>): string[] {
  const porNome = new Map<string, string[]>();
  for (const { id, titulo } of titulos) {
    for (const n of nomesDoAssunto(titulo)) {
      if (NOMES_DE_TODO_DIA.has(n)) continue;
      porNome.set(n, [...(porNome.get(n) ?? []), id]);
    }
  }
  const motivos: string[] = [];
  for (const [nome, ids] of porNome) {
    if (new Set(ids).size > MAXIMO_POR_ASSUNTO) {
      motivos.push(`posts: ${new Set(ids).size} posts sobre "${nome}" (${[...new Set(ids)].join(", ")}); o dia leva no máximo ${MAXIMO_POR_ASSUNTO} sobre o mesmo assunto`);
    }
  }
  return motivos;
}

/**
 * Pura: a regra de redundância (14/12/2026) aplicada a posts e Reels escolhidos,
 * mais o que o dia já tem (`noDia`, com as chaves prontas). Ver `redundancia.ts`.
 */
export function motivosDoDiaRedundante(
  posts: string[],
  reels: string[],
  pautas: Array<Pick<PautaDoPlano, "storyId" | "titulo" | "atores">>,
  videos: Array<{ id: string; titulo: string | null; pauta?: string }>,
  noDia: PecaComAssunto[],
): string[] {
  const chavesDaPauta = (p?: Pick<PautaDoPlano, "titulo" | "atores">) =>
    p ? (p.atores?.length ? chavesDosAtores(p.atores) : chavesDosAtores([...nomesDoAssunto(p.titulo)])) : [];
  const conhecidas = new Set([...pautas.flatMap((p) => chavesDaPauta(p)), ...noDia.flatMap((p) => p.chaves)]);
  const novas: PecaComAssunto[] = [
    ...posts.map((id) => ({ id, chaves: chavesDaPauta(pautas.find((p) => p.storyId === id)), novo: true })),
    ...reels.map((id) => {
      const v = videos.find((r) => r.id === id);
      const ligada = v?.pauta ? chavesDaPauta(pautas.find((p) => p.storyId === v.pauta)) : [];
      return { id, chaves: [...new Set([...ligada, ...chavesDoTitulo(v?.titulo ?? "", conhecidas)])], novo: true };
    }),
  ];
  return motivosDeRedundancia([...noDia, ...novas], noDia.length + novas.length);
}

/**
 * A imigração voltou como notícia em 14/12/2026, e não é foco: no máximo uma
 * pauta de imigração (eixo `imigracao`) nos posts do dia.
 */
export const MAXIMO_DE_IMIGRACAO = 1;

export function motivosDeImigracao(posts: string[], pautas: Array<{ storyId: string; eixo?: string | null }>): string[] {
  const ids = posts.filter((id) => pautas.find((p) => p.storyId === id)?.eixo === "imigracao");
  return ids.length > MAXIMO_DE_IMIGRACAO
    ? [`posts: ${ids.length} pautas de imigração (${ids.join(", ")}); imigração entra como notícia, no máximo ${MAXIMO_DE_IMIGRACAO} por dia`]
    : [];
}

/**
 * Pura: quantas peças o Instagram do dia leva (10/11/2026, "pelo menos 5"): o
 * teto da cadência, ou menos quando não há pauta nova nem vídeo para tanto.
 */
export function minimoDoInstagram(
  material: Pick<MaterialDoPlano, "volumes" | "pautas" | "reels" | "jaUsadas">,
  videosQueServem = material.reels.length,
): number {
  const novas = material.pautas.filter((p) => !material.jaUsadas.instagram.includes(p.storyId)).length;
  return Math.min(material.volumes.instagram, novas + Math.min(videosQueServem, reelsDeVideoDoDia(material.volumes.instagram)));
}

export function pautaDoPlano(
  c: CandidataPersistida,
  doDia: Array<{ titulo: string; dominio: string }>,
  publicadoEm: string | null,
  prioritaria: boolean | number = false,
  historico: Array<{ titulo: string; publicadoEm: string }> = [],
  agora: Date = new Date(),
): PautaDoPlano {
  const v = veiculosLexicos(c.title, doDia);
  const desde = assuntoDesde(c.title, historico, agora);
  const interesse = interesseDoPublico(c.title, c.summary ?? "");
  return {
    storyId: c.storyId,
    titulo: c.title,
    fonte: c.sourceDomain,
    publicadoEm,
    eixo: c.classificacao?.eixo ?? null,
    pais: c.classificacao?.pais ?? null,
    relevancia: c.classificacao?.relevancia ?? null,
    veiculos: v,
    ...(v >= VEICULOS_DA_PAUTA_QUENTE ? { quente: true } : {}),
    resumo: (c.summary ?? "").slice(0, 400),
    ...(prioritaria ? { prioritaria } : {}),
    ...(interesse.brasil ? { brasil: true } : {}),
    ...(interesse.soBrasil ? { soBrasil: true } : {}),
    ...(interesse.famoso ? { famoso: true } : {}),
    ...(grandeAssunto(c.title, c.summary ?? "") ? { grandeAssunto: true } : {}),
    ...(politicaBrasileira(c.title, c.summary ?? "") ? { politicaBr: true } : {}),
    ...(c.classificacao?.atores?.length ? { atores: c.classificacao.atores.slice(0, 3) } : {}),
    ...(desde ? { assuntoDesde: desde } : {}),
  };
}

/**
 * As rodadas do dia (17/12/2026, pedido do dono): `settings.rodadas` diz a
 * partir de que hora quantas peças entram, para o dia ser feito aos poucos com
 * a notícia mais nova. Devolve quantas peças o dia deve ter ATÉ agora e quantas
 * rodadas já começaram; null sem rodadas, ou quando o dia pedido não é hoje.
 */
export function alvoAteAgora(
  projeto: Pick<Project, "settings" | "timezone">,
  data?: string,
  agora: Date = new Date(),
): { pecas: number; rodadas: number } | null {
  const bruto = (projeto.settings as Record<string, unknown> | null | undefined)?.rodadas;
  if (!Array.isArray(bruto) || !data) return null;
  const rodadas = bruto
    .filter((r): r is { hora: string; pecas: number } => /^([01]\d|2[0-3]):[0-5]\d$/.test(r?.hora ?? "") && Number.isInteger(r?.pecas) && r.pecas > 0)
    .sort((a, b) => a.hora.localeCompare(b.hora));
  if (!rodadas.length) return null;
  const f = new Intl.DateTimeFormat("sv-SE", { timeZone: projeto.timezone, dateStyle: "short", timeStyle: "short" }).format(agora);
  const [hoje, hora] = f.split(" ");
  if (hoje !== data) return null;
  // Antes da primeira rodada vale a primeira: quem pediu o dia mais cedo não recebe alvo zero.
  const comecadas = Math.max(1, rodadas.filter((r) => r.hora <= hora).length);
  return { pecas: rodadas.slice(0, comecadas).reduce((s, r) => s + r.pecas, 0), rodadas: comecadas };
}

export function volumesDoProjeto(projeto: Pick<Project, "settings" | "timezone">, data?: string, agora?: Date): MaterialDoPlano["volumes"] {
  const c = cadenciaDoProjeto(projeto);
  const alvo = alvoAteAgora(projeto, data, agora);
  const instagram = alvo ? Math.min(alvo.pecas, c.instagram.volume.maximo) : c.instagram.volume.maximo;
  // Com aprovação automática ninguém segura a newsletter de sábado: fora dos dias dela, o plano não a faz.
  const semNewsletter = alvo && data && !(c.newsletter.dias as number[]).includes(new Date(`${data}T12:00:00Z`).getUTCDay());
  return { newsletter: semNewsletter ? { minimo: 0, maximo: 0 } : c.newsletter.volume, artigos: alvo ? Math.min(instagram, c.portal.volume.maximo) : c.portal.volume.maximo, instagram };
}

/** Pura: as regras que não dependem de gosto. Devolve os motivos de recusa, vazio quando passa. */
export function conferirPlano(itens: ItensDoPlano, material: MaterialDoPlano): string[] {
  const motivos: string[] = [];
  const pool = new Set(material.pautas.map((p) => p.storyId));
  const reels = new Set(material.reels.map((r) => r.id));
  const v = material.volumes;

  if (itens.newsletter.length && (itens.newsletter.length < v.newsletter.minimo || itens.newsletter.length > v.newsletter.maximo)) {
    motivos.push(`a newsletter leva de ${v.newsletter.minimo} a ${v.newsletter.maximo} pautas, o plano tem ${itens.newsletter.length}`);
  }
  if (itens.artigos.length > v.artigos) motivos.push(`o portal leva até ${v.artigos} matérias, o plano tem ${itens.artigos.length}`);
  // 10/12/2026: com o Instagram 80% vídeo, o dia tem poucos posts, e a newsletter e o portal
  // não podem depender deles. O plano escolhe as pautas dos dois canais por conta própria.
  const naNewsletter = new Set([...itens.newsletter, ...itens.posts]).size;
  if (naNewsletter < v.newsletter.minimo && pool.size >= v.newsletter.minimo) {
    motivos.push(
      `a newsletter sai com ${naNewsletter} pauta(s) e leva pelo menos ${v.newsletter.minimo}: escolha as pautas dela em newsletter, mesmo as que não viram post`,
    );
  }
  if (itens.artigos.length + itens.posts.length === 0 && pool.size > 0) {
    motivos.push("o portal sai sem matéria: escolha as pautas dele em artigos, mesmo as que não viram post");
  }
  if (itens.posts.length + itens.reels.length > v.instagram) {
    motivos.push(`o Instagram leva até ${v.instagram} peças por dia (posts e Reels juntos), o plano tem ${itens.posts.length + itens.reels.length}`);
  }

  const canais: Array<[keyof Pick<ItensDoPlano, "newsletter" | "artigos" | "posts">, string[]]> = [
    ["newsletter", material.jaUsadas.newsletter],
    ["artigos", material.jaUsadas.artigos],
    ["posts", material.jaUsadas.instagram],
  ];
  for (const [canal, usadas] of canais) {
    const lista = itens[canal];
    if (new Set(lista).size !== lista.length) motivos.push(`${canal}: a mesma pauta duas vezes`);
    // A mesma notícia por duas fontes tem storyIds diferentes e o mesmo título (29/10/2026).
    const titulos = new Map<string, string>();
    for (const id of lista) {
      const t = (material.pautas.find((p) => p.storyId === id)?.titulo ?? "").toLowerCase().normalize("NFD").replace(/[^a-z0-9 ]/g, "").trim();
      if (!t) continue;
      if (titulos.has(t)) motivos.push(`${canal}: ${id} repete a pauta ${titulos.get(t)} (mesmo título); escolha outra`);
      else titulos.set(t, id);
    }
    for (const id of lista) {
      if (!pool.has(id)) motivos.push(`${canal}: ${id} não está entre as pautas aprovadas na triagem`);
      else if (usadas.includes(id)) motivos.push(`${canal}: ${id} já saiu neste canal nos últimos 30 dias`);
    }
  }
  for (const id of itens.reels) if (!reels.has(id)) motivos.push(`reels: ${id} não está entre os vídeos sugeridos`);
  // Vídeo primeiro (09/11/2026): havendo vídeo sugerido, o dia leva Reel de vídeo.
  const minimoDeVideos = minimoDeReelsDeVideo(material.reels.length, v.instagram);
  // 10/11/2026: obrigar o vídeo fez o plano levar vídeo de 28/10 "porque a plataforma exige".
  // Menos vídeo vale quando o plano diz em `porque.reels` por que os sugeridos não servem.
  if (itens.reels.length < minimoDeVideos && (itens.porque?.reels ?? "").trim().length < 15) {
    motivos.push(
      `reels: há ${material.reels.length} vídeo(s) sugerido(s); o dia leva pelo menos ${minimoDeVideos} Reel(s) de vídeo, o plano tem ${itens.reels.length}. Se nenhum serve (velho, repetido, sem notícia), diga por quê em porque.reels`,
    );
  }

  const formatos = itens.formatos ?? {};
  for (const id of Object.keys(formatos)) if (!itens.posts.includes(id)) motivos.push(`formatos: ${id} não está em posts`);
  motivos.push(...motivosDeFormato(itens.posts, formatos));
  // 80/20 (09/12/2026): o carrossel passa de 20% só para completar o vídeo que faltou.
  const tetoDeCarrossel = tetoDeCarrosseisDoDia(v.instagram, itens.reels.length);
  if (itens.posts.length > tetoDeCarrossel) {
    motivos.push(
      `posts: ${itens.posts.length} carrossel(éis); o Instagram é metade Reel de vídeo e metade carrossel, então cabem ${tetoDeCarrossel} por dia. Tire carrossel; sem vídeo bom, o dia fica com menos peças (diga por quê em porque.instagram)`,
    );
  }
  // O vídeo que o plano recusou com motivo (velho, repetido) não conta para o mínimo do dia.
  const videosRecusados = (itens.porque?.reels ?? "").trim().length >= 15;
  const minimoDoDia = minimoDoInstagram(material, videosRecusados ? itens.reels.length : material.reels.length);
  const noInstagram = itens.posts.length + itens.reels.length;
  if (noInstagram < minimoDoDia && (itens.porque?.instagram ?? "").trim().length < 15) {
    motivos.push(
      `o Instagram leva ${minimoDoDia} peças hoje (posts e Reels juntos), o plano tem ${noInstagram}. Complete com pauta quente; se não há pauta que sirva, diga por quê em porque.instagram`,
    );
  }

  const comFoto = new Set([...itens.newsletter, ...itens.artigos, ...itens.posts]);
  for (const id of comFoto) if (!itens.cenas[id]?.consulta) motivos.push(`cenas: falta a busca da foto de contexto de ${id}`);
  for (const id of [...comFoto, ...itens.reels]) if (!itens.porque[id]) motivos.push(`porque: falta a frase de ${id}`);
  motivos.push(...motivosDaPautaFria(itens.posts, material.pautas, itens.porque, "posts"));
  motivos.push(
    ...motivosDeAssuntoRepetido(itens.posts.map((id) => ({ id, titulo: material.pautas.find((p) => p.storyId === id)?.titulo ?? "" }))),
  );
  motivos.push(...motivosDoDiaRedundante(itens.posts, itens.reels, material.pautas, material.reels, []));
  motivos.push(...motivosDeImigracao(itens.posts, material.pautas));

  // O briefing de ângulo (11/12/2026): toda peça diz por que o brasileiro se interessa.
  const titulos = new Map<string, string>([
    ...material.pautas.map((p) => [p.storyId, p.titulo] as [string, string]),
    ...material.reels.map((r) => [r.id, r.titulo ?? ""] as [string, string]),
  ]);
  motivos.push(...motivosDoAngulo([...itens.newsletter, ...itens.artigos, ...itens.posts, ...itens.reels], itens.angulos, titulos));
  // O Reel prova pelo título do vídeo, e pela pauta a que ele está ligado (`pauta` é o storyId).
  const textoDe = new Map(material.pautas.map((p) => [p.storyId, `${p.titulo} ${p.resumo}`] as [string, string]));
  const textosDaPauta = new Map<string, string>([
    ...textoDe,
    ...material.reels.map((r) => [r.id, `${r.titulo ?? ""} ${r.pauta ? (textoDe.get(r.pauta) ?? "") : ""}`] as [string, string]),
  ]);
  motivos.push(...motivosDaPonte([...itens.newsletter, ...itens.artigos, ...itens.posts, ...itens.reels], itens.angulos, textosDaPauta));

  if (comFoto.size === 0 && itens.reels.length === 0) motivos.push("o plano está vazio");
  return motivos;
}

const SYSTEM = [
  "Você é o editor-chefe do eua.journal: notícias dos Estados Unidos para brasileiros que sonham em morar, trabalhar ou investir lá.",
  "Monte o plano de produção do dia a partir das pautas que a triagem aprovou e dos vídeos sugeridos para Reel.",
  "O PERFIL É UM JORNAL DOS EUA, e desde 09/12/2026 SEM POLÍTICA BRASILEIRA (regra do dono). Notícia só do Brasil, sem os Estados Unidos no fato, não entra. Político brasileiro, eleição, campanha, STF, TSE e Congresso também ficam fora, mesmo com os EUA na história (marca POLÍTICA BRASILEIRA): a relação Brasil e EUA entra pelo dinheiro e pelo acordo (tarifa, comércio, exportação, dólar, juros, investimento, empresa brasileira nos EUA), nunca pela disputa política. A marca SÓ BRASIL quer dizer que o título não cita os EUA: confira no resumo.",
  "Critérios, nesta ordem: 1) BRASIL E EUA pelo bolso, o fato que liga o Brasil aos Estados Unidos sem política partidária (tarifa, exportação, dólar e mercado brasileiro reagindo aos EUA, empresa ou profissional brasileiro nos EUA), marcado BRASIL E EUA; 2) GENTE CONHECIDA do público brasileiro no centro (Trump, Musk, Bill Gates, Bezos, Zuckerberg, Jensen Huang, Sam Altman), marcado GENTE CONHECIDA, e GRANDE ASSUNTO de massa (IA e robôs, big techs, NASA, Wall Street, dólar, bitcoin, ataque hacker, Marvel, GTA), marcado GRANDE ASSUNTO; 3) o que está QUENTE (mais veículos contando o mesmo fato; as marcadas QUENTE têm 3 ou mais); 4) utilidade para quem quer trabalhar, investir ou morar nos EUA (profissão em alta, salário, custo de vida, tecnologia, carreira). Variedade de editorias. Imigração entra como NOTÍCIA (regra, prazo, decisão, programa), no máximo 1 por dia, nunca guia de visto.",
  "O QUE O PERFIL NÃO QUER (auditoria de 02/12/2026): notícia de empresa americana sem rosto e sem ligação com o Brasil (balanço de varejista, índice de bolsa batendo recorde, investimento de outro país nos EUA, bilheteria) e vídeo de curiosidade sem notícia (bicho, óvni, desfile) ficaram entre 100 e 300 views, contra mais de 2 mil do Brasil nos EUA. Só entram para completar o dia, nunca na frente de uma pauta marcada BRASIL E EUA ou GENTE CONHECIDA.",
  REGRA_DA_RELEVANCIA,
  REGRA_DA_PAUTA_FRIA,
  REGRA_DO_ASSUNTO_ANTIGO,
  REGRA_DO_ANGULO,
  REGRA_DA_PONTE,
  blocoDaFundacao(),
  "Prefira NARRATIVAS: a história que está andando e rende capítulo (personagem conhecido, conflito, virada, número que surpreende, decisão com consequência), e não o comunicado frio ou a matéria de serviço. Pauta fria só completa o dia.",
  "NEWSLETTER E PORTAL NÃO DEPENDEM DO INSTAGRAM (10/12/2026): com o Instagram 80% vídeo, o dia tem poucos posts, então escolha sempre as pautas da newsletter em `newsletter` e as do portal em `artigos`, inclusive as que não viram post.",
  "Newsletter: as pautas mais fortes do dia, a mais forte primeiro. Matérias do portal: pautas com material para um texto completo e que alguém procuraria no Google. Posts: as mais quentes e visuais, com gente ou marca conhecida no centro. Reels sugeridos (vídeos de terceiros): só vídeo que conte uma notícia, sem humor.",
  "O INSTAGRAM TEM O TETO DE PEÇAS QUE ESTÁ EM VOLUMES (6 por dia desde 16/12/2026, teste do dono: menos peças, só as mais fortes). PELO MENOS METADE mexe com a vida de quem está ou quer ir para os EUA: trabalho, salário, custo de vida, regra nova, imigração como notícia. O resto é gente conhecida com fato grande ou número que surpreende. Sem pauta de vida nos EUA que sirva, diga por quê em porque.vida_nos_eua. As peças são metade Reels de vídeo de terceiros em `reels` (a fala da pessoa, legendada) e metade posts de notícia em `posts`, em carrossel de slides. Os Reels atraem audiência nova: use todo vídeo bom. Quando falta vídeo, o carrossel completa até a metade das peças.",
  "SEM REDUNDÂNCIA (14/12/2026, regra do dono): cada peça é uma notícia DIFERENTE. Abaixo de 10 peças no dia, nenhum assunto se repete (o post da Anthropic e o Reel do CEO da Anthropic no mesmo dia cansam). Com 10 ou mais, o mesmo assunto aparece no máximo 2 vezes, a segunda com um fato novo, e com outras notícias entre as duas. Posts e Reels contam juntos. A variedade de assuntos e de territórios vale mais que dois ângulos da mesma história.",
  "Formato de cada post, em `formatos`: \"carrossel\", a notícia em slides (capa com o protagonista em close, de 1 a 4 passos com foto cada e o fechamento da newsletter), publicada como carrossel. A pauta de pouco material vira o carrossel curto. Não existe vídeo montado com os slides.",
  "SÓ O QUE ESTÁ QUENTE AGORA, de hoje ou de ontem: notícia que requenta fato de dias atrás (mesmo publicada hoje por outro veículo) não entra, vídeo publicado antes de ontem não entra, e nada que já saiu no perfil volta, nem como pauta nem como vídeo. Desdobramento só com fato NOVO de hoje. Sem vídeo novo que sirva, deixe `reels` vazio: não complete com vídeo velho.",
  "VÍDEO DA PAUTA (04/12/2026): o vídeo marcado VÍDEO DA PAUTA é o vídeo cru de um canal da lista (Bloomberg, Reuters, AP, AFP, a Casa Branca, o C-SPAN) sobre uma pauta da lista; prefira-o a qualquer outro. BLOOMBERG E REUTERS na frente (09/12/2026, pedido do dono): entre vídeos de valor parecido, escolha o deles. O marcado REEL EDITADO POR VEÍCULO chega com o logotipo e a legenda do veículo gravados: só entra quando não houver vídeo de canal que sirva.",
  "VÍDEO PRIMEIRO: o Reel de vídeo é o formato que mais rende. Escolha os vídeos sugeridos que contam notícia, os mais quentes e os da Bloomberg e da Reuters (CANAL PRIORITÁRIO) primeiro, um por fato; nunca vídeo velho nem fato que já saiu no perfil só para cumprir a conta.",
  "A HISTÓRIA MAIS QUENTE DO DIA pode sair em dois formatos no Instagram: o post dela em `posts` e um Reel de vídeo sobre ela em `reels` (a fala de quem está no centro da história). É variação, não repetição: cada peça conta um lado.",
  "A mesma pauta pode sair em mais de um canal. O Instagram tem um teto só para posts e Reels juntos.",
  "Para cada pauta, dê em `cenas` a busca em inglês de uma foto de contexto (o lugar, o objeto ou o ambiente do assunto, sem pessoa identificável e sem texto), e em `porque` uma frase dizendo por que ela entra.",
].join("\n");

/** Pura: a linha de um vídeo sugerido, com a data de publicação, para o Claude ver a idade. */
export function linhaDoReel(r: MaterialDoPlano["reels"][number]): string {
  const quando = r.publicado ? ` | publicado ${r.publicado.slice(0, 16).replace("T", " ")} UTC` : "";
  const marca =
    (r.pauta ? ` | VÍDEO DA PAUTA ${r.pauta}` : r.fonte === "instagram" ? " | REEL EDITADO POR VEÍCULO (logo e legenda dele gravados)" : "") +
    (r.prioritario ? " | CANAL PRIORITÁRIO" : "");
  return `- ${r.id} | ${r.fonte} @${r.autor ?? "?"} | nota ${r.nota}${quando}${marca} | ${r.titulo ?? ""} | ${r.link ?? ""}`;
}

/** Pura: o bloco do que já saiu no perfil (10/11/2026: o plano repetia fato publicado). */
export function blocoDoPerfil(noPerfil: string[] | undefined): string {
  if (!noPerfil?.length) return "";
  return `JÁ SAIU NO PERFIL NOS ÚLTIMOS DIAS (nenhuma pauta nem vídeo pode repetir estes FATOS, nem com outra manchete ou outro ângulo; só entra desdobramento com fato NOVO de hoje):\n${noPerfil.map((t) => `- ${t}`).join("\n")}`;
}

function userDoPlano(m: MaterialDoPlano): string {
  const pautas = m.pautas
    .map((p) => `- ${p.storyId} | ${p.titulo} | ${p.fonte ?? "?"} | ${p.eixo ?? "?"}/${p.pais ?? "?"} | relevância ${p.relevancia ?? "?"} | ${p.veiculos} veículo(s)${marcasDaPauta(p)}\n  ${p.resumo}`)
    .join("\n");
  const reels = m.reels.map(linhaDoReel).join("\n");
  return [
    `DATA: ${m.data}`,
    blocoDoPerfil(m.noPerfil),
    `VOLUMES: newsletter ${m.volumes.newsletter.minimo} a ${m.volumes.newsletter.maximo}; portal até ${m.volumes.artigos}; Instagram até ${m.volumes.instagram} (posts e Reels juntos).`,
    `PAUTAS APROVADAS NA TRIAGEM (${m.pautas.length}):\n${pautas || "(nenhuma)"}`,
    m.pautas.some((p) => p.prioritaria)
      ? "FONTE PRIORITÁRIA: o dono quer essas fontes na frente. Entre pautas de valor parecido, escolha a da fonte prioritária, e dê a ela pelo menos um canal quando a pauta se sustentar."
      : "",
    `VÍDEOS SUGERIDOS PARA REEL (${m.reels.length}):\n${reels || "(nenhum)"}`,
    m.antiexemplos ?? "",
    m.reprovacao ? `O DONO REPROVOU O PLANO ANTERIOR. Corrija isto: ${m.reprovacao}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export async function abrirPlano(projeto: Project, plano: PlanoDoDia, material: MaterialDoPlano, tarefas: TarefasStore): Promise<Tarefa> {
  return tarefas.abrir({
    projectId: projeto.id,
    editionDate: plano.data,
    tipo: TIPO_DO_PLANO,
    chave: `plano-${plano.data}`,
    instrucao: { system: SYSTEM, user: userDoPlano(material), orientacao: "Responda SÓ com o JSON do esquema.", reparos: 0 },
    material: { ...material, planoId: plano.id } as unknown as Record<string, unknown>,
    esquema: ESQUEMA,
  });
}

/** Pura: o plano novo com os extras do anterior (formato, cena e frase de cada um). */
export function comExtrasDe(novo: ItensDoPlano, anterior: ItensDoPlano | undefined): ItensDoPlano {
  const extras = (anterior?.extras ?? []).filter((id) => !novo.posts.includes(id));
  if (!extras.length) return novo;
  const de = <T>(mapa: Record<string, T> | undefined) => Object.fromEntries(extras.filter((id) => mapa?.[id] !== undefined).map((id) => [id, mapa![id]]));
  return {
    ...novo,
    extras,
    formatos: { ...de(anterior?.formatos), ...(novo.formatos ?? {}) },
    cenas: { ...de(anterior?.cenas), ...novo.cenas },
    porque: { ...de(anterior?.porque), ...novo.porque },
    angulos: { ...de(anterior?.angulos), ...(novo.angulos ?? {}) },
  };
}

export type DepsDoPlano = {
  tarefas: TarefasStore;
  planos: PlanosStore;
  /** Põe o plano na fila de aprovação (ramo `plano`). */
  enfileirar: (plano: PlanoDoDia) => Promise<void>;
  /** O revisor de perecidade (16/12/2026). Ausente, o plano passa como antes. */
  perecidade?: (tarefa: Tarefa, data: string, ids: string[], instagram?: { ids: string[]; justificativa?: string }) => Promise<DesfechoDaPerecidade>;
};

export async function entregarPlano(
  tarefa: Tarefa,
  resultado: unknown,
  quem: string,
  deps: DepsDoPlano,
): Promise<
  | { ok: true; desfecho: "plano_na_fila"; planoId: string }
  | { ok: true; desfecho: "revisar_perecidade"; tarefa: Tarefa }
  | { ok: true; desfecho: "reparar"; tarefa: Tarefa; motivos: string[] }
> {
  const material = tarefa.material as unknown as MaterialDoPlano & { planoId: string };
  const lido = ItensDoPlanoSchema.safeParse(resultado);
  const motivos = lido.success ? conferirPlano(lido.data, material) : [`a resposta não cabe no esquema do plano: ${lido.error.issues[0]?.message ?? ""}`];
  if (!lido.success || motivos.length) {
    return { ok: true, desfecho: "reparar", motivos, tarefa: await deps.tarefas.pedirReparo(tarefa.id, resultado, motivos, quem) };
  }
  // A data do FATO de cada peça, antes de o plano chegar ao dono (16/12/2026).
  const idade = await deps.perecidade?.(tarefa, material.data, [...pautasDoPlano(lido.data), ...lido.data.reels], {
    ids: [...lido.data.posts, ...lido.data.reels],
    justificativa: lido.data.porque?.vida_nos_eua,
  });
  if (idade?.tipo === "vencidas") {
    return { ok: true, desfecho: "reparar", motivos: idade.motivos, tarefa: await deps.tarefas.pedirReparo(tarefa.id, resultado, idade.motivos, quem) };
  }
  await deps.tarefas.entregar(tarefa.id, resultado, quem);
  if (idade?.tipo === "revisar") return { ok: true, desfecho: "revisar_perecidade", tarefa: idade.tarefa };
  // O link que o dono mandou antes do plano (10/11/2026) continua no dia: o plano proposto não o apaga.
  const anterior = await deps.planos.porId(material.planoId);
  const plano = await deps.planos.atualizar(material.planoId, {
    itens: comExtrasDe(lido.data, anterior?.itens),
    estado: "aguardando",
    etapa: "aguardando_aprovacao",
    motivo: null,
    tarefaId: tarefa.id,
  });
  await deps.enfileirar(plano);
  return { ok: true, desfecho: "plano_na_fila", planoId: plano.id };
}

/**
 * A reprovação do plano no painel: a mesma tarefa volta ao Claude com o motivo.
 * `renovar` relê os vídeos sugeridos e o feed (10/11/2026): sem isso o plano
 * refeito voltava com os mesmos vídeos de 28/10 que motivaram a reprovação.
 */
export async function reabrirPlano(
  plano: PlanoDoDia,
  motivo: string,
  deps: Pick<DepsDoPlano, "tarefas" | "planos"> & {
    renovar?: (pautas: MaterialDoPlano["pautas"]) => Promise<Pick<MaterialDoPlano, "reels" | "noPerfil">>;
  },
): Promise<Tarefa | null> {
  const tarefa = plano.tarefaId ? await deps.tarefas.porId(plano.tarefaId) : null;
  if (!tarefa) return null;
  // As pautas do plano vão junto (12/12/2026): é com elas que o vídeo da pauta é ligado pelo título.
  const novos = deps.renovar ? await deps.renovar((tarefa.material as unknown as MaterialDoPlano).pautas ?? []) : {};
  const material = { ...(tarefa.material as unknown as MaterialDoPlano), ...novos, reprovacao: motivo };
  await deps.planos.atualizar(plano.id, { estado: "reprovado", etapa: "plano", motivo });
  return deps.tarefas.pedirReparo(
    tarefa.id,
    tarefa.resultado,
    [`[PAINEL] ${motivo}`],
    "painel",
    { system: SYSTEM, user: userDoPlano(material), orientacao: "Responda SÓ com o JSON do esquema." },
    deps.renovar ? (material as unknown as Record<string, unknown>) : undefined,
  );
}

/*
 * Quantos vídeos o plano lê e quantos mostra (12/12/2026). A lista cortava os
 * 12 de nota maior direto no banco, e a nota não mede notícia: Reel de
 * curiosidade de perfil de jornal entra com 60, e o vídeo da Bloomberg com o
 * mesmo título de uma pauta do plano entrava com 37 e nunca chegava ao
 * editor. O dia 13/12 saiu sem Reel com bons vídeos no banco. Agora o plano
 * lê muitos, liga cada um à pauta pelo título e ordena pelo que interessa.
 */
export const REELS_LIDOS_PARA_O_PLANO = 80;
export const REELS_NO_PLANO = 20;

const PALAVRA_VAZIA = new Set(["with", "from", "that", "this", "what", "will", "have", "about", "after", "says", "said", "para", "como", "pelo", "pela", "sobre", "mais", "news", "live", "video", "full", "episode"]);

function palavrasDoTitulo(t: string): Set<string> {
  return new Set(
    semAcento(t.toLowerCase())
      .replace(/[’'`]/g, "")
      .split(/[^a-z0-9$%]+/)
      .filter((w) => w.length >= 4 && !PALAVRA_VAZIA.has(w)),
  );
}

/**
 * Pura: a pauta do dia que o vídeo conta, pelo título (12/12/2026). Vale o
 * título igual, ou três palavras ou mais em comum cobrindo 70% do título mais
 * curto. A régua é estreita de propósito: vídeo ligado à pauta errada ganha a
 * marca VÍDEO DA PAUTA e passa na frente.
 */
export function pautaDoVideo(titulo: string | null, pautas: Array<{ storyId: string; titulo: string }>): string | undefined {
  if (!titulo) return undefined;
  const v = palavrasDoTitulo(titulo);
  if (v.size === 0) return undefined;
  let melhor: { storyId: string; cobertura: number } | undefined;
  for (const p of pautas) {
    const q = palavrasDoTitulo(p.titulo);
    if (q.size === 0) continue;
    const comuns = [...v].filter((w) => q.has(w)).length;
    const cobertura = comuns / Math.min(v.size, q.size);
    if (comuns >= 3 && cobertura >= 0.7 && (!melhor || cobertura > melhor.cobertura)) melhor = { storyId: p.storyId, cobertura };
  }
  return melhor?.storyId;
}

// Programa inteiro e compilação não são um fato: o Reel é uma fala de 15 a 45 s.
const PROGRAMA_INTEIRO = /\b(full episode|full show|roundup|closing bell|reuters world news|live:|livestream|ao vivo)/i;

/** Pura: quanto o vídeo vale para o plano, além da nota (12/12/2026). */
export function pesoDoVideo(r: { fonte: string; titulo: string | null; nota: number; pauta?: string; prioritario?: boolean }): number {
  const titulo = r.titulo ?? "";
  const texto = semAcento(titulo.toLowerCase());
  let peso = Number(r.nota) / 10;
  if (r.pauta) peso += 100;
  if (r.prioritario) peso += 30;
  if (grandeAssunto(titulo)) peso += 20;
  if (interesseDoPublico(titulo).famoso) peso += 15;
  if (PROVA_DA_PONTE.brasil.test(texto) || PROVA_DA_PONTE.carreira.test(texto) || PROVA_DA_PONTE.custo_de_vida.test(texto)) peso += 10;
  if (r.fonte === "instagram") peso -= 40;
  if (PROGRAMA_INTEIRO.test(titulo)) peso -= 30;
  return peso;
}

export function reelsDoPlano(
  lista: CandidatoDeReel[],
  pautas: Array<{ storyId: string; titulo: string }> = [],
  limite = REELS_NO_PLANO,
): MaterialDoPlano["reels"] {
  /*
   * O vídeo da pauta primeiro, depois Bloomberg e Reuters (09/12/2026), depois
   * o grande assunto e a gente conhecida; o Reel pronto de perfil de jornal,
   * com o logotipo e a legenda do veículo gravados (04/12/2026), por último.
   */
  const prioritario = (r: CandidatoDeReel) => canalDoCandidato(r.metricas)?.prioritario === true;
  return lista
    .map((r, i) => {
      const gravada = typeof r.metricas?.pauta === "string" ? r.metricas.pauta : undefined;
      const pauta = gravada ?? (r.fonte === "instagram" ? undefined : pautaDoVideo(r.titulo, pautas));
      const item = {
        id: r.id, fonte: r.fonte, autor: r.autor, titulo: r.titulo, nota: r.nota, link: r.permalink, publicado: r.publicadoEm,
        ...(pauta ? { pauta } : {}),
        ...(prioritario(r) ? { prioritario: true } : {}),
      };
      return { item, peso: pesoDoVideo(item), i };
    })
    .sort((a, b) => b.peso - a.peso || a.i - b.i)
    .slice(0, limite)
    .map((x) => x.item);
}
