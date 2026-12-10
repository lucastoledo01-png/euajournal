import type { NextConfig } from "next";

/*
 * O domínio do portal vem do ambiente no build (07/10/2026, troca para
 * euajournal.com). Ver `ENDERECO_DO_SITE` em `src/lib/marca.ts`.
 */
const SITE = (process.env.NEXT_PUBLIC_SITE_URL || "https://casaloti.ia.br").trim().replace(/\/+$/, "");
const HOST_DO_SITE = new URL(SITE).host;
const HOSTS_QUE_REDIRECIONAM = [
  ...new Set([`www.${HOST_DO_SITE}`, "casaloti.ia.br", "www.casaloti.ia.br"].filter((h) => h !== HOST_DO_SITE)),
];

const nextConfig: NextConfig = {
  /*
   * A hora em que este código foi montado (08/12/2026). O SSH da VPS não
   * alcança daqui, e o webhook responde 200 mesmo quando o build falha: a
   * prova de deploy passou a ser `/api/versao`, que devolve este carimbo.
   */
  env: { MONTADO_EM: new Date().toISOString() },

  /*
   * Um endereço só para cada página (auditoria de SEO, 05/10/2026).
   * `www.casaloti.ia.br` respondia 200 com o mesmo conteúdo, e o
   * rastreador via duas cópias do portal. O `www` vai para o domínio sem ele,
   * de forma permanente, com o mesmo caminho.
   */
  async redirects() {
    /*
     * Na troca para euajournal.com, o domínio antigo vai para o novo do mesmo
     * jeito, página por página e permanente, para o Google levar a indexação.
     */
    const dominios = HOSTS_QUE_REDIRECIONAM.map((host) => ({
      source: "/:caminho*",
      has: [{ type: "host" as const, value: host }],
      destination: `${SITE}/:caminho*`,
      permanent: true,
    }));
    /*
     * Atalho do banco de fotos (04/12/2026), pedido do dono: o slug do
     * projeto ainda é `desbuguei`, herança da primeira marca, e trocá-lo mexe
     * em Storage e idempotência. Só a página do painel; a API do coletor
     * (`/api/admin/acervo-worker/...`) não passa por aqui. Temporário (307)
     * para não gravar no navegador um destino que pode mudar com o slug.
     */
    return [
      ...dominios,
      { source: "/admin/acervo-worker", destination: "/admin/desbuguei/acervo-worker", permanent: false },
    ];
  },

  /*
   * O arquivo da chave do IndexNow (06/10/2026). O protocolo procura a chave
   * em `/<chave>.txt` na raiz do site, e o nome do arquivo É a chave, que mora
   * no ambiente (`INDEXNOW_KEY`) e não no repositório. A reescrita leva só
   * nome de 8 a 128 letras e números para a rota, que devolve a chave quando
   * bate e 404 quando não bate. `llms.txt` e `robots.txt` têm nome curto e não
   * passam por aqui, e as rotas de arquivo vêm antes das reescritas.
   */
  async rewrites() {
    return [{ source: "/:chave([A-Za-z0-9]{8,128})\\.txt", destination: "/api/indexnow/chave/:chave" }];
  },

  /*
   * Painel e API fora do índice por cabeçalho, que vale até para resposta
   * que não é HTML (JSON da API). O `robots.txt` só pede para não rastrear.
   */
  async headers() {
    return [
      { source: "/admin/:caminho*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      { source: "/admin", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      { source: "/api/:caminho*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
    ];
  },

  // Empacota o servidor com apenas as dependências que ele realmente usa.
  // A imagem final não precisa de node_modules inteiro nem do código-fonte.
  output: "standalone",

  images: {
    /*
     * Domínios de onde as capas podem vir.
     *
     * Sem esta lista o `next/image` recusa qualquer host externo, e o efeito
     * é uma página sem imagem nenhuma, sem erro visível para quem navega. Foi
     * o que aconteceu no portal: as capas existiam no banco, apontavam para
     * URLs válidas, e não apareciam.
     *
     * A lista é dos hosts que o próprio sistema escolhe. Capa de feed RSS
     * pode vir de qualquer domínio, e permitir "qualquer https" faria o
     * otimizador buscar URL arbitrária vinda de fonte externa. O pipeline já
     * prefere banco de imagem e geração própria; capa de host não listado
     * simplesmente não é usada.
     */
    remotePatterns: [
      { protocol: "https", hostname: "images.pexels.com" },
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "azqpdesusdzqndvsqmko.supabase.co" },
      // O projeto Supabase novo, no plano Pro (09/11/2026). O antigo fica enquanto houver link velho.
      { protocol: "https", hostname: "ybkcxlztmsunqyinemap.supabase.co" },
      // Supabase próprio na VPS (10/12/2026), o mesmo Storage com outro endereço.
      { protocol: "https", hostname: "db.euajournal.com" },
      { protocol: "https", hostname: "casaloti.ia.br" },
      { protocol: "https", hostname: "euajournal.com" },
      /*
       * O Commons entrou depois, junto com o resolvedor visual da fase 2.
       *
       * Ele é a fonte de foto de pessoa e de lugar com licença verificada, e
       * é o host que o resolvedor devolve quando a pauta tem entidade real.
       * Ficou de fora desta lista quando o resolvedor foi ligado, e o efeito
       * não foi capa ausente: foi a PÁGINA inteira quebrando, porque
       * `next/image` lança em vez de degradar.
       */
      { protocol: "https", hostname: "upload.wikimedia.org" },
      // O Openverse indexa o Flickr, e a imagem dele é servida por este host.
      // Host que falta aqui faz `next/image` LANÇAR e derrubar a página
      // inteira do artigo, não apenas esconder a capa.
      { protocol: "https", hostname: "live.staticflickr.com" },
      /*
       * Os bancos de imagem oficiais (06/10/2026). Cada banco declara os
       * hosts dele em `hostsDeImagem`, e o teste de hosts confere que todos
       * estão aqui: a foto da Agência Brasil ou da Casa Branca sem o host
       * listado derrubaria a página da matéria inteira.
       */
      { protocol: "https", hostname: "www.camara.leg.br" },
      { protocol: "https", hostname: "www.whitehouse.gov" },
      { protocol: "https", hostname: "www.federalreserve.gov" },
      { protocol: "https", hostname: "images-assets.nasa.gov" },
    ],
  },
};

export default nextConfig;
