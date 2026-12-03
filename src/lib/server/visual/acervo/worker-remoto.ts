import type { PautaParaImagem, OpcoesDeResolucao } from "../resolver";
import type { ResultadoVisual } from "../tipos";

type Registro = {
  hash_url: string; caminho_relativo: string; pauta: string; titulo_materia?: string;
  legenda_completa?: string; credito?: string; url_materia: string;
  data_coleta: string; largura: number; altura: number;
};

export async function imagemDoWorker(
  pauta: PautaParaImagem,
  opcoes: Omit<OpcoesDeResolucao, "acervo">,
): Promise<ResultadoVisual | null> {
  const env = opcoes.env ?? process.env;
  const base = env.ACERVO_WORKER_URL?.replace(/\/$/, "");
  const token = env.ACERVO_API_TOKEN;
  if (!base || !token) return null;
  /*
   * A busca no worker é pela Reuters, em inglês, via Apify (03/12/2026): a
   * manchete da peça é em português e não acha nada. Os dois primeiros atores
   * da classificação são nomes próprios e funcionam nos dois idiomas; sem
   * eles, o título da fonte. A trava ACERVO_WORKER_LICENSE_APPROVED saiu por
   * decisão do dono na mesma data.
   */
  const atores = (pauta.classificacao?.atores ?? []).filter(Boolean).slice(0, 2);
  const query = (atores.length ? atores.join(" ") : pauta.titulo || pauta.manchete || "").trim();
  if (!query) return null;
  const urls = [
    ...(opcoes.jaUsadasRecentemente ?? []),
    ...(opcoes.jaUsadosNestaEdicao ?? []),
  ];
  const exclude = urls.map((u) => /\/api\/acervo-worker\/imagem\/([a-f0-9]{16})/.exec(u)?.[1]).filter(Boolean);
  try {
    const resposta = await fetch(`${base}/search`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, exclude }),
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    if (!resposta.ok) return null;
    const dados = await resposta.json() as { images?: Registro[] };
    const imagem = dados.images?.find((r) =>
      /^[a-f0-9]{16}$/.test(r.hash_url) && r.url_materia && r.largura >= 1200 && r.altura >= 800 &&
      !exclude.includes(r.hash_url),
    );
    if (!imagem) return null;
    const site = (env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
    if (!site) return null;
    const url = `${site}/api/acervo-worker/imagem/${imagem.hash_url}`;
    return {
      storyId: pauta.storyId, entidade: null,
      status: "SELECTED", motivo: null, assetSecundario: null, recusados: [],
      fontesConsultadas: [{ fonte: "acervo_worker", encontrados: dados.images?.length ?? 0, nota: imagem.pauta }],
      legenda: imagem.legenda_completa || imagem.credito || "",
      asset: {
        entityName: query, entityNormalized: query.toLowerCase(), entityType: "conceptual",
        source: "acervo_worker", sourceAssetId: imagem.hash_url, imageUrl: url,
        sourcePageUrl: imagem.url_materia, author: imagem.credito || "Reuters",
        license: "Reuters editorial", licenseUrl: imagem.url_materia,
        attribution: imagem.credito || "Reuters", rightsStatement: "Foto Reuters; uso sujeito aos direitos da agência",
        rightsStatus: "verified", rightsCheckedAt: new Date().toISOString(),
        sourceLastCheckedAt: new Date().toISOString(), width: imagem.largura, height: imagem.altura,
        mimeType: "image/jpeg", storagePath: null, perceptualHash: null,
        imageRelevanceScore: 80, imageContextType: "conceptual",
        metadata: { pauta: imagem.pauta, tituloMateria: imagem.titulo_materia, dataColeta: imagem.data_coleta },
      },
    };
  } catch {
    return null;
  }
}
