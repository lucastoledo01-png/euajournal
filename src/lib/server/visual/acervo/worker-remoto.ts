import type { PautaParaImagem, OpcoesDeResolucao } from "../resolver";
import type { AssetVisual, ResultadoVisual } from "../tipos";
import { termoDaPauta } from "@/lib/server/acervo-externo/consultas";
import { registroPublicavel, type RegistroDoWorker as Registro } from "@/lib/server/acervo-externo/worker";
import { agenciaDaFoto, agenciaLicenciada } from "../direitos";
import { fotoLivre } from "@/lib/server/acervo-externo/foto-livre";

/** O registro do catálogo do worker vira asset, com o crédito da agência. */
export function assetDoRegistro(imagem: Registro, termo: string, env: Record<string, string | undefined> = process.env): AssetVisual | null {
  const site = (env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
  if (!site) return null;
  const agora = new Date().toISOString();
  const livre = fotoLivre(imagem, env);
  if (livre) {
    // Commons e banco oficial (17/12/2026): a licença é a da foto, e não a de uma agência.
    return {
      entityName: termo, entityNormalized: termo.toLowerCase(), entityType: "conceptual",
      source: livre.fonte, sourceAssetId: imagem.hash_url, imageUrl: `${site}/api/acervo-worker/imagem/${imagem.hash_url}`,
      sourcePageUrl: imagem.url_materia, author: livre.autor, license: livre.licenca, licenseUrl: imagem.url_materia,
      attribution: livre.fonte === "banco_oficial" ? `Foto: ${livre.autor}/${livre.origem}` : livre.autor,
      rightsStatement: `${livre.origem}; ${livre.licenca || "sem licença declarada"}`,
      rightsStatus: livre.aceita ? "verified" : "needs_review", rightsCheckedAt: agora,
      sourceLastCheckedAt: agora, width: imagem.largura, height: imagem.altura,
      mimeType: "image/jpeg", storagePath: null, perceptualHash: null,
      imageRelevanceScore: 70, imageContextType: "conceptual",
      metadata: {
        pauta: imagem.pauta, tituloMateria: imagem.titulo_materia, dataColeta: imagem.data_coleta, agencia: livre.origem, creditoOriginal: imagem.credito ?? "",
        ...(livre.fonte === "banco_oficial" ? { banco_nome: livre.origem } : {}),
      },
    } as AssetVisual;
  }
  const agencia = agenciaDaFoto({ credito: imagem.credito, fonte: imagem.fonte, pagina: imagem.url_materia }) || "Reuters";
  // Sem licença cadastrada a foto segue, e a pendência aparece na revisão (16/12/2026).
  const licenciada = agenciaLicenciada(agencia, env);
  return {
    entityName: termo, entityNormalized: termo.toLowerCase(), entityType: "conceptual",
    source: "acervo_worker", sourceAssetId: imagem.hash_url, imageUrl: `${site}/api/acervo-worker/imagem/${imagem.hash_url}`,
    sourcePageUrl: imagem.url_materia, author: imagem.credito || agencia,
    license: licenciada ? `${agencia}, licença contratada` : "", licenseUrl: imagem.url_materia,
    attribution: imagem.credito || agencia, rightsStatement: `Foto ${agencia}; uso sujeito aos direitos da agência`,
    rightsStatus: licenciada ? "verified" : "needs_review", rightsCheckedAt: agora,
    sourceLastCheckedAt: agora, width: imagem.largura, height: imagem.altura,
    mimeType: "image/jpeg", storagePath: null, perceptualHash: null,
    imageRelevanceScore: 80, imageContextType: "conceptual",
    metadata: { pauta: imagem.pauta, tituloMateria: imagem.titulo_materia, dataColeta: imagem.data_coleta, agencia, creditoOriginal: imagem.credito ?? "" },
  } as AssetVisual;
}

/*
 * Várias fotos do banco, na ordem do EVENTO (04/12/2026). O banco entregava a
 * primeira que achava: na pauta do depoimento de Jensen Huang no Senado saiu
 * um retrato antigo dele, com fotos do próprio depoimento no catálogo. Agora
 * a legenda que conta o que a pauta conta vem primeiro, a foto com data
 * recente na legenda vem antes, e a "File Photo" (foto de arquivo) vai para o
 * fim. A régua é de ordem, não de veto: quem escolhe ainda vê todas.
 */
const PALAVRAS_VAZIAS = new Set([
  "about", "after", "again", "against", "also", "amid", "before", "being", "between", "could", "from", "have", "into",
  "more", "over", "says", "said", "than", "that", "their", "them", "they", "this", "those", "were", "what", "when",
  "where", "which", "while", "with", "would", "your", "como", "para", "pela", "pelo", "sobre", "depois", "antes",
  "entre", "mais", "nesta", "neste", "esta", "este", "isso", "foram", "sera", "será", "eua", "estados", "unidos",
]);
const MESES: Record<string, number> = {
  january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11,
};

function semAcento(t: string): string {
  return t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

/** A data que a legenda da agência escreve ("December 3, 2026"), ou null. */
export function dataDaLegenda(legenda: string): Date | null {
  const m = /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),\s*(\d{4})/i.exec(legenda || "");
  if (!m) return null;
  return new Date(Date.UTC(Number(m[3]), MESES[m[1].toLowerCase()], Number(m[2])));
}

export function notaDoEvento(r: Registro, pauta: Pick<PautaParaImagem, "titulo" | "manchete">, protagonista: string, agora: Date = new Date()): number {
  const nome = new Set(semAcento(protagonista).split(/\s+/));
  const raizes = [
    ...new Set(
      semAcento(`${pauta.titulo ?? ""} ${pauta.manchete ?? ""}`)
        .split(/[^a-z0-9]+/)
        .filter((p) => p.length >= 4 && !PALAVRAS_VAZIAS.has(p) && !nome.has(p))
        .map((p) => p.slice(0, 5)),
    ),
  ];
  const texto = semAcento(`${r.legenda_completa ?? ""} ${r.titulo_materia ?? ""}`);
  let nota = raizes.filter((raiz) => texto.includes(raiz)).length * 2;
  const data = dataDaLegenda(r.legenda_completa ?? "");
  if (data) {
    const dias = (agora.getTime() - data.getTime()) / 86_400_000;
    if (dias <= 7) nota += 4;
    else if (dias <= 60) nota += 2;
    else if (dias > 365) nota -= 2;
  }
  if (/file photo/i.test(`${r.legenda_completa ?? ""} ${r.credito ?? ""}`)) nota -= 3;
  return nota;
}

export function ordenarPeloEvento(registros: Registro[], pauta: Pick<PautaParaImagem, "titulo" | "manchete">, protagonista: string, agora: Date = new Date()): Registro[] {
  return registros
    .map((r, i) => ({ r, i, nota: notaDoEvento(r, pauta, protagonista, agora) }))
    .sort((a, b) => b.nota - a.nota || a.i - b.i)
    .map((x) => x.r);
}

/** Até `maximo` fotos do banco para a pauta, já na ordem do evento. */
export async function fotosDoWorker(
  pauta: PautaParaImagem,
  opcoes: Omit<OpcoesDeResolucao, "acervo">,
  maximo = 4,
): Promise<AssetVisual[]> {
  const env = opcoes.env ?? process.env;
  const base = env.ACERVO_WORKER_URL?.replace(/\/$/, "");
  const token = env.ACERVO_API_TOKEN;
  if (!base || !token) return [];
  const atores = (pauta.classificacao?.atores ?? []).filter(Boolean).map(String);
  const query = (termoDaPauta({ storyId: pauta.storyId, atores, titulo: pauta.titulo || pauta.manchete || "" }) || pauta.titulo || pauta.manchete || "").trim();
  if (!query) return [];
  const urls = [...(opcoes.jaUsadasRecentemente ?? []), ...(opcoes.jaUsadosNestaEdicao ?? [])];
  const exclude = urls.map((u) => /\/api\/acervo-worker\/imagem\/([a-f0-9]{16})/.exec(u)?.[1]).filter(Boolean) as string[];
  try {
    const resposta = await fetch(`${base}/search`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query, exclude }),
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    if (!resposta.ok) return [];
    const dados = (await resposta.json()) as { images?: Registro[] };
    const publicaveis = (dados.images ?? []).filter(
      (r) => registroPublicavel(r) && !exclude.includes(r.hash_url),
    );
    return ordenarPeloEvento(publicaveis, pauta, query)
      .slice(0, maximo)
      .map((r) => {
        const a = assetDoRegistro(r, query, env);
        if (a) (a.metadata as Record<string, unknown>).legenda = r.legenda_completa ?? "";
        return a;
      })
      .filter((a): a is AssetVisual => a !== null);
  } catch {
    return [];
  }
}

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
  // O mesmo termo que a aprovação do plano põe na fila do coletor (03/12/2026).
  const atores = (pauta.classificacao?.atores ?? []).filter(Boolean).map(String);
  const query = (termoDaPauta({ storyId: pauta.storyId, atores, titulo: pauta.titulo || pauta.manchete || "" }) || pauta.titulo || pauta.manchete || "").trim();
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
    const imagem = ordenarPeloEvento(
      (dados.images ?? []).filter((r) => registroPublicavel(r) && !exclude.includes(r.hash_url),
      ),
      pauta,
      query,
    )[0];
    if (!imagem) return null;
    const asset = assetDoRegistro(imagem, query, env);
    if (!asset) return null;
    return {
      storyId: pauta.storyId, entidade: null,
      status: "SELECTED", motivo: null, assetSecundario: null, recusados: [],
      fontesConsultadas: [{ fonte: "acervo_worker", encontrados: dados.images?.length ?? 0, nota: imagem.pauta }],
      legenda: imagem.legenda_completa || imagem.credito || "",
      asset,
    } as ResultadoVisual;
  } catch {
    return null;
  }
}
