/**
 * Site sem feed nenhum: a lista de notícias lida da própria página (16/12/2026).
 *
 * O Yahoo Tech não tem RSS, e o sitemap do Brazilian Times parou em 07/12. O
 * dono pediu os dois só na parte que serve à pauta: no Yahoo, as notícias
 * (`breaking-news`), sem oferta, jogo nem lista de "melhores"; no Brazilian
 * Times, Imigração e Política. O que é notícia em cada site mora aqui, porque
 * é leitura do endereço DELES, e a fonte (`type: "html"`) só diz a página.
 *
 * A data vem da página da notícia (`datePublished`), nunca da lista: notícia
 * sem data fica de fora, porque "agora" faria a velha parecer nova.
 */

export type ItemDaLista = ReturnType<typeof import("./collector").parseRSSItems>[number];

type Regra = { noticia: (caminho: string, daLista: string) => boolean };

const REGRAS: Record<string, Regra> = {
  "tech.yahoo.com": {
    noticia: (c) => /\/breaking-news\/article\/[^/]+\.html$/.test(c) && !/\/(?:deals|gaming|streaming)\//.test(c) && !/\/(?:the-)?best-[^/]*$/.test(c),
  },
  "braziliantimes.com": {
    // `/categoria/imigracao` lista `/imigracao/<notícia>`; o slug curto é página institucional.
    noticia: (c, daLista) => {
      const secao = /^\/categoria\/([a-z0-9-]+)$/.exec(daLista)?.[1];
      return Boolean(secao) && new RegExp(`^/${secao}/[a-z0-9-]{20,}$`).test(c);
    },
  },
};

/** Cada rodada abre no máximo estas notícias por página: a lista vem da mais nova para a mais velha. */
export const MAXIMO_POR_LISTA = 12;
const AO_MESMO_TEMPO = 4;

const host = (u: URL) => u.hostname.replace(/^www\./, "");

export function linksDaLista(html: string, pagina: string): string[] {
  const base = new URL(pagina);
  const regra = REGRAS[host(base)];
  if (!regra) return [];
  const vistos = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*?\shref=["']([^"'#?]+)[^"']*["']/gi)) {
    let u: URL;
    try {
      u = new URL(m[1], base);
    } catch {
      continue;
    }
    if (host(u) === host(base) && regra.noticia(u.pathname, base.pathname.replace(/\/$/, ""))) vistos.add(`${u.origin}${u.pathname}`);
  }
  return [...vistos].slice(0, MAXIMO_POR_LISTA);
}

const meta = (html: string, nome: string) => {
  const tag = (html.match(/<meta\b[^>]*>/gi) ?? []).find((t) => new RegExp(`(?:property|name)=["']${nome}["']`, "i").test(t));
  return /\scontent="([^"]*)"/i.exec(tag ?? "")?.[1] ?? /\scontent='([^']*)'/i.exec(tag ?? "")?.[1] ?? "";
};

export function lerNoticia(html: string, url: string, limpar: (t: string) => string): ItemDaLista | null {
  const title = limpar(meta(html, "og:title"));
  const data = Date.parse(/"datePublished"\s*:\s*"([^"]+)"/.exec(html)?.[1] ?? "");
  if (!title || !Number.isFinite(data)) return null;
  return {
    title,
    url,
    publishedAt: new Date(data).toISOString(),
    description: limpar(meta(html, "og:description")),
    content: "",
    imageUrl: limpar(meta(html, "og:image")) || undefined,
  };
}

export async function noticiasDaLista(html: string, pagina: string, ler: (url: string) => Promise<string | null>, limpar: (t: string) => string): Promise<ItemDaLista[]> {
  const links = linksDaLista(html, pagina);
  const saida: ItemDaLista[] = [];
  for (let i = 0; i < links.length; i += AO_MESMO_TEMPO) {
    const lote = await Promise.all(
      links.slice(i, i + AO_MESMO_TEMPO).map(async (url) => {
        // Uma notícia que não abre não derruba as outras da página.
        const corpo = await ler(url).catch(() => null);
        return corpo ? lerNoticia(corpo, url, limpar) : null;
      }),
    );
    saida.push(...lote.filter((x): x is ItemDaLista => x !== null));
  }
  return saida;
}
