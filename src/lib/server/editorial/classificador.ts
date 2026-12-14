import { z } from "zod";
import { callOpenAIJSON } from "../newsroom/ai-provider";
import type { ConfigEditorial } from "./config";
import { MOTIVOS } from "./config";
import {
  EIXOS_DA_CITACAO,
  LINHA_PADRAO,
  REGRA_EIXO,
  REGRA_LEITURA,
  REGRA_PAIS,
  eixosDoBrasil,
  leitorVigente,
  regraDoRecorte,
  relevanciaVigente,
  type LinhaDoProjeto,
} from "./linha-editorial";
import type { Motivo } from "./config";
import type { Entidades } from "./fingerprint";

/**
 * Classificação editorial da pauta, antes de escrever.
 *
 * A ordem aqui é deliberada: classificar primeiro, escrever depois. Filtrar
 * durante a redação levaria o modelo a maquiar uma pauta ruim para ela caber
 * na linha editorial, e a linha é de seleção, não de maquiagem. Notícia
 * negativa sobre os EUA não entra; ela não é reescrita para parecer boa.
 *
 * A classificação sai do modelo, não de lista de palavras. Uma lista diria que
 * "deportação" é negativo e erraria a matéria sobre uma decisão que barra
 * deportação. O que a lista faz bem é outra coisa: nada.
 *
 * Entidades saem na mesma chamada porque são a mesma leitura do texto, e
 * porque a camada de repetição por ator e acontecimento depende delas.
 */

/**
 * Lista de texto tolerante ao que o modelo devolve de verdade.
 *
 * Com um ator só, ele escreve `"atores": "USCIS"` em vez de `["USCIS"]`. Isso
 * derrubava o lote inteiro na validação: dois lotes por rodada, vinte pautas
 * jogadas fora e pagas. O formato certo continua sendo a lista; aqui só se
 * aceita o singular sem perder as outras dezoito.
 */
const listaDeTexto = z.preprocess(
  (v) => {
    if (typeof v === "string") return v.trim() ? [v] : [];
    if (Array.isArray(v)) return v.filter((x) => typeof x === "string");
    return [];
  },
  z.array(z.string()).default([])
);

/**
 * Amostragem do classificador, e o que a medição mostrou sobre ela.
 *
 * O problema é real e está medido: 120 candidatas, coletadas UMA vez e
 * classificadas três, aprovaram 17, 11 e 26. A relevância mudou em 64% delas,
 * os atores em 42%, e a decisão de entrar ou não virou em 24%, com dois terços
 * das viradas LONGE do piso, não em cima dele. `pais` e `imigracao`, que são
 * categóricos, não variaram uma única vez: o que oscila é o juízo graduado,
 * que é exatamente o que decide a edição.
 *
 * Duas saídas por parâmetro foram testadas, e nenhuma serve:
 *
 *   `temperature: 0` derruba a chamada inteira. O modelo em uso responde
 *   "does not support 0 with this model. Only the default (1) value is
 *   supported", e o resultado foi três rodadas com zero candidatas
 *   classificadas.
 *
 *   `seed` é aceito e NÃO resolveu. Com semente fixa e a mesma entrada, as
 *   três rodadas aprovaram 8, 5 e 19, com a relevância ainda mudando em 67%.
 *   A semente é melhor esforço, e neste modelo, com prompt longo e em lote,
 *   ela não segura o julgamento.
 *
 * Por isso o padrão é não mandar nada, que é o comportamento de sempre. O
 * caminho que sobra não é de parâmetro: é classificar uma vez, PERSISTIR, e
 * reusar a classificação nos dois canais e nos dias seguintes. Aí a variação
 * deixa de existir para uma candidata já vista, e a discussão passa a ser
 * sobre a qualidade de um sorteio só.
 *
 * Os dois valores continuam ligáveis por ambiente, para quando o modelo mudar:
 *   EDITORIAL_CLASSIFIER_SEED=20260906
 *   EDITORIAL_CLASSIFIER_TEMPERATURE=0
 */
export function amostragemDeJulgamento(
  env: Record<string, string | undefined> = process.env
): { temperature?: number; seed?: number } {
  const t = Number(env.EDITORIAL_CLASSIFIER_TEMPERATURE);
  const semente = Number(env.EDITORIAL_CLASSIFIER_SEED);

  return {
    ...(Number.isFinite(t) && t >= 0 ? { temperature: t } : {}),
    ...(Number.isFinite(semente) ? { seed: semente } : {}),
  };
}

export const ClassificacaoSchema = z.object({
  id: z.string(),
  /** EUA, Brasil ou outro. "outro" cobre terceiro país e assunto sem país. */
  pais: z.enum(["EUA", "Brasil", "outro"]),
  /** A pauta trata de imigração, visto, status ou vida do imigrante? */
  imigracao: z.boolean(),
  /**
   * Como a notícia chega ao leitor brasileiro que acompanha os EUA. Não é o
   * tom do texto: é o efeito do fato sobre a vida, o bolso ou o plano dele.
   */
  leitura: z.enum(["oportunidade", "neutra", "desfavoravel"]),
  /*
   * As editorias da publicação, e elas mudaram em 16/09/2026.
   *
   * Eram cinco, e as cinco eram de imigração: oportunidade, processo,
   * decisao_judicial, custo_de_vida e deterioracao_brasil. O produto era uma
   * publicação sobre visto, e o dono repositionou: os Estados Unidos para
   * brasileiros, com economia, trabalho, política, tecnologia e cultura, e a
   * imigração como UMA editoria entre elas.
   *
   * O `imigracao` booleano continua existindo logo acima, e é ele que o teto
   * do feed usa para a imigração não voltar a ocupar o dia inteiro.
    *
   * Em 05/10/2026 imigração saiu da pauta. O booleano e o eixo ficam, e
   * agora servem para `decidirPauta` recusar.
   */
  eixo: z.enum([
    "economia",
    "trabalho",
    "custo_de_vida",
    "politica",
    "tecnologia",
    "cultura",
    /*
     * Segurança entrou em 17/09/2026, por pedido do dono, e não é detalhe de
     * taxonomia. O contraste de segurança é um dos motivos pelos quais o
     * leitor pensa em morar nos EUA, e sem editoria própria essa pauta caía em
     * "cultura", onde disputava o mesmo teto de três com comportamento e
     * esporte, e quase sempre perdia.
     */
    "seguranca",
    "imigracao",
    "brasil",
    "outro",
  ]),
  /**
   * O que aconteceu de fato: um ato, ou alguém falando sobre um ato.
   *
   * A distinção existe porque "declaração vale pouco" é regra grossa demais.
   * O presidente anunciar oficialmente uma medida é ato. Um candidato criticar
   * a medida do adversário é fala. Os dois chegam ao feed como notícia, e só
   * um deles é fato novo.
   */
  natureza: z.enum(["official_action", "political_statement", "outro"]).default("outro"),
  /*
   * Os três campos do recorte de 06/10/2026 (`linha-editorial.ts`).
   *
   * Opcionais, e não `.default(false)`: `.default()` torna o campo
   * obrigatório no tipo de SAÍDA e quebra todo literal de classificação que
   * já existe (armadilha registrada em `decisoes.md`). E a classificação
   * persistida antes desta data não os tem; ausente é `false`, que é a linha
   * de antes. O `.catch` aceita o `null` que o modelo às vezes devolve.
   */
  /** A notícia é, no essencial, a fala entre aspas de uma pessoa famosa. */
  citacao_de_famoso: z.boolean().optional().catch(undefined),
  /** Quem fala, quando é citação de famoso: é a foto que o post procura. */
  quem_fala: z.string().optional().catch(undefined),
  /**
   * O assunto é política ou eleição brasileira, inclusive quando quem fala é
   * de fora (Trump comentando o segundo turno). É o que a abertura eleitoral
   * lê, porque nesse caso o país da notícia pode sair "EUA".
   */
  politica_brasileira: z.boolean().optional().catch(undefined),
  /** 0 a 10, o quanto interessa a um brasileiro que acompanha os EUA. */
  relevancia: z.number().min(0).max(10),
  atores: listaDeTexto,
  lugares: listaDeTexto,
  acontecimento: listaDeTexto,
  justificativa: z.string().default(""),
});

export type Classificacao = z.infer<typeof ClassificacaoSchema>;

export const RespostaDoClassificadorSchema = z.object({
  pautas: z.array(ClassificacaoSchema),
});

export type PautaClassificavel = {
  id: string;
  titulo: string;
  descricao: string;
  fonte: string;
  url: string;
};

/*
 * O prompt recebe a linha do PROJETO (06/10/2026), e ela entra na assinatura
 * da classificação persistida (`assinaturaDoClassificador` hasheia este
 * texto): abrir ou fechar a política brasileira reclassifica as candidatas
 * da janela, em vez de reaproveitar o veredito da régua anterior.
 */
export function montarSystemDoClassificador(linha: LinhaDoProjeto = LINHA_PADRAO): string {
  return `
Você classifica notícias.

${leitorVigente()}

Para cada notícia, devolva:

${REGRA_PAIS}

imigracao: true quando a notícia trata de visto, green card, cidadania, asilo, fronteira, USCIS, consulado, status migratório, trabalho de estrangeiro ou vida de imigrante nos EUA.

${REGRA_LEITURA}

${REGRA_EIXO}

${relevanciaVigente()}

${regraDoRecorte(linha)}

politica_brasileira: true quando o assunto é política ou eleição brasileira (governo, Congresso, partidos, candidatos, campanha, TSE, STF decidindo sobre política), inclusive quando quem fala é de fora do Brasil. false nos demais casos.

O que decide a nota é o fato, não a conclusão. Não force leitura negativa: se a notícia brasileira traz um dado bom ou neutro, classifique como está. A publicação compara Brasil e Estados Unidos com números, não com adjetivos, e não adota lado partidário: o texto não torce por partido, político nem corrente. Fora da abertura eleitoral descrita abaixo, o assunto é o efeito prático sobre a vida de quem decide ficar ou sair.

natureza: o que a notícia registra.
- "official_action": um ato. Decisão, assinatura, sanção, votação, publicação de regra, anúncio oficial de órgão ou autoridade sobre a própria competência, dado estatístico divulgado, medida que entrou em vigor. Vale a relevância do fato, que pode ser alta.
- "political_statement": alguém falando sobre um ato. Crítica, promessa de campanha, opinião, ataque, reação, entrevista, declaração eleitoral, pesquisa de intenção de voto. Ainda que o assunto seja importante, o fato novo aqui é só a fala.
- "outro": o que não for nem um nem outro.

Um anúncio oficial do presidente sobre uma medida do próprio governo é "official_action". Um candidato criticando essa medida é "political_statement". A mesma história contada pelo lado do ato ("Senado aprova fim da cobrança de 20%") é ato; contada pelo lado da fala ("Fulano critica o fim da cobrança") é fala.

atores: órgãos, empresas, tribunais e pessoas citados. Nomes curtos, como aparecem ("USCIS", "ICE", "Suprema Corte", "STF").
lugares: cidades, estados e países citados.
acontecimento: 1 a 3 substantivos do que aconteceu ("prorrogação", "liminar", "prisão", "aumento de taxa").

justificativa: uma frase curta explicando a leitura escolhida.

Classifique o que está escrito. Não deduza intenção, não suavize e não agrave. Devolva JSON: {"pautas": [...]} com um objeto por notícia, preservando o "id" recebido.
`.trim();
}

/**
 * Quanto texto o classificador enxerga de cada pauta.
 *
 * Era 600, e o verificador lia 2500 do mesmo texto. A `guarda.ts` já entregava
 * 4000 caracteres da matéria enriquecida para a segunda classificação, com um
 * comentário dizendo que ela existe para "julgar o texto que existe, e não o
 * que o agregador resumiu"; este corte anulava aquilo em silêncio.
 *
 * A consequência aparecia no fim do funil: os conflitos por
 * `relevancia_no_piso` eram o sistema descobrindo, tarde, que a classificação
 * tinha sido feita sobre um texto truncado. Numa pauta do DHS, os 1900
 * caracteres que só o verificador viu continham a liminar que suspendia a
 * regra inteira.
 *
 * O número é o mesmo do verificador de propósito. Os dois julgam o mesmo
 * texto, ou a divergência entre eles não significa nada.
 */
export const LIMITE_DO_RESUMO = 2500;

export function montarUserDoClassificador(pautas: PautaClassificavel[]): string {
  const lista = pautas
    .map(
      (p) =>
        `id: ${p.id}\ntitulo: ${p.titulo}\nfonte: ${p.fonte}\nurl: ${p.url}\nresumo: ${p.descricao.slice(0, LIMITE_DO_RESUMO)}`
    )
    .join("\n\n---\n\n");

  return `Classifique as ${pautas.length} notícias abaixo.\n\n${lista}`;
}

/**
 * Quantas pautas por chamada.
 *
 * Mandar as 201 candidatas de uma vez devolveu 38 classificadas, sem erro: o
 * modelo simplesmente parou no meio e o JSON veio válido e curto. Como pauta
 * sem classificação é recusada por precaução, isso jogaria fora 80% da coleta
 * todo dia, e o log diria apenas "não classificada".
 */
const PAUTAS_POR_CHAMADA = 20;

/**
 * E quanto texto por chamada.
 *
 * O teto de 20 pautas foi calibrado quando cada resumo tinha 600 caracteres:
 * 12 mil no total, e o modelo respondia inteiro. Ao subir o resumo para 2500
 * para o classificador ler o mesmo que o verificador, 20 pautas viraram 50 mil
 * caracteres e o modelo voltou a parar no meio, exatamente como descrito
 * acima. Na medição de sete dias isso apareceu como 45 pautas
 * `REJECT_UNCLASSIFIED`, contra 1 antes.
 *
 * Contar pauta não protege de nada: o que estoura é o texto. O lote fecha por
 * quantidade OU por caracteres, o que vier primeiro, e o orçamento é o mesmo
 * volume que já funcionava.
 */
const CARACTERES_POR_CHAMADA = 13_000;

/**
 * O que uma pauta ocupa no prompt.
 *
 * Uma pauta sozinha maior que o orçamento ainda entra: o corte de
 * `LIMITE_DO_RESUMO` já limita o pior caso, e deixá-la de fora seria recusá-la
 * por tamanho. Os 120 cobrem os rótulos do formato (`id:`, `titulo:`, `fonte:`,
 * `url:`, `resumo:`) e o separador entre pautas.
 */
function custoEmCaracteres(pauta: PautaClassificavel): number {
  return Math.min(pauta.descricao.length, LIMITE_DO_RESUMO) + pauta.titulo.length + 120;
}
/** Chamadas simultâneas. Acima disso a API começa a devolver 429. */
const CHAMADAS_EM_PARALELO = 4;

/**
 * Classifica todas as pautas, em lotes.
 *
 * Um lote que falha não derruba os outros: ele volta como pauta ausente do
 * mapa, e quem chama recusa essas pautas por falta de classificação. Seguir
 * sem classificação seria publicar sem o filtro editorial, que é o contrário
 * do que este módulo existe para fazer.
 */
export async function classificarPautas(
  pautas: PautaClassificavel[],
  env: Record<string, string | undefined> = process.env,
  fetcher: typeof fetch = fetch,
  /** A linha do projeto (06/10/2026). Ausente, a de antes. */
  linha: LinhaDoProjeto = LINHA_PADRAO,
): Promise<{
  classificacoes: Map<string, Classificacao>;
  custoUsd: number;
  /**
   * Tokens gastos, separados do custo de propósito.
   *
   * `custoUsd` sai de uma tabela de preço escrita no código para os modelos da
   * família 4o. O modelo configurado hoje é outro, então aquele número é uma
   * referência, não uma fatura. Token é medida, e é o que serve para projetar
   * custo com o preço real de quem estiver atendendo.
   */
  tokens: { prompt: number; completion: number; total: number };
  lotesComFalha: string[];
  /** Quanto o retry dos ids ausentes custou e recuperou. */
  diagnostico: { ausentesNaPrimeira: number; reclassificados: number; chamadasDeRetry: number };
}> {
  if (pautas.length === 0) {
    return {
      classificacoes: new Map(),
      custoUsd: 0,
      tokens: { prompt: 0, completion: 0, total: 0 },
      lotesComFalha: [],
      diagnostico: { ausentesNaPrimeira: 0, reclassificados: 0, chamadasDeRetry: 0 },
    };
  }

  /*
   * O mesmo default do verificador, de propósito.
   *
   * Aqui era "gpt-4o-mini" e no `ai-provider.ts` era "gpt-4o". Em produção as
   * duas variáveis estão definidas e apontam para o mesmo modelo, então não
   * havia sintoma; em qualquer ambiente sem elas (CI, contêiner novo, dry-run
   * de máquina limpa) classificador e verificador rodavam em classes
   * diferentes de modelo, e toda divergência entre os dois virava ruído.
   */
  const modelo = env.OPENAI_MODEL_TRIAGE || "gpt-4o";
  const lotes: PautaClassificavel[][] = [];
  let atual: PautaClassificavel[] = [];
  let caracteres = 0;
  for (const pauta of pautas) {
    const custo = custoEmCaracteres(pauta);
    if (atual.length > 0 && (atual.length >= PAUTAS_POR_CHAMADA || caracteres + custo > CARACTERES_POR_CHAMADA)) {
      lotes.push(atual);
      atual = [];
      caracteres = 0;
    }
    atual.push(pauta);
    caracteres += custo;
  }
  if (atual.length > 0) lotes.push(atual);

  const mapa = new Map<string, Classificacao>();
  const lotesComFalha: string[] = [];
  let custoUsd = 0;
  const tokens = { prompt: 0, completion: 0, total: 0 };

  const chamarLote = async (lote: PautaClassificavel[], nome: string) => {
    try {
      const { data, usage } = await callOpenAIJSON<unknown>(
        [
          { role: "system", content: montarSystemDoClassificador(linha) },
          { role: "user", content: montarUserDoClassificador(lote) },
        ],
        modelo,
        env,
        fetcher,
        amostragemDeJulgamento(env),
      );

      const parsed = RespostaDoClassificadorSchema.safeParse(data);
      if (!parsed.success) {
        return {
          erro: `${nome}: formato inválido, ${parsed.error.issues[0]?.message ?? ""}`,
          custo: usage.estimatedCostUsd,
          usage,
          itens: [] as Classificacao[],
        };
      }
      return { erro: null, custo: usage.estimatedCostUsd, usage, itens: parsed.data.pautas };
    } catch (erro) {
      return {
        erro: `${nome}: ${(erro as Error).message}`,
        custo: 0,
        usage: null,
        itens: [] as Classificacao[],
      };
    }
  };

  const somar = (r: Awaited<ReturnType<typeof chamarLote>>) => {
    custoUsd += r.custo;
    if (r.usage) {
      tokens.prompt += r.usage.promptTokens;
      tokens.completion += r.usage.completionTokens;
      tokens.total += r.usage.totalTokens;
    }
    if (r.erro) lotesComFalha.push(r.erro);
    for (const c of r.itens) mapa.set(c.id, c);
  };

  for (let i = 0; i < lotes.length; i += CHAMADAS_EM_PARALELO) {
    const rodada = lotes.slice(i, i + CHAMADAS_EM_PARALELO);
    const respostas = await Promise.all(rodada.map((lote, j) => chamarLote(lote, `lote ${i + j + 1}`)));
    for (const r of respostas) somar(r);
  }

  /*
   * Os ids que o modelo simplesmente não devolveu.
   *
   * O lote volta com JSON válido e mais curto que o pedido, sem erro nenhum, e
   * as pautas ausentes são recusadas por precaução mais adiante, como
   * `REJECT_UNCLASSIFIED`. Na medição de sete dias isso apareceu como 42
   * pautas num relatório e 5 no seguinte, com o mesmo código: a omissão é
   * intermitente, e uma segunda tentativa costuma pegar.
   *
   * Repetir o lote inteiro seria pagar de novo por tudo que já veio. Aqui só os
   * ausentes voltam, uma vez. Se ainda faltarem, ficam sem classificação, que é
   * o comportamento antigo e continua sendo o certo: seguir sem classificação
   * seria publicar sem o filtro editorial.
   */
  const ausentes = pautas.filter((p) => !mapa.has(p.id));
  const diagnostico = { ausentesNaPrimeira: ausentes.length, reclassificados: 0, chamadasDeRetry: 0 };

  if (ausentes.length > 0) {
    console.warn(
      `[CLASSIFICADOR] ${ausentes.length} de ${pautas.length} pautas voltaram sem classificação. ` +
        `Repetindo só as ausentes, uma vez.`,
    );

    const lotesDeRetry: PautaClassificavel[][] = [];
    let atualRetry: PautaClassificavel[] = [];
    let caracteresRetry = 0;
    for (const pauta of ausentes) {
      const custo = custoEmCaracteres(pauta);
      if (
        atualRetry.length > 0 &&
        (atualRetry.length >= PAUTAS_POR_CHAMADA || caracteresRetry + custo > CARACTERES_POR_CHAMADA)
      ) {
        lotesDeRetry.push(atualRetry);
        atualRetry = [];
        caracteresRetry = 0;
      }
      atualRetry.push(pauta);
      caracteresRetry += custo;
    }
    if (atualRetry.length > 0) lotesDeRetry.push(atualRetry);

    diagnostico.chamadasDeRetry = lotesDeRetry.length;

    for (let i = 0; i < lotesDeRetry.length; i += CHAMADAS_EM_PARALELO) {
      const rodada = lotesDeRetry.slice(i, i + CHAMADAS_EM_PARALELO);
      const respostas = await Promise.all(
        rodada.map((lote, j) => chamarLote(lote, `retry ${i + j + 1}`)),
      );
      for (const r of respostas) somar(r);
    }

    diagnostico.reclassificados = ausentes.filter((p) => mapa.has(p.id)).length;
    console.log(
      `[CLASSIFICADOR] Retry recuperou ${diagnostico.reclassificados} de ${ausentes.length} ` +
        `em ${diagnostico.chamadasDeRetry} chamada(s).`,
    );
  }

  return { classificacoes: mapa, custoUsd, tokens, lotesComFalha, diagnostico };
}

export function entidadesDaClassificacao(c: Classificacao): Entidades {
  return { atores: c.atores, lugares: c.lugares, acontecimento: c.acontecimento };
}

export type DecisaoEditorial = {
  aprovada: boolean;
  motivo: Motivo;
  explicacao: string;
};

/**
 * A regra de seleção.
 *
 * Notícia desfavorável sobre os EUA não entra. Isso é decisão do dono da
 * publicação, tomada depois de eu levantar o custo de o leitor ficar sem
 * informação relevante para decidir a mudança, e reafirmada. Fica registrada
 * aqui como regra explícita, com código próprio no log, para que o efeito
 * dela seja auditável e reversível numa linha, em vez de virar um viés
 * espalhado pelos prompts.
 *
 * Sobre o Brasil, o negativo entra: é o outro lado da mesma comparação.
 */
export function decidirPauta(c: Classificacao, config: ConfigEditorial): DecisaoEditorial {
  /*
   * Imigração saiu da linha em 05/10/2026 e VOLTOU em 14/12/2026, por decisão
   * do dono: a notícia de imigração entra com a régua de qualquer notícia, e o
   * guia de visto vale 0 pela regra do prompt. O teto de uma peça por dia mora
   * no plano do motor Claude (`motivosDeImigracao`). O motivo
   * REJECT_IMMIGRATION_OFF_LINE fica no catálogo para as linhas antigas.
   */

  if (c.pais === "EUA" && c.leitura === "desfavoravel") {
    return {
      aprovada: false,
      motivo: MOTIVOS.REJEITADO_EUA_NEGATIVO,
      explicacao: `EUA com leitura desfavorável: ${c.justificativa || "sem justificativa"}`,
    };
  }

  /*
   * O recorte do projeto (06/10/2026, `linha-editorial.ts`). Calculado aqui,
   * depois das duas recusas que nenhum modo abre: imigração e notícia ruim
   * dos EUA continuam fora, inclusive na eleição e na citação de famoso.
   */
  const linha = config.linha ?? LINHA_PADRAO;
  const politicaAberta = linha.politicaBrasileira === "eleicao" && ehPoliticaBrasileira(c);
  const citacao = ehCitacaoDeFamoso(c);

  /*
   * Fala não vale o que o ato vale.
   *
   * A régua não é "declaração é irrelevante": anúncio oficial também sai da
   * boca de alguém e é ato. O que perde peso é a fala SOBRE o ato, que em ano
   * eleitoral enche o feed e leva a publicação para dentro da disputa
   * partidária. O teto deixa passar a fala que for excepcional e mantém o
   * resto abaixo do piso.
   *
   * Duas falas deixaram de ter teto em 06/10/2026, por decisão do dono: a
   * citação de famoso sobre economia, trabalho, tecnologia ou os EUA, que é
   * formato próprio (25% do Not Journal), e a política brasileira durante a
   * abertura eleitoral, em que a fala do candidato É a notícia. As duas
   * continuam precisando do piso de relevância.
   */
  const falaQueEntra = c.natureza === "political_statement" && (citacao || politicaAberta);
  const relevanciaEfetiva =
    c.natureza === "political_statement" && !falaQueEntra
      ? Math.min(c.relevancia, config.tetoDeDeclaracao)
      : c.relevancia;

  const piso = config.relevanciaMinima;
  if (relevanciaEfetiva < piso) {
    const porDeclaracao = c.natureza === "political_statement" && c.relevancia >= piso;
    return {
      aprovada: false,
      // A declaração que só caiu por causa do teto tem código próprio: ela é
      // recorte editorial, não nota baixa. Ver MOTIVOS em config.ts.
      motivo: porDeclaracao ? MOTIVOS.REJEITADO_DECLARACAO : MOTIVOS.REJEITADO_RELEVANCIA,
      explicacao: porDeclaracao
        ? `declaração política, relevância ${c.relevancia} limitada a ${relevanciaEfetiva}, abaixo do piso ${piso}`
        : `relevância ${c.relevancia} abaixo do piso ${piso}`,
    };
  }

  /*
   * A abertura eleitoral vale qualquer que seja o país que o modelo deu: o
   * Trump comentando o segundo turno sai "EUA", e a reação de alguém de fora,
   * "outro". O que decide é o assunto, e o assunto é a política brasileira.
   */
  if (politicaAberta) {
    return {
      aprovada: true,
      motivo: MOTIVOS.APROVADO_POLITICA_BRASIL,
      explicacao: `política brasileira na abertura eleitoral, país ${c.pais}, eixo ${c.eixo}, leitura ${c.leitura}, relevância ${c.relevancia}`,
    };
  }

  if (c.pais === "Brasil") {
    // Assunto brasileiro só entra pelo eixo que interessa ao leitor que
    // pensa em sair: instituição, tributo, economia, segurança. Notícia
    // brasileira qualquer não é pauta desta publicação. Desde 06/10/2026 os
    // eixos dependem do modo do projeto (`eixosDoBrasil`); o padrão é a
    // lista de sempre.
    const noEixo = eixosDoBrasil(linha).has(c.eixo);
    if (!noEixo) {
      return {
        aprovada: false,
        motivo: MOTIVOS.REJEITADO_EIXO_BRASIL,
        explicacao: `Brasil fora do eixo editorial (eixo ${c.eixo}, política brasileira "${linha.politicaBrasileira}")`,
      };
    }
    return {
      aprovada: true,
      motivo:
        c.leitura === "desfavoravel"
          ? MOTIVOS.APROVADO_DESAFIO_BRASIL
          : MOTIVOS.APROVADO_CONTEXTO_BRASIL,
      explicacao: `Brasil, eixo ${c.eixo}, leitura ${c.leitura}, relevância ${c.relevancia}`,
    };
  }

  if (c.pais === "outro") {
    // Geopolítica do mundo sem os EUA no centro fica fora (06/10/2026): é o
    // classificador quem diz "outro" quando os EUA não são o ator.
    return {
      aprovada: false,
      motivo: MOTIVOS.REJEITADO_SEM_CLASSIFICACAO,
      explicacao: "fora de EUA e Brasil",
    };
  }

  if (falaQueEntra && citacao) {
    return {
      aprovada: true,
      motivo: MOTIVOS.APROVADO_CITACAO_DE_FAMOSO,
      explicacao: `citação de ${c.quem_fala}, eixo ${c.eixo}, relevância ${c.relevancia}`,
    };
  }

  return {
    aprovada: true,
    motivo: MOTIVOS.APROVADO_OPORTUNIDADE_EUA,
    explicacao: `EUA, leitura ${c.leitura}, eixo ${c.eixo}, relevância ${c.relevancia}`,
  };
}

/**
 * Política brasileira, pelo campo próprio OU pelo par país e eixo: o modelo às
 * vezes marca um e esquece o outro, a mesma razão do booleano de imigração.
 */
export function ehPoliticaBrasileira(c: Pick<Classificacao, "politica_brasileira" | "pais" | "eixo">): boolean {
  return c.politica_brasileira === true || (c.pais === "Brasil" && c.eixo === "politica");
}

/**
 * Citação de famoso que entra como formato: marcada, com quem fala nomeado, e
 * num eixo da publicação. Sem o nome não há foto da pessoa nem atribuição, e
 * o formato não existe sem os dois.
 */
export function ehCitacaoDeFamoso(c: Pick<Classificacao, "citacao_de_famoso" | "quem_fala" | "eixo">): boolean {
  return c.citacao_de_famoso === true && Boolean(c.quem_fala?.trim()) && EIXOS_DA_CITACAO.has(c.eixo);
}

/* ------------------------------------------------------------------ */
/* Extração de entidade sobre material já publicado                    */
/* ------------------------------------------------------------------ */

const EntidadesExtraidasSchema = z.object({
  pautas: z.array(
    z.object({
      id: z.string(),
      atores: listaDeTexto,
      lugares: listaDeTexto,
      acontecimento: listaDeTexto,
    })
  ),
});

export function montarSystemDoExtratorDeEntidades(): string {
  return `
Você extrai entidades de notícias já publicadas, para um índice interno.

Para cada item, devolva:

atores: órgãos, empresas, tribunais, cargos e pessoas que PARTICIPAM do fato, como aparecem no texto ("USCIS", "ICE", "STF", "Suprema Corte"). NÃO inclua o veículo que publicou nem quem apenas noticiou o fato: jornal, agência, site e revista ficam de fora, mesmo citados no texto. Se o único nome do texto for o do veículo, a lista fica vazia.
lugares: cidades, estados e países CITADOS no texto recebido.
acontecimento: 1 a 3 substantivos do que aconteceu, usando as palavras do próprio texto ("prorrogação", "liminar", "prisão", "aumento de taxa").

Regra única e absoluta: só entra o que está escrito no material recebido. Não deduza o órgão responsável, não complete o país, não infira o tipo de evento a partir do assunto. Se o texto não diz, a lista fica vazia. Lista vazia é resposta correta.

Devolva JSON: {"pautas": [{"id": "...", "atores": [], "lugares": [], "acontecimento": []}]}, preservando o id recebido.
`.trim();
}

export async function extrairEntidades(
  pautas: Array<{ id: string; titulo: string; resumo: string; fonte: string }>,
  env: Record<string, string | undefined> = process.env,
  fetcher: typeof fetch = fetch
): Promise<{ entidades: Map<string, Entidades>; custoUsd: number; tokens: number; falhas: string[] }> {
  const saida = new Map<string, Entidades>();
  const falhas: string[] = [];
  let custoUsd = 0;
  let tokens = 0;

  if (pautas.length === 0) return { entidades: saida, custoUsd, tokens, falhas };

  /*
   * O mesmo default do verificador, de propósito.
   *
   * Aqui era "gpt-4o-mini" e no `ai-provider.ts` era "gpt-4o". Em produção as
   * duas variáveis estão definidas e apontam para o mesmo modelo, então não
   * havia sintoma; em qualquer ambiente sem elas (CI, contêiner novo, dry-run
   * de máquina limpa) classificador e verificador rodavam em classes
   * diferentes de modelo, e toda divergência entre os dois virava ruído.
   */
  const modelo = env.OPENAI_MODEL_TRIAGE || "gpt-4o";

  for (let i = 0; i < pautas.length; i += PAUTAS_POR_CHAMADA) {
    const lote = pautas.slice(i, i + PAUTAS_POR_CHAMADA);
    const corpo = lote
      .map((p) => `id: ${p.id}\ntitulo: ${p.titulo}\nfonte: ${p.fonte}\ntexto: ${p.resumo.slice(0, 800)}`)
      .join("\n\n---\n\n");

    try {
      const { data, usage } = await callOpenAIJSON<unknown>(
        [
          { role: "system", content: montarSystemDoExtratorDeEntidades() },
          { role: "user", content: `Extraia as entidades dos ${lote.length} itens abaixo.\n\n${corpo}` },
        ],
        modelo,
        env,
        fetcher,
        amostragemDeJulgamento(env),
      );

      custoUsd += usage.estimatedCostUsd;
      tokens += usage.totalTokens;

      const parsed = EntidadesExtraidasSchema.safeParse(data);
      if (!parsed.success) {
        falhas.push(`lote ${i / PAUTAS_POR_CHAMADA + 1}: ${parsed.error.issues[0]?.message ?? "formato"}`);
        continue;
      }

      for (const p of parsed.data.pautas) {
        saida.set(p.id, {
          atores: p.atores,
          lugares: p.lugares,
          acontecimento: p.acontecimento,
        });
      }
    } catch (erro) {
      falhas.push(`lote ${i / PAUTAS_POR_CHAMADA + 1}: ${(erro as Error).message}`);
    }
  }

  return { entidades: saida, custoUsd, tokens, falhas };
}
