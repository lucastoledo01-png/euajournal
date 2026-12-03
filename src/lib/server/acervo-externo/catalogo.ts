import { readFile } from "node:fs/promises";
import path from "node:path";
import { pastaDoAcervo } from "./consultas";

/*
 * O catálogo que a coleta externa grava (`catalogo_geral.json`, uma lista de
 * objetos). Só leitura: a plataforma lista, mostra a miniatura, o título e a
 * legenda, e não publica nada daqui. A licença de cada foto é da coleta e do
 * contrato dela, e o painel avisa isso em cada cartão.
 */

export const ARQUIVO_DO_CATALOGO = "catalogo_geral.json";

export type FotoDoCatalogo = {
  caminho: string;
  titulo: string;
  legenda: string;
  credito: string;
  pauta: string;
  urlMateria: string;
  largura: number;
  altura: number;
  dataColeta: string;
};

const texto = (v: unknown) => (typeof v === "string" ? v : "");
const numero = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** Pura: a lista crua do JSON vira fotos; registro sem caminho válido sai. */
export function fotosDoCatalogo(cru: unknown): FotoDoCatalogo[] {
  if (!Array.isArray(cru)) return [];
  const fotos: FotoDoCatalogo[] = [];
  for (const r of cru) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const caminho = caminhoSeguro(texto(o.caminho_relativo));
    if (!caminho) continue;
    fotos.push({
      caminho,
      titulo: texto(o.titulo_materia),
      legenda: texto(o.legenda_completa),
      credito: texto(o.credito),
      pauta: texto(o.pauta),
      urlMateria: texto(o.url_materia),
      largura: numero(o.largura),
      altura: numero(o.altura),
      dataColeta: texto(o.data_coleta),
    });
  }
  return fotos;
}

const EXTENSOES = new Set([".jpg", ".jpeg", ".png", ".webp"]);

/**
 * O caminho relativo só vale se ficar DENTRO da pasta e for imagem. É o que
 * impede a rota da imagem de servir outro arquivo do servidor.
 */
export function caminhoSeguro(relativo: string): string | null {
  const r = relativo.replace(/\\/g, "/").trim();
  if (!r || r.startsWith("/") || r.includes("\0")) return null;
  const normal = path.posix.normalize(r);
  if (normal.startsWith("..") || normal.split("/").includes("..")) return null;
  if (!EXTENSOES.has(path.posix.extname(normal).toLowerCase())) return null;
  return normal;
}

/** O arquivo absoluto da foto, ou null fora da pasta do acervo. */
export function arquivoDaFoto(relativo: string, env: NodeJS.ProcessEnv = process.env): string | null {
  const pasta = pastaDoAcervo(env);
  const seguro = caminhoSeguro(relativo);
  if (!pasta || !seguro) return null;
  const absoluto = path.resolve(pasta, seguro);
  return absoluto.startsWith(pasta + path.sep) ? absoluto : null;
}

export type LeituraDoCatalogo =
  | { ok: true; fotos: FotoDoCatalogo[] }
  | { ok: false; motivo: string; configurado: boolean };

export async function lerCatalogo(env: NodeJS.ProcessEnv = process.env): Promise<LeituraDoCatalogo> {
  const pasta = pastaDoAcervo(env);
  if (!pasta) return { ok: false, configurado: false, motivo: "ACERVO_PATH não configurado na VPS" };
  try {
    const bruto = await readFile(path.join(pasta, ARQUIVO_DO_CATALOGO), "utf8");
    return { ok: true, fotos: fotosDoCatalogo(JSON.parse(bruto)) };
  } catch (erro) {
    const e = erro as NodeJS.ErrnoException;
    if (e.code === "ENOENT") return { ok: true, fotos: [] };
    return { ok: false, configurado: true, motivo: e.message };
  }
}

const palavras = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((p) => p.length >= 3);

/*
 * Relacionada é a foto cujo texto (legenda, título, pauta) traz TODAS as
 * palavras de um dos termos da pauta. "Jensen Huang" casa com a legenda que
 * diz "Nvidia CEO Jensen Huang speaks"; casar por uma palavra solta traria
 * todo Huang e todo Jensen.
 */
export function fotosDaPauta(fotos: FotoDoCatalogo[], termos: string[], maximo = 12): FotoDoCatalogo[] {
  const alvos = termos.map(palavras).filter((p) => p.length);
  if (!alvos.length) return [];
  return fotos
    .filter((f) => {
      const tem = new Set(palavras(`${f.legenda} ${f.titulo} ${f.pauta}`));
      return alvos.some((alvo) => alvo.every((p) => tem.has(p)));
    })
    .sort((a, b) => b.dataColeta.localeCompare(a.dataColeta))
    .slice(0, maximo);
}
