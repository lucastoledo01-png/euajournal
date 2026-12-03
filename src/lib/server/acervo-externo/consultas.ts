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
};

/*
 * O termo é o NOME de quem está na pauta, e não a consulta da cena: a cena é
 * escrita para banco de foto ("computer chip semiconductor closeup"), e a
 * coleta procura notícia. Nome próprio vale nas duas línguas. Até dois atores,
 * porque a busca com muitos nomes devolve nada. Sem ator, vale a cena.
 */
const MAXIMO_DE_ATORES = 2;

export function termoDaPauta(p: PautaParaConsulta): string {
  const atores = p.atores.map((a) => limparTermo(a)).filter(Boolean).slice(0, MAXIMO_DE_ATORES);
  return atores.length ? atores.join(" ") : limparTermo(p.cena ?? "");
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
