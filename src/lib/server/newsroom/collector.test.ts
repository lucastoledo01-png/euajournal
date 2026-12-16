import { describe, expect, it } from "vitest";
import { corpoUtil, ehSitemapDeNoticias, janelaDaFonte, lerSitemapDeNoticias, parseRSSItems, textoDoFeed } from "./collector";


describe("parseRSSItems", () => {
  it("ignora media:content de vídeo e usa fallback em vez de quebrar o <img>", () => {
    const xml = `<rss><channel>
      <item>
        <title>AWS mostra fluxo criativo com agentes de IA</title>
        <link>https://aws.amazon.com/blogs/machine-learning/exemplo/</link>
        <pubDate>Fri, 28 Aug 2026 09:00:00 GMT</pubDate>
        <description>Resumo do post.</description>
        <media:content url="https://d2908q01vomqb2.cloudfront.net/artifacts/DBSBlogs/ml-21711/video.mp4" type="video/mp4" />
      </item>
    </channel></rss>`;

    const items = parseRSSItems(xml);

    expect(items).toHaveLength(1);
    expect(items[0].imageUrl).toBeDefined();
    expect(items[0].imageUrl).not.toMatch(/\.mp4$/);
  });

  it("aceita media:content quando é realmente uma imagem", () => {
    const xml = `<rss><channel>
      <item>
        <title>Notícia com imagem oficial</title>
        <link>https://example.com/noticia</link>
        <pubDate>Fri, 28 Aug 2026 09:00:00 GMT</pubDate>
        <description>Resumo.</description>
        <media:content url="https://example.com/capa.jpg" type="image/jpeg" />
      </item>
    </channel></rss>`;

    const items = parseRSSItems(xml);

    expect(items[0].imageUrl).toBe("https://example.com/capa.jpg");
  });
});

describe("corpo da notícia", () => {
  it("desfaz o HTML escapado do Google News em vez de tratá-lo como texto", () => {
    const xml = `<rss><channel><item>
      <title>USCIS amplia prazo do EAD</title>
      <link>https://news.google.com/rss/articles/ABC?oc=5</link>
      <pubDate>${new Date().toUTCString()}</pubDate>
      <description>&amp;lt;a href="https://news.google.com/x"&amp;gt;USCIS amplia prazo do EAD&amp;lt;/a&amp;gt;&amp;amp;nbsp;&amp;lt;font color="#6f6f6f"&amp;gt;Reuters&amp;lt;/font&amp;gt;</description>
    </item></channel></rss>`;

    const [item] = parseRSSItems(xml);
    expect(item.description).not.toContain("href");
    expect(item.description).not.toContain("&lt;");
  });

  it("descarta descrição que é só o título repetido mais o veículo", () => {
    expect(corpoUtil("USCIS amplia prazo do EAD Reuters", "USCIS amplia prazo do EAD")).toBe("");
  });

  it("preserva descrição que traz informação além do título", () => {
    const corpo =
      "O prazo de renovação automática da permissão de trabalho passou de 180 para 540 dias, " +
      "segundo aviso publicado pelo órgão nesta quinta-feira.";
    expect(corpoUtil(corpo, "USCIS amplia prazo do EAD")).toBe(corpo);
  });
});

describe("janelaDaFonte", () => {
  const base = {
    id: "x",
    name: "x",
    type: "rss" as const,
    enabled: true,
    priority: 1 as const,
    category: "us_media" as const,
  };

  it("dá 72h para órgão público, que publica devagar", () => {
    expect(janelaDaFonte({ ...base, url: "https://www.federalregister.gov/api/v1/documents.rss", category: "gov_us" })).toBe(72);
    expect(janelaDaFonte({ ...base, url: "https://www.state.gov/rss-feed/press-releases/feed/" })).toBe(72);
  });

  it("mantém 24h para agregador, cujo conteúdo de ontem já foi visto", () => {
    expect(janelaDaFonte({ ...base, url: "https://news.google.com/rss/search?q=x" })).toBe(24);
  });

  it("dá 72h para veículo que publica direto, porque é ele que traz texto", () => {
    expect(janelaDaFonte({ ...base, url: "https://g1.globo.com/rss/g1/politica/" })).toBe(72);
    expect(janelaDaFonte({ ...base, url: "https://visalaw.com/feed/" })).toBe(72);
  });

  it("não quebra com URL inválida", () => {
    expect(janelaDaFonte({ ...base, url: "não é url" })).toBe(72);
  });
});

describe("textoDoFeed", () => {
  it("lê o feed em ISO-8859-1 pela declaração do XML, como o da Folha", () => {
    const xml = '<?xml version="1.0" encoding="ISO-8859-1" ?><rss><title>Dólar cai</title></rss>';
    const bytes = Uint8Array.from([...xml].map((c) => c.charCodeAt(0)));
    expect(textoDoFeed(bytes, "text/xml")).toContain("Dólar cai");
  });

  it("sem declaração, continua UTF-8", () => {
    const bytes = new TextEncoder().encode("<rss><title>Preço</title></rss>");
    expect(textoDoFeed(bytes, null)).toContain("Preço");
  });
});

describe("sitemap de notícias (CNN, 16/12/2026)", () => {
  const item = (loc: string, titulo: string, data: string) =>
    `<url><loc>${loc}</loc><news:news><news:publication_date>${data}</news:publication_date><news:title>${titulo}</news:title></news:news></url>`;
  const XML = `<urlset xmlns:news="x">${[
    item("https://www.cnn.com/2026/12/16/business/a", "Jobs &amp; pay", "2026-12-16T22:47:51.792Z"),
    item("https://www.cnn.com/2026/12/16/us/video/b", "Vídeo", "2026-12-16T22:00:00Z"),
    item("https://www.cnn.com/coupons/c", "Cupom", "2026-12-16T22:00:00Z"),
    item("https://www.cnn.com/2026/12/16/us/d", "Sem data", ""),
  ].join("")}</urlset>`;

  it("lê só matéria com data, sem vídeo nem página institucional", () => {
    expect(ehSitemapDeNoticias(XML)).toBe(true);
    expect(lerSitemapDeNoticias(XML)).toMatchObject([
      { title: "Jobs & pay", url: "https://www.cnn.com/2026/12/16/business/a", publishedAt: "2026-12-16T22:47:51.792Z" },
    ]);
  });

  it("não confunde RSS com sitemap", () => {
    expect(ehSitemapDeNoticias("<rss><channel><item><title>x</title></item></channel></rss>")).toBe(false);
  });
});
