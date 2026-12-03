import { sessaoDoPainelValida } from "@/lib/server/aprovacao/sessao-da-pagina";

export const dynamic = "force-dynamic";

/**
 * As fotos que o Acervo Worker já baixou (03/12/2026), numa página só.
 *
 * O dono pediu um link para ver tudo o que está no acervo. A lista vem da rota
 * `/catalogo` do worker, lida aqui no servidor com o token, que não sai dele;
 * as miniaturas passam por `/api/acervo-worker/miniatura`, e o clique abre o
 * original em `/api/acervo-worker/imagem`.
 */

type Foto = {
  hash_url: string;
  pauta: string;
  titulo_materia?: string | null;
  legenda_completa?: string | null;
  credito?: string | null;
  url_materia?: string | null;
  data_coleta?: string | null;
  largura?: number;
  altura?: number;
};

async function lerCatalogo(): Promise<{ fotos: Foto[]; erro: string | null }> {
  const base = process.env.ACERVO_WORKER_URL?.replace(/\/$/, "");
  const token = process.env.ACERVO_API_TOKEN;
  if (!base || !token) return { fotos: [], erro: "ACERVO_WORKER_URL ou ACERVO_API_TOKEN ausente no serviço web." };
  try {
    const r = await fetch(`${base}/catalogo`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    if (!r.ok) return { fotos: [], erro: `O worker respondeu HTTP ${r.status}.` };
    const dados = (await r.json()) as { imagens?: Foto[] };
    return { fotos: (dados.imagens ?? []).filter((f) => /^[a-f0-9]{16}$/.test(f.hash_url)), erro: null };
  } catch (e) {
    return { fotos: [], erro: `Worker inalcançável: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export default async function GaleriaDoWorker({
  params,
  searchParams,
}: {
  params: Promise<{ projeto: string }>;
  searchParams?: Promise<{ q?: string }>;
}) {
  const { projeto } = await params;
  if (!(await sessaoDoPainelValida())) {
    return <p style={{ padding: 32 }}>Sessão do painel expirada. Entre no painel e abra este link de novo.</p>;
  }
  const q = ((await searchParams)?.q ?? "").trim().toLowerCase();
  const { fotos, erro } = await lerCatalogo();
  const visiveis = q
    ? fotos.filter((f) =>
        [f.pauta, f.titulo_materia, f.legenda_completa, f.credito].some((t) => (t ?? "").toLowerCase().includes(q)),
      )
    : fotos;

  return (
    <main style={{ padding: 24, fontFamily: "system-ui, sans-serif" }}>
      <p style={{ margin: "0 0 12px", fontSize: 13 }}>
        <a href={`/admin/${projeto}`}>← Painel</a>
        {" · "}
        <a href={`/admin/${projeto}/acervo`}>Acervo próprio</a>
        {" · "}
        <a href={`/admin/${projeto}/acervo-externo`}>Acervo externo</a>
      </p>
      <h1 style={{ fontSize: 22, margin: "0 0 4px" }}>Acervo</h1>
      <p style={{ margin: "0 0 16px", color: "#555" }}>
        {erro ?? `${visiveis.length} de ${fotos.length} foto(s), mais recentes primeiro.`}
      </p>
      <form style={{ marginBottom: 20 }}>
        <input name="q" defaultValue={q} placeholder="Filtrar por pauta, legenda ou crédito" style={{ padding: 8, width: 320 }} />
        <button style={{ padding: "8px 14px", marginLeft: 8 }}>Filtrar</button>
      </form>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: 16 }}>
        {visiveis.map((f) => (
          <figure key={f.hash_url} style={{ margin: 0, border: "1px solid #ddd", borderRadius: 8, overflow: "hidden" }}>
            <a href={`/api/acervo-worker/imagem/${f.hash_url}`} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/acervo-worker/miniatura/${f.hash_url}`}
                alt={f.legenda_completa ?? f.pauta}
                loading="lazy"
                style={{ width: "100%", aspectRatio: "3 / 2", objectFit: "cover", display: "block" }}
              />
            </a>
            <figcaption style={{ padding: 10, fontSize: 13, lineHeight: 1.4 }}>
              {/* O título é o da matéria; a busca que trouxe a foto fica embaixo, menor (03/12/2026). */}
              <strong>{f.titulo_materia ?? f.pauta}</strong>
              <div style={{ color: "#555" }}>{f.legenda_completa}</div>
              <div style={{ color: "#888", marginTop: 4 }}>busca: {f.pauta}</div>
              <div style={{ color: "#888", marginTop: 4 }}>
                {f.credito} · {f.largura}x{f.altura} · {(f.data_coleta ?? "").slice(0, 10)}
              </div>
              {f.url_materia ? (
                <a href={f.url_materia} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>
                  matéria
                </a>
              ) : null}
            </figcaption>
          </figure>
        ))}
      </div>
    </main>
  );
}
