import { semVeiculoNoTitulo } from "@/lib/server/newsroom/anti-vicios";
import { z } from "zod";
import { REGRAS_DO_DONO_PARA_A_MANCHETE } from "@/lib/server/social/manchete";

/**
 * O agente da manchete do post (08/12/2026).
 *
 * O dono: "agente para headline do post ... deve parar o scrolling, ter aida,
 * chamar atenção". Dois papéis separados, adaptados de
 * charlie947/social-media-skills (licença MIT):
 *
 *   hook-generator   a ESCRITA devolve, além da manchete, seis variações, uma
 *                    por ângulo, todas presas ao pacote factual: a melhor
 *                    manchete raramente é a primeira que sai.
 *   post-scorer      uma tarefa SEPARADA dá nota a todas (sem saber qual é a
 *                    original), calibrada pelo que mais e menos rendeu no
 *                    nosso perfil nos últimos 60 dias. "Um avaliador generoso
 *                    é inútil": a régua é a conta, não o gosto.
 *
 * A fidelidade é portão, não nota: variação que afirma o que o pacote não diz
 * sai antes da soma. E a escolhida ainda passa pelas guardas deterministas
 * da esteira; se nenhuma passar, fica a manchete que a auditoria aprovou.
 */

export const TIPO_DA_AVALIACAO = "avaliar_manchete" as const;

/** Os ângulos das variações: cada um é uma porta diferente para o mesmo fato. */
export const ANGULOS = [
  { id: "numero", como: "o número mais forte do pacote abre a frase (valor, percentual, recorde)" },
  { id: "conflito", como: "quem enfrenta quem, ou o que está em disputa" },
  { id: "pessoa", como: "a pessoa conhecida do público brasileiro no centro, fazendo ou dizendo algo" },
  { id: "consequencia", como: "o efeito concreto que o pacote afirma (no dinheiro, no emprego, no Brasil)" },
  { id: "contraste", como: "o antes e o depois, ou o esperado contra o que aconteceu" },
  { id: "curiosidade", como: "o detalhe mais surpreendente do pacote, dito por inteiro, sem esconder o fato" },
] as const;

export const VariacoesSchema = z
  .array(z.object({ angulo: z.string(), texto: z.string().min(10).max(200) }))
  .max(8)
  .optional()
  .describe("Seis variações da manchete, uma por ângulo, todas seguindo as mesmas regras da manchete e presas ao pacote.");

export type Variacao = { angulo: string; texto: string };

export const BLOCO_DAS_VARIACOES =
  "AS VARIAÇÕES DA MANCHETE (campo variacoes_de_manchete): além da `headline`, escreva SEIS outras manchetes para a mesma capa, " +
  "uma por ângulo, cada uma seguindo TODAS as regras de manchete acima e afirmando só o que o pacote factual afirma:\n" +
  ANGULOS.map((a) => `- ${a.id}: ${a.como}`).join("\n") +
  "\nA manchete tem de parar o dedo de quem rola o feed: atenção na primeira palavra, o fato inteiro na frase. " +
  "Nada de pergunta, de esconder o fato para criar mistério, nem de adjetivo no lugar do número. " +
  "Uma avaliação separada escolhe a melhor entre a sua `headline` e as seis.";

/** Pura: as variações que a escrita entregou, limpas e sem repetir a manchete. */
export function lerVariacoes(resultado: unknown, headline: string): Variacao[] {
  const bruto = (resultado as { variacoes_de_manchete?: unknown } | null)?.variacoes_de_manchete;
  if (!Array.isArray(bruto)) return [];
  // Item a item: uma variação torta não derruba as outras.
  const lidas = bruto.flatMap((x) => {
    const v = z.object({ angulo: z.string(), texto: z.string().min(10).max(200) }).safeParse(x);
    return v.success ? [v.data] : [];
  });
  const vistas = new Set([normalizar(headline)]);
  const saida: Variacao[] = [];
  for (const v of lidas) {
    const texto = semVeiculoNoTitulo(v.texto.replace(/\s+/g, " ").trim());
    const chave = normalizar(texto);
    if (!texto || vistas.has(chave)) continue;
    vistas.add(chave);
    saida.push({ angulo: v.angulo.trim().slice(0, 30), texto });
  }
  return saida.slice(0, 6);
}

const normalizar = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim();

// ---------------------------------------------------------------------------
// A avaliação
// ---------------------------------------------------------------------------

const Nota = z.number().int().min(1).max(10);

export const AvaliacaoDaMancheteSchema = z.object({
  notas: z
    .array(
      z.object({
        indice: z.number().int().min(0),
        fiel: z.boolean().describe("false se a manchete afirma, sugere ou exagera algo que o pacote factual não diz."),
        clareza: Nota.describe("Um brasileiro que nunca ouviu falar do assunto entende o fato numa leitura rápida no celular. Uma ideia só, palavras comuns, de preferência até 14 palavras. Termo técnico, produto com dois nomes, duas ações na mesma frase ou ter de reler: no máximo 5."),
        gancho: Nota.describe("Para o dedo no feed: atenção na abertura, tensão ou número forte, sem esconder o fato."),
        regras_do_dono: Nota.describe("Cumpre as regras do dono: sujeito nomeado, pessoa apresentada, métrica da variação, referência conhecida, e nada de \"nos EUA\" ou \"dos EUA\" de enchimento (o perfil já é dos EUA; o país só entra quando é parte do fato). Manchete com o país de enchimento perde ao menos 3 pontos aqui, e o mesmo vale para o veículo no título (\"diz Bloomberg\", \"segundo a Reuters\"): a fonte vai na legenda."),
        publico: Nota.describe("Fala com o que o nosso público mostrou que quer (ver a calibração): Brasil, gente conhecida, dinheiro."),
        motivo: z.string().max(240).describe("Uma frase: o ponto mais forte e o mais fraco."),
      }),
    )
    .min(1),
});

export type AvaliacaoDaManchete = z.infer<typeof AvaliacaoDaMancheteSchema>;

export const ESQUEMA_DA_AVALIACAO = z.toJSONSchema(AvaliacaoDaMancheteSchema, { io: "input" }) as Record<string, unknown>;

/** Clareza e gancho pesam igual desde 16/12/2026: a manchete que para o dedo e precisa ser relida perde o leitor. */
export function totalDaNota(n: AvaliacaoDaManchete["notas"][number]): number {
  return 1.5 * n.clareza + 1.5 * n.gancho + n.regras_do_dono + n.publico;
}

export type CandidataDaManchete = { indice: number; texto: string; angulo: string };

/**
 * Pura: as candidatas da melhor para a pior, só as fiéis. A original vence o
 * empate: trocar só vale quando a nota é de fato maior.
 */
export function ordemDasCandidatas(candidatas: CandidataDaManchete[], avaliacao: AvaliacaoDaManchete, indiceDaOriginal: number): CandidataDaManchete[] {
  const nota = new Map(avaliacao.notas.map((n) => [n.indice, n]));
  return candidatas
    .filter((c) => nota.get(c.indice)?.fiel === true)
    .sort((a, b) => {
      const d = totalDaNota(nota.get(b.indice)!) - totalDaNota(nota.get(a.indice)!);
      if (d !== 0) return d;
      return (a.indice === indiceDaOriginal ? -1 : 0) - (b.indice === indiceDaOriginal ? -1 : 0);
    });
}

/**
 * Pura: a ordem em que as candidatas aparecem para o avaliador. Alfabética, e
 * nunca "a original primeiro": quem avalia não pode saber qual o redator
 * escolheu.
 */
export function candidatasParaAvaliar(original: string, variacoes: Variacao[]): { candidatas: CandidataDaManchete[]; indiceDaOriginal: number } {
  const todas = [{ texto: original, angulo: "original" }, ...variacoes].sort((a, b) => a.texto.localeCompare(b.texto, "pt-BR"));
  const candidatas = todas.map((c, indice) => ({ indice, texto: c.texto, angulo: c.angulo }));
  return { candidatas, indiceDaOriginal: candidatas.find((c) => c.angulo === "original")!.indice };
}

export type CalibracaoDoPerfil = {
  /** As manchetes que mais renderam, com o número que as pôs ali. */
  melhores: Array<{ manchete: string; engajamento: number; formato: string }>;
  piores: Array<{ manchete: string; engajamento: number; formato: string }>;
};

export function instrucaoDaAvaliacao(entrada: {
  candidatas: CandidataDaManchete[];
  pacote: unknown;
  calibracao: CalibracaoDoPerfil | null;
  recentes: string[];
  naoRepetir?: string;
}): Record<string, unknown> {
  const system =
    "Você é o avaliador de manchetes do perfil @eua.journal no Instagram: notícia dos Estados Unidos para brasileiros. " +
    "Você não escreveu nenhuma das manchetes. Dê nota como um editor exigente: um avaliador generoso é inútil, " +
    "e nota 8 ou mais é rara. Julgue a fidelidade só pelo pacote factual.";
  const linhas = (xs: Array<{ manchete: string; engajamento: number; formato: string }>) =>
    xs.map((x) => `- (${x.engajamento}, ${x.formato.toLowerCase()}) ${x.manchete}`).join("\n");
  const calibracao = entrada.calibracao
    ? "CALIBRAÇÃO, o que o NOSSO público respondeu nos últimos 60 dias (engajamento = curtidas + 3 x comentários):\n" +
      `As que mais renderam:\n${linhas(entrada.calibracao.melhores)}\n` +
      `As que menos renderam:\n${linhas(entrada.calibracao.piores)}\n` +
      "Use isto para o critério `publico`: o padrão das que renderam, não o assunto exato.\n\n"
    : "";
  const recentes = entrada.recentes.length
    ? `MANCHETES DOS ÚLTIMOS DIAS NO PERFIL (a candidata que repete a forma ou o fato de uma delas perde em gancho):\n${entrada.recentes
        .slice(0, 15)
        .map((m) => `- ${m}`)
        .join("\n")}\n\n`
    : "";
  const user =
    `CANDIDATAS:\n${entrada.candidatas.map((c) => `[${c.indice}] ${c.texto}`).join("\n")}\n\n` +
    `PACOTE FACTUAL:\n${JSON.stringify(entrada.pacote)}\n\n` +
    calibracao +
    recentes +
    `${REGRAS_DO_DONO_PARA_A_MANCHETE}\n\n` +
    "Dê nota a TODAS as candidatas, uma entrada por índice. `fiel` é portão: qualquer afirmação, número, nome ou efeito " +
    "que o pacote não sustenta é false, mesmo que a manchete seja ótima." +
    (entrada.naoRepetir ? `\n\n${entrada.naoRepetir}` : "");
  return { system, user, orientacao: "Responda SÓ com o JSON do esquema, uma nota por candidata." };
}

/**
 * Pura: o destaque (as palavras em vermelho) para a manchete escolhida. Ele
 * tem de ser trecho literal da manchete; se o de antes não está na nova, vale
 * o valor mais forte dela (dinheiro, percentual ou número com a unidade), e
 * sem número nenhum, nenhum destaque.
 */
export function destaqueParaAManchete(destaque: string, headline: string): string {
  const normal = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();
  if (!destaque.trim() || normal(headline).includes(normal(destaque))) return destaque;
  const valor = headline.match(
    /(?:US\$|R\$)\s?\d[\d.,]*(?:\s(?:mil|milhão|milhões|bilhão|bilhões|trilhão|trilhões))?|\d[\d.,]*\s?%|\d[\d.,]*(?:\s(?:mil|milhão|milhões|bilhão|bilhões|trilhão|trilhões))/u,
  );
  return valor ? valor[0] : "";
}
