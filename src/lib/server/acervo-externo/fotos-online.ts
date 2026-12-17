import { createHash } from "node:crypto";
import { buscarNosBancosOficiais, protagonistaDaLegenda } from "@/lib/server/visual/bancos-oficiais";
import { bancosOficiaisLigados, type ProjetoComImagens } from "@/lib/server/visual/bancos-oficiais/modo";
import { tamanhoServe } from "@/lib/server/visual/direitos";
import { ehPessoa, type AssetVisual, type EntidadeVisual } from "@/lib/server/visual/tipos";
import { agenteDaWikimedia, resolverEntidadeNoWikidata } from "@/lib/server/visual/wikidata";
import { buscarNoCommons, candidatoParaAsset, recentesNoCommons, type CandidatoDoCommons } from "@/lib/server/visual/wikimedia";
import { creditoLivre, type FonteLivre } from "./foto-livre";
import { NOME_DO_SERVIDOR, chamarWorker, workerConfigurado } from "./worker";

/**
 * As fotos da pauta sem computador ligado (17/12/2026).
 *
 * A fila das pautas aprovadas só era atendida pelo coletor do Mac, que lê a
 * Reuters. Com ele desligado, o servidor atende a mesma fila com o que alcança
 * e pode publicar: o Wikimedia Commons e os bancos oficiais (Câmara, Senado,
 * Casa Branca, Fed, NASA). A foto vai para o mesmo acervo-worker, com a origem,
 * o autor e a licença dela. NÃO é foto da Reuters, e o estado da pauta diz isso.
 *
 * Com o coletor do computador ligado, o servidor não toca na fila.
 */

const POR_FONTE = 3;
const PAUTA_LARGADA_MS = 10 * 60_000;
const IDADE_MAXIMA_MS = 48 * 3_600_000;

/*
 * O classificador escreve o sobrenome solto, e o Wikidata devolve outra coisa
 * (medido em 17/12/2026: "Trump" virou a empresa, "Lula" uma cidade da Geórgia e
 * "Lutnick" o irmão dele). O nome completo resolve e é o que o Commons usa.
 */
const NOME_COMPLETO: Record<string, string> = {
  trump: "Donald Trump", vance: "JD Vance", rubio: "Marco Rubio", bessent: "Scott Bessent", lutnick: "Howard Lutnick", powell: "Jerome Powell",
  warsh: "Kevin Warsh", hegseth: "Pete Hegseth", mamdani: "Zohran Mamdani", newsom: "Gavin Newsom", biden: "Joe Biden", obama: "Barack Obama",
  musk: "Elon Musk", bezos: "Jeff Bezos", huang: "Jensen Huang", altman: "Sam Altman", zuckerberg: "Mark Zuckerberg", amodei: "Dario Amodei",
  nadella: "Satya Nadella", pichai: "Sundar Pichai", buffett: "Warren Buffett", dimon: "Jamie Dimon", gates: "Bill Gates",
  lula: "Luiz Inácio Lula da Silva", moraes: "Alexandre de Moraes", haddad: "Fernando Haddad", galipolo: "Gabriel Galípolo",
  "wall street": "New York Stock Exchange", putin: "Vladimir Putin", zelenskiy: "Volodymyr Zelenskyy", zelensky: "Volodymyr Zelenskyy", netanyahu: "Benjamin Netanyahu",
};

export function nomeParaBuscar(termo: string): string {
  return NOME_COMPLETO[semAcento(termo).trim()] ?? termo.trim();
}

/** Desenho, peça, mapa e captura de tela não ilustram notícia. */
const NAO_E_FOTO = /caricatur|cartoon|drawing|painting|sculptur|escultura|\blogo\b|\bmap\b|screenshot|signature|assinatura|\bicon\b|\bflag\b|\bthumb\b|\bbanner\b|\bposter\b|billboard|\bmural\b|graffiti|protest|\bkill\b|\blist of\b|\bdiagram|\bchart\b|\bpatch\b|textile|newspaper|\bgraph\b|\brates?\b/i;

type ItemDaFila = { termo: string; estado?: string; criada?: string; atualizada?: string };

export type FotoParaOAcervo = {
  fonte: FonteLivre;
  imageUrl: string;
  pagina: string;
  titulo: string;
  legenda: string;
  credito: string;
  data: string;
};

function semAcento(t: string): string {
  return t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Todas as palavras do termo com três letras ou mais no texto: a mesma régua que o acervo usa na busca. */
export function citaOTermo(termo: string, texto: string): boolean {
  const palavras = semAcento(termo).match(/[a-z0-9]{3,}/g) ?? [];
  const t = semAcento(texto);
  return palavras.length > 0 && palavras.every((p) => new RegExp(`\\b${p}`).test(t));
}

function comMaiuscula(termo: string, texto: string): boolean {
  const primeira = semAcento(termo).match(/[a-z0-9]{3,}/)?.[0] ?? "";
  return (texto.match(new RegExp(`\\b${primeira}`, "gi")) ?? []).some((m) => /^[A-Z0-9]/.test(m));
}

function ano(data: string): number {
  return Number(/\b(19|20)\d{2}\b/.exec(data)?.[0] ?? 0);
}

/**
 * A pessoa é o assunto da foto do Commons? O arquivo abre pelo nome dela
 * ("Jensen Huang Stanford 2026") ou a legenda a tem como protagonista. Citar não
 * basta: "Trump" trouxe faixas de protesto contra ele, e a foto da reunião do G20
 * cita dez pessoas.
 */
function ehDaPessoa(nome: string, descricao: string, entidade: EntidadeVisual, nomes: string[]): boolean {
  const inicio = semAcento(nome).replace(/^(official portrait of|portrait of|foto oficial de|president|presidente|secretary|senator|sen|dr|mr)\b[\s.]*/g, "").trim();
  if (nomes.some((n) => inicio.startsWith(semAcento(n)))) return true;
  return Boolean(descricao) && protagonistaDaLegenda({ titulo: "", descricao } as Parameters<typeof protagonistaDaLegenda>[0], [entidade.nome, ...nomes]);
}

/** Como a imprensa e os órgãos escrevem o nome: a Casa Branca usa "Donald J. Trump". */
function grafias(termo: string, busca: string): string[] {
  return [...new Set([busca, ...(busca === "Donald Trump" ? ["Donald J. Trump"] : []), ...(/\s/.test(termo) ? [termo] : [])])];
}

/** Pura: escolhe do Commons as que nomeiam o termo, da mais nova para a mais velha. */
export function doCommons(termo: string, candidatos: CandidatoDoCommons[], entidade: EntidadeVisual): FotoParaOAcervo[] {
  const fotos: Array<FotoParaOAcervo & { ordem: string }> = [];
  for (const c of candidatos) {
    if (!tamanhoServe(c.largura, c.altura)) continue;
    const conv = candidatoParaAsset(c, entidade);
    if (!conv.ok) continue;
    if (c.mime !== "image/jpeg") continue;
    if (NAO_E_FOTO.test(`${c.arquivo} ${c.descricao}`)) continue;
    const nome = c.arquivo.replace(/^File:/i, "").replace(/\.\w+$/, "").replace(/_/g, " ");
    const declarada = Boolean(entidade.imagemPrincipal && c.arquivo.replace(/_/g, " ").endsWith(entidade.imagemPrincipal.replace(/_/g, " ")));
    // A imagem que o Wikidata declara é da entidade mesmo sem o nome no arquivo, e o título diz de onde vem a certeza.
    // O nome tem que estar no ARQUIVO: só na legenda, "Trump" trouxe o cartaz de uma manifestante e "Federal Reserve", uma nota de dois dólares.
    const sobrenome = ehPessoa(entidade.tipo) ? (nomeParaBuscar(termo).split(/\s+/).filter((p) => !/^(da|de|do|silva)$/i.test(p)).pop() ?? termo) : termo;
    const titulo = citaOTermo(sobrenome, nome) || citaOTermo(nomeParaBuscar(termo), nome) ? nome : declarada ? `${termo}: imagem declarada no Wikidata` : "";
    if (!titulo) continue;
    // "the anthropic figure of Anthousa" não é a Anthropic: nome de empresa e de órgão começa com maiúscula.
    if (!declarada && !ehPessoa(entidade.tipo) && !comMaiuscula(termo, nome) && !comMaiuscula(nomeParaBuscar(termo), nome)) continue;
    if (!declarada && ehPessoa(entidade.tipo) && !ehDaPessoa(nome, c.descricao, entidade, grafias(termo, nomeParaBuscar(termo)))) continue;
    fotos.push({
      fonte: "wikimedia_commons",
      imageUrl: c.imageUrl,
      pagina: c.paginaUrl,
      titulo,
      legenda: [c.descricao, c.data].filter(Boolean).join(". "),
      credito: creditoLivre(conv.asset.author ?? "", "", conv.asset.license),
      data: c.data,
      ordem: `${String(ano(c.data)).padStart(4, "0")}`,
    });
  }
  return fotos.sort((a, b) => b.ordem.localeCompare(a.ordem)).map(({ ordem: _o, ...f }) => f);
}

/** Pura: o asset de banco oficial, que já passou pela régua de identidade e de licença. */
export function doBancoOficial(termo: string, assets: AssetVisual[]): FotoParaOAcervo[] {
  return assets
    .filter((a) => tamanhoServe(a.width, a.height))
    .map((a) => {
      const m = a.metadata as Record<string, unknown>;
      const txt = (k: string) => (typeof m[k] === "string" ? (m[k] as string).trim() : "");
      return {
        fonte: "banco_oficial" as const,
        imageUrl: a.imageUrl,
        pagina: a.sourcePageUrl,
        titulo: txt("titulo") || termo,
        legenda: [txt("descricao"), txt("data")].filter(Boolean).join(". "),
        credito: creditoLivre(txt("autor"), txt("banco_nome"), a.license),
        data: txt("data"),
      };
    })
    // "Luiz Inácio Lula da Silva" resolvido do termo "Lula": a legenda do banco usa o apelido, e o termo também.
    .filter((f) => citaOTermo(termo, `${f.titulo} ${f.legenda}`))
    // A galeria do Fed declara datas no futuro para os retratos: elas vão para o fim.
    .sort((a, b) => (dataCrivel(b.data) ? b.data : "").localeCompare(dataCrivel(a.data) ? a.data : ""));
}

function dataCrivel(data: string): boolean {
  return Date.parse(data) <= Date.now() + 86_400_000;
}

export async function fotosLivres(termo: string, projeto: ProjetoComImagens): Promise<{ fotos: FotoParaOAcervo[]; notas: string[] }> {
  const notas: string[] = [];
  const busca = nomeParaBuscar(termo);
  const { entidade: achada, nota } = await resolverEntidadeNoWikidata(busca);
  if (!achada) notas.push(nota);
  const umaPalavra = !/\s/.test(busca);
  // Palavra solta sem dono conhecido traz homônimo: pauta sem foto é melhor que foto de outra coisa.
  if (umaPalavra && (!achada || achada.tipo === "place" || achada.tipo === "conceptual")) {
    return { fotos: [], notas: [...notas, `"${termo}" não identifica uma pessoa, empresa ou órgão`] };
  }
  const entidade: EntidadeVisual = achada ?? {
    nome: busca, normalizado: semAcento(busca), tipo: "conceptual", qid: null, imagemPrincipal: null, categoriaCommons: null,
    siteOficial: null, origem: "termo da fila", confianca: 0, evidencias: [],
  };
  const falhou = (onde: string) => (e: unknown) => (notas.push(`${onde} falhou: ${(e as Error).message}`), null);
  const [bancos, commons, recentes] = await Promise.all([
    achada && bancosOficiaisLigados(projeto) ? buscarNosBancosOficiais(achada, { atores: [termo, ...grafias(termo, busca)] }).catch(falhou("bancos oficiais")) : null,
    buscarNoCommons(entidade, { limite: 20 }).catch(falhou("Commons")),
    recentesNoCommons(busca, 20).catch(falhou("Commons, recentes")),
  ]);
  if (bancos) notas.push(...bancos.notas);
  const unicos = [...new Map([...(recentes ?? []), ...(commons?.candidatos ?? [])].map((c) => [c.arquivo, c])).values()];
  const oficiais = doBancoOficial(termo, bancos?.assets ?? []).slice(0, POR_FONTE);
  const livres = doCommons(termo, unicos, entidade).slice(0, ehPessoa(entidade.tipo) || oficiais.length === 0 ? POR_FONTE : 2);
  return { fotos: [...oficiais, ...livres], notas };
}

export type RegistroParaOAcervo = Record<string, string | number>;

/** Baixa a foto, põe no tamanho do acervo e manda ao worker. */
async function entregar(termo: string, foto: FotoParaOAcervo, env: NodeJS.ProcessEnv): Promise<"subiu" | "duplicada" | string> {
  const agente = /wikimedia\.org$/.test(new URL(foto.imageUrl).hostname) ? agenteDaWikimedia(env) : "eua.journal/1.0 (+https://euajournal.com)";
  const r = await fetch(foto.imageUrl, { headers: { "User-Agent": agente }, signal: AbortSignal.timeout(60_000) });
  if (!r.ok) return `a fonte respondeu ${r.status}`;
  const original = Buffer.from(await r.arrayBuffer());
  if (original.byteLength > 80_000_000) return "arquivo acima de 80 MB";
  const sharp = (await import("sharp")).default;
  const { data, info } = await sharp(original).rotate().resize({ width: 2160, height: 1440, fit: "outside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer({ resolveWithObject: true });
  if (!tamanhoServe(info.width, info.height)) return `pequena: ${info.width}x${info.height}`;
  const endereco = new URL(foto.imageUrl);
  const registro: RegistroParaOAcervo = {
    hash_url: createHash("sha1").update(`url:${endereco.hostname}${endereco.pathname}`).digest("hex").slice(0, 16),
    pauta: termo,
    titulo_materia: foto.titulo.slice(0, 300),
    legenda_completa: foto.legenda.slice(0, 1500),
    credito: foto.credito,
    url_materia: foto.pagina,
    url_imagem: foto.imageUrl,
    nome_arquivo: `${semAcento(`${termo} ${foto.titulo}`).replace(/[^a-z0-9]+/g, "_").slice(0, 90)}.jpg`,
    fonte: foto.fonte,
    largura: info.width,
    altura: info.height,
    data_coleta: new Date().toISOString(),
  };
  const resposta = await fetch(`${env.ACERVO_WORKER_URL?.replace(/\/$/, "")}/upload`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.ACERVO_API_TOKEN}`,
      "X-Registro": Buffer.from(JSON.stringify(registro)).toString("base64"),
      "Content-Type": "image/jpeg",
    },
    body: new Uint8Array(data),
    signal: AbortSignal.timeout(60_000),
  });
  const corpo = (await resposta.json().catch(() => ({}))) as { duplicada?: boolean; error?: string };
  if (!resposta.ok) return corpo.error ?? `o acervo respondeu ${resposta.status}`;
  return corpo.duplicada ? "duplicada" : "subiu";
}

/** Pura: a pauta que o servidor pega agora, a mais antiga das recentes. */
export function proximaDaFila(itens: ItemDaFila[], agoraMs: number): ItemDaFila | null {
  return (
    itens
      .filter((i) => agoraMs - Date.parse(i.criada ?? "") <= IDADE_MAXIMA_MS)
      .filter((i) => i.estado === "pendente" || (i.estado === "coletando" && agoraMs - Date.parse(i.atualizada ?? "") > PAUTA_LARGADA_MS))
      .sort((a, b) => Date.parse(a.criada ?? "") - Date.parse(b.criada ?? ""))[0] ?? null
  );
}

export type DesfechoDaFila =
  | { situacao: "sem worker" | "computador ligado" | "fila vazia" }
  | { situacao: "atendida"; termo: string; estado: string; subiram: number; duplicadas: number; fotos: Array<Pick<FotoParaOAcervo, "fonte" | "credito" | "pagina"> & { resultado: string }>; notas: string[] }
  | { situacao: "falhou"; motivo: string };

/** Uma pauta por chamada; quem chama é o relógio de minuto em minuto. Nunca levanta. */
export async function atenderFilaDeFotos(
  projeto: ProjetoComImagens,
  opcoes: { env?: NodeJS.ProcessEnv; agoraMs?: number; chamar?: typeof chamarWorker; buscar?: typeof fotosLivres; enviar?: typeof entregar } = {},
): Promise<DesfechoDaFila> {
  const env = opcoes.env ?? process.env;
  const chamar = opcoes.chamar ?? chamarWorker;
  if (!workerConfigurado(env)) return { situacao: "sem worker" };
  // `/niveis` lê o sinal de vida sem dar um: ler a fila antes apagaria o sinal do computador.
  const sinal = await chamar("/niveis?termo=fila", { env });
  if (!sinal.ok) return { situacao: "falhou", motivo: sinal.motivo };
  const coletor = (sinal.corpo as { nivel1_coletor?: { online?: boolean; nome?: string } }).nivel1_coletor;
  if (coletor?.online && coletor.nome !== NOME_DO_SERVIDOR) return { situacao: "computador ligado" };

  const fila = await chamar("/fila", { coletor: NOME_DO_SERVIDOR, env });
  if (!fila.ok) return { situacao: "falhou", motivo: fila.motivo };
  const item = proximaDaFila((fila.corpo as { pendentes?: ItemDaFila[] }).pendentes ?? [], opcoes.agoraMs ?? Date.now());
  if (!item) return { situacao: "fila vazia" };

  const relatar = (estado: string, fotos: number, motivo: string | null) =>
    chamar("/fila/estado", { metodo: "POST", corpo: { termo: item.termo, estado, fotos, motivo }, coletor: NOME_DO_SERVIDOR, env });
  await relatar("coletando", 0, null);
  try {
    const { fotos, notas } = await (opcoes.buscar ?? fotosLivres)(item.termo, projeto);
    const resultados = [];
    for (const f of fotos) {
      const resultado = await (opcoes.enviar ?? entregar)(item.termo, f, env).catch((e: unknown) => (e as Error).message);
      resultados.push({ fonte: f.fonte, credito: f.credito, pagina: f.pagina, resultado });
    }
    const subiram = resultados.filter((r) => r.resultado === "subiu").length;
    const duplicadas = resultados.filter((r) => r.resultado === "duplicada").length;
    const estado = subiram + duplicadas > 0 ? "ok" : "sem_resultado";
    await relatar(estado, subiram + duplicadas, estado === "ok" ? "fotos livres pelo servidor; sem Reuters" : "o servidor não achou foto livre; a Reuters depende do computador");
    return { situacao: "atendida", termo: item.termo, estado, subiram, duplicadas, fotos: resultados, notas };
  } catch (e) {
    const motivo = e instanceof Error ? e.message : String(e);
    await relatar("erro", 0, motivo);
    return { situacao: "falhou", motivo: `${item.termo}: ${motivo}` };
  }
}
