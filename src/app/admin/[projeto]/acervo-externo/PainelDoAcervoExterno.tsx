"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PortaoAdmin } from "@/components/admin/PortaoAdmin";

type Foto = { caminho: string; titulo: string; legenda: string; credito: string; urlMateria: string; largura: number; altura: number };
type Pauta = { storyId: string; titulo: string; termo: string; fotos: Foto[] };
type Resposta = {
  ok: boolean;
  error?: string;
  data?: string;
  configurado?: boolean;
  erro?: string;
  estadoDoPlano?: string | null;
  total?: number;
  pautas?: Pauta[];
};

const imagem = (caminho: string, w?: number) =>
  `/api/admin/acervo-externo/imagem?caminho=${encodeURIComponent(caminho)}${w ? `&w=${w}` : ""}`;

export function PainelDoAcervoExterno({ slug }: { slug: string }) {
  return (
    <PortaoAdmin>
      <Conteudo slug={slug} />
    </PortaoAdmin>
  );
}

function Conteudo({ slug }: { slug: string }) {
  const [data, setData] = useState("");
  const [dados, setDados] = useState<Resposta | null>(null);

  useEffect(() => {
    let ativo = true;
    setDados(null);
    void (async () => {
      try {
        const r = await fetch(`/api/admin/acervo-externo?projeto=${encodeURIComponent(slug)}${data ? `&data=${data}` : ""}`);
        const json = (await r.json()) as Resposta;
        if (ativo) setDados(json);
      } catch (erro) {
        if (ativo) setDados({ ok: false, error: (erro as Error).message });
      }
    })();
    return () => {
      ativo = false;
    };
  }, [slug, data]);

  return (
    <main style={{ maxWidth: 1100, margin: "0 auto", padding: "24px 16px", fontFamily: "var(--font-jakarta), sans-serif" }}>
      <p>
        <Link href={`/admin/${slug}`}>Voltar ao projeto</Link>
      </p>
      <h1 style={{ fontSize: 24, fontWeight: 700 }}>Acervo externo</h1>
      <p style={{ color: "#4b5563" }}>
        Fotos que a coleta externa já baixou para as pautas do plano. Os termos de busca são gravados quando o plano é aprovado.{" "}
        <label>
          Dia: <input type="date" value={data || dados?.data || ""} onChange={(e) => setData(e.target.value)} />
        </label>
      </p>
      <p style={{ background: "#fef3c7", border: "1px solid #f59e0b", padding: "8px 12px", borderRadius: 6 }}>
        Fotos de agência (Reuters) só vão ao ar com licença comercial vigente para Instagram e site. Sem licença, use como referência.
      </p>

      {!dados && <p>Carregando…</p>}
      {dados && !dados.ok && <p style={{ color: "#b91c1c" }}>Não foi possível ler: {dados.error}</p>}
      {dados?.ok && dados.configurado === false && (
        <p>
          O acervo externo não está configurado nesta VPS: falta <code>ACERVO_PATH</code> no ambiente do serviço web.
        </p>
      )}
      {dados?.ok && dados.configurado && dados.erro && <p style={{ color: "#b91c1c" }}>Catálogo ilegível: {dados.erro}</p>}

      {dados?.ok && dados.configurado && !dados.erro && (
        <>
          <p>
            {dados.total} foto(s) no catálogo. Plano de {dados.data}: {dados.estadoDoPlano ?? "não existe"}.
          </p>
          {(dados.pautas ?? []).map((p) => (
            <section key={p.storyId} style={{ marginTop: 24 }}>
              <h2 style={{ fontSize: 17, fontWeight: 700 }}>{p.titulo}</h2>
              <p style={{ color: "#6b7280", fontSize: 13 }}>
                termo de busca: <code>{p.termo || "(nenhum)"}</code> · {p.fotos.length} foto(s)
              </p>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 12 }}>
                {p.fotos.map((f) => (
                  <figure key={f.caminho} style={{ margin: 0, border: "1px solid #e5e7eb", borderRadius: 6, overflow: "hidden" }}>
                    <a href={imagem(f.caminho)} target="_blank" rel="noreferrer">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={imagem(f.caminho, 440)} alt={f.legenda || f.titulo} style={{ width: "100%", aspectRatio: "4 / 3", objectFit: "cover", display: "block" }} />
                    </a>
                    <figcaption style={{ padding: 8, fontSize: 12 }}>
                      {f.titulo && <strong style={{ display: "block", marginBottom: 4 }}>{f.titulo}</strong>}
                      <span style={{ display: "block", color: "#374151" }}>{f.legenda}</span>
                      <span style={{ display: "block", color: "#6b7280", marginTop: 4 }}>
                        {f.credito} · {f.largura}x{f.altura}
                      </span>
                    </figcaption>
                  </figure>
                ))}
              </div>
            </section>
          ))}
        </>
      )}
    </main>
  );
}
