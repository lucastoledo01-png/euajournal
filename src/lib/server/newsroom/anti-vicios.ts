import { dolarEmPortugues, realComDuasCasas } from "../editorial/dolar-em-portugues";

/**
 * Remove os sinais que denunciam texto de IA, depois da geração.
 *
 * O prompt já pede. Isto garante. É a mesma divisão de sempre neste projeto:
 * pedido reduz a frequência, código fecha o caminho. E aqui a diferença
 * importa, porque o travessão é o tell mais visível de todos. Uma edição
 * inteira bem escrita perde credibilidade em uma frase que abre com traço
 * longo.
 *
 * O que este módulo NÃO faz: reescrever. Estrutura como "não é X, é Y" exige
 * refazer a frase, e uma substituição automática produziria texto pior que o
 * original. Isso fica com o prompt e com a revisão humana.
 */

/**
 * Traço longo (—) e médio (–) viram pontuação de gente.
 *
 * A escolha entre vírgula e ponto não é arbitrária: travessão em português
 * costuma fazer um de dois papéis, e cada um pede uma pontuação diferente.
 *
 * - Par de travessões cercando um trecho: é aposto, vira vírgula.
 * - Travessão solto no meio da frase: é pausa forte, vira vírgula também, que
 *   preserva a leitura sem cortar o período em dois pedaços truncados.
 *
 * Cortar em ponto seria mais "limpo" e produziria frases órfãs começando com
 * minúscula. Vírgula erra menos.
 */
export function semTravessao(texto: string): string {
  if (!texto) return texto;

  return (
    texto
      // Travessão com espaço dos dois lados: pausa. Vira vírgula.
      .replace(/\s+[—–]\s+/g, ", ")
      // Colado na palavra (intervalo, "2020—2024"): vira hífen.
      .replace(/(\S)[—–](\S)/g, "$1-$2")
      // Sobras nas pontas.
      .replace(/^[—–]\s*/gm, "")
      .replace(/\s*[—–]$/gm, "")
      .replace(/[—–]/g, "-")
      // A troca pode gerar ", ," ou " ,". Limpa.
      .replace(/,\s*,/g, ",")
      .replace(/\s+,/g, ",")
      .replace(/,\s*\./g, ".")
      // E pode gerar ".," quando o travessão vinha logo depois de um ponto,
      // que é o caso da assinatura: "Até amanhã. — imigra.us" virava
      // "Até amanhã., imigra.us" e ia assim para a caixa de entrada.
      .replace(/\.\s*,\s*/g, ". ")
  );
}

/**
 * Percorre um objeto aplicando a limpeza em toda string.
 *
 * Desde 06/10/2026 também escreve o dólar como "US$ 250.000" (ver
 * `dolarEmPortugues`). Não é vício de linguagem, é grafia, mas mora aqui
 * porque este é o único ponto por onde passa toda copy em português depois da
 * geração: newsletter, artigo, post, legenda e carrossel. Uma regra de forma
 * aplicada em um caminho só é uma regra que vaza pelos outros.
 */
/*
 * "Amazon, dos EUA, prepara..." (10/12/2026): empresa americana que o
 * brasileiro conhece já situa a notícia, e o aposto ", dos EUA," é enchimento
 * que o dono já tinha recusado em 08/12 ("as empresas americanas de Musk").
 * Sai só o aposto entre vírgulas colado no nome da empresa.
 */
const EMPRESAS_QUE_JA_SITUAM =
  "Amazon|Google|Apple|Microsoft|Meta|Nvidia|Tesla|SpaceX|OpenAI|Anthropic|Netflix|Disney|Broadcom|Intel|AMD|IBM|Oracle|Boeing|Walmart|Starbucks|McDonald's|Coca-Cola|JPMorgan|Goldman Sachs|Uber|Airbnb";
const APOSTO_DOS_EUA = new RegExp(`\\b(${EMPRESAS_QUE_JA_SITUAM})(?:,\\s*(?:dos|nos) EUA,|\\s*\\(EUA\\))`, "g");

/*
 * O veículo no fim do título (15/12/2026, regra do dono): "..., diz Bloomberg"
 * vira só o fato, e a fonte fica na legenda. Só a cauda de um texto sem ponto
 * final, que é a forma de título: na legenda a frase termina em ponto e fica.
 */
const VEICULOS = "Bloomberg|Reuters|CNBC|CNN|Axios|Fortune|Forbes|Politico|Semafor|The Verge|Business Insider|Wall Street Journal|WSJ|New York Times|NYT|Washington Post|Financial Times|AP|Associated Press|BBC|Fox Business|Fox News|NBC|ABC|CBS|TechCrunch|Variety|ESPN|Valor|Folha|Estadão|G1|Exame|Not Journal";
const VEICULO_NO_FIM = new RegExp(`,\\s*(?:diz|dizem|segundo|aponta|apontam|informa|revela|afirma|de acordo com)(?:\\s+(?:a|o|as|os))?\\s+(?:${VEICULOS})\\s*$`, "i");

/*
 * A fonte sem nome no fim do título (16/12/2026, regra do dono): "..., diz
 * startup dos EUA" não informa nada. Só quem não tem nome: "diz estudo" e
 * "diz Musk" ficam, porque dizem de onde vem o fato.
 */
const FONTE_SEM_NOME_NO_FIM =
  /,\s*(?:diz|segundo|aponta|informa|revela|afirma|de acordo com)(?:\s+(?:a|o|uma|um))?\s+(?:startup|empresa|companhia|site|jornal|revista|agência|portal|reportagem)(?:\s+(?:americana?|dos EUA|nos EUA))?\s*$/i;

export function semVeiculoNoTitulo(titulo: string): string {
  return titulo.replace(VEICULO_NO_FIM, "").replace(FONTE_SEM_NOME_NO_FIM, "").trimEnd();
}

/**
 * "Nos EUA", "dos EUA" ou "americano" no título, sem o Brasil no fato: quase
 * sempre enchimento (regra 8 do dono). É pergunta, não veredito: às vezes o
 * país é parte do fato, e quem escreve decide.
 */
export function paisDeEnchimento(titulo: string): string | null {
  if (/brasil/i.test(titulo)) return null;
  return titulo.match(/\b(?:nos|dos) (?:EUA|Estados Unidos)\b|\bamerican[oa]s?\b/i)?.[0] ?? null;
}

export function semEuaDeEnchimento(texto: string): string {
  return texto.replace(APOSTO_DOS_EUA, "$1").replace(/(\b(?:do|da) (?:Google|Amazon|Apple|Microsoft|Meta|Nvidia|Tesla|OpenAI)),\s*dos EUA\b(?!,)/g, "$1");
}

export function limparVicios<T>(valor: T): T {
  if (typeof valor === "string") return semEuaDeEnchimento(realComDuasCasas(dolarEmPortugues(semTravessao(valor)))) as unknown as T;

  if (Array.isArray(valor)) {
    return valor.map((v) => limparVicios(v)) as unknown as T;
  }

  if (valor && typeof valor === "object") {
    const saida: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(valor as Record<string, unknown>)) {
      saida[k] = limparVicios(v);
    }
    return saida as T;
  }

  return valor;
}
