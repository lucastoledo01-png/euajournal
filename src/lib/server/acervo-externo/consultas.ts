import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";

/*
 * O acervo externo (02/12/2026, decisão do dono): uma coleta de fotos que roda
 * FORA deste repositório, na VPS, e conversa com a plataforma só por arquivo.
 * A plataforma escreve os termos de busca em `queries.txt` e lê o catálogo que
 * a coleta grava em `catalogo_geral.json`, os dois na pasta `ACERVO_PATH`
 * (um volume montado no contêiner web). Nada aqui importa nem chama a coleta.
 *
 * Sem `ACERVO_PATH`, tudo isto é no-op: o painel diz que o acervo não está
 * configurado, e a aprovação do plano segue sem escrever nada.
 */

export const ARQUIVO_DAS_CONSULTAS = "queries.txt";

/** A pasta do acervo, ou null quando a VPS não declarou. */
export function pastaDoAcervo(env: NodeJS.ProcessEnv = process.env): string | null {
  const p = (env.ACERVO_PATH ?? "").trim();
  return p ? path.resolve(p) : null;
}

export type PautaParaConsulta = {
  storyId: string;
  /** Os atores da classificação (`news_candidates.actors`), na ordem dela. */
  atores: string[];
  /** A consulta de cena que o Claude escreveu no plano, em inglês. */
  cena?: string;
  /** O título da pauta: sem ator, o nome próprio dele vale mais que a cena. */
  titulo?: string;
};

/*
 * O termo é o NOME de quem está na pauta, e não a consulta da cena: a cena é
 * escrita para banco de foto ("computer chip semiconductor closeup"), e a
 * coleta procura notícia. Nome próprio vale nas duas línguas. Até dois atores,
 * porque a busca com muitos nomes devolve nada. Sem ator, vale a cena.
 */
/*
 * UM ator, o protagonista (04/12/2026). Com dois, o termo virava "Elon Musk
 * Jensen Huang": o banco e a coleta exigem todas as palavras na legenda, e só
 * a foto dos dois juntos casava. O banco tinha fotos de cada um e devolveu
 * zero, e a pauta foi para o Commons.
 */
const MAXIMO_DE_ATORES = 1;

export function termoDaPauta(p: PautaParaConsulta): string {
  const atores = p.atores.map((a) => limparTermo(a)).filter(Boolean).slice(0, MAXIMO_DE_ATORES);
  if (atores.length) return atores.join(" ");
  return nomeDoTitulo(p.titulo ?? "") || limparTermo(p.cena ?? "");
}

/*
 * Sem ator na classificação, o nome próprio do título (03/12/2026). No ensaio
 * do plano de 01/12, 4 das 6 pautas iam para a fila com a cena do plano
 * ("computer chip semiconductor closeup" numa pauta de Trump e Nvidia), que a
 * busca de notícia não acha. Vale o PRIMEIRO nome: palavras seguidas com
 * maiúscula, fora as que só abrem frase ou são sigla genérica. Um nome só,
 * porque a coleta exige todas as palavras do termo na legenda da foto.
 */
const NAO_SAO_NOMES = new Set([
  "a", "o", "as", "os", "um", "uma", "the", "an", "first", "how", "why", "what", "who", "when", "new", "inside",
  "exclusive", "breaking", "analysis", "us", "eua", "ai", "ia", "ceo", "em", "no", "na", "de", "do", "da", "por", "para",
  "com", "como", "por que", "after", "before", "with", "and", "e", "is", "in", "on", "at", "to", "of", "for",
]);

/*
 * Nome em português com forma inglesa: a busca é na Reuters, em inglês, e
 * "Natal" sozinho acha a cidade do Rio Grande do Norte.
 */
const EM_INGLES: Record<string, string> = {
  "natal": "Christmas",
  "ano novo": "New Year",
  "casa branca": "White House",
  "congresso": "Congress",
  "senado": "Senate",
  "suprema corte": "Supreme Court",
  "pentágono": "Pentagon",
  "tesouro": "Treasury",
  "estados unidos": "United States",
  "nova york": "New York",
  "wall street": "Wall Street",
};

export function nomeDoTitulo(titulo: string): string {
  const palavras = titulo.replace(/[“”"‘’:;,.!?()[\]]/g, " ").split(/\s+/).filter(Boolean);
  const grupos: string[][] = [];
  let atual: string[] = [];
  for (const bruta of palavras) {
    const palavra = bruta.replace(/['’]s$/i, "");
    const nome = /^\p{Lu}/u.test(palavra) && !NAO_SAO_NOMES.has(palavra.toLowerCase()) && palavra.length > 1;
    if (nome) atual.push(palavra);
    else if (atual.length) {
      grupos.push(atual);
      atual = [];
    }
  }
  if (atual.length) grupos.push(atual);
  const nome = (grupos[0] ?? []).slice(0, 3).join(" ");
  return limparTermo(EM_INGLES[nome.toLowerCase()] ?? nome);
}

/** Uma linha só, sem o "#" que a coleta lê como comentário. */
export function limparTermo(texto: string): string {
  return texto.replace(/[\r\n\t]+/g, " ").replace(/^#+/, "").replace(/\s+/g, " ").trim().slice(0, 120);
}

/** Os termos novos, sem repetir o que o arquivo já tem nem entre eles (sem caixa). */
export function termosNovos(existentes: string, termos: string[]): string[] {
  const vistos = new Set(
    existentes
      .split("\n")
      .map((l) => l.trim().toLowerCase())
      .filter((l) => l && !l.startsWith("#")),
  );
  const novos: string[] = [];
  for (const t of termos.map(limparTermo)) {
    const chave = t.toLowerCase();
    if (!t || vistos.has(chave)) continue;
    vistos.add(chave);
    novos.push(t);
  }
  return novos;
}

export type ResultadoDasConsultas =
  | { ok: true; acrescentados: string[]; arquivo: string }
  | { ok: false; motivo: string };

/** Acrescenta os termos no fim de `queries.txt`, um por linha. Nunca reescreve o arquivo. */
export async function acrescentarConsultas(
  termos: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<ResultadoDasConsultas> {
  const pasta = pastaDoAcervo(env);
  if (!pasta) return { ok: false, motivo: "ACERVO_PATH não configurado" };
  const arquivo = path.join(pasta, ARQUIVO_DAS_CONSULTAS);
  try {
    await mkdir(pasta, { recursive: true });
    const atual = await readFile(arquivo, "utf8").catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT") return "";
      throw e;
    });
    const novos = termosNovos(atual, termos);
    if (novos.length) {
      const prefixo = atual && !atual.endsWith("\n") ? "\n" : "";
      await appendFile(arquivo, `${prefixo}${novos.join("\n")}\n`, "utf8");
    }
    return { ok: true, acrescentados: novos, arquivo };
  } catch (erro) {
    return { ok: false, motivo: erro instanceof Error ? erro.message : String(erro) };
  }
}
