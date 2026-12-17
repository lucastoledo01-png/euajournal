"use client";

import { useEffect, useState } from "react";
import type { CandidataNoPainel } from "@/lib/server/mcp/fotos-da-peca";

/**
 * As fotos que a busca achou para a pauta (16/12/2026), com origem, medida e
 * crédito. A da agência sem licença cadastrada aparece como pendente, e usá-la
 * pede confirmação: a decisão é do dono, e não da plataforma.
 */
export function FotosCandidatas({ slug, id, pode, carrossel = false, abertas = false, aoTrocar }: { slug: string; id: string; pode: boolean; carrossel?: boolean; abertas?: boolean; aoTrocar: () => void }) {
  const [fotos, setFotos] = useState<CandidataNoPainel[] | null>(null);
  const [erro, setErro] = useState("");
  const [recado, setRecado] = useState("");
  const [confirmar, setConfirmar] = useState<number | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const [aberta, setAberta] = useState(abertas);

  // A lista só é buscada quando aparece; no rascunho sem foto ela já nasce aberta.
  useEffect(() => {
    if (!aberta) return;
    let vivo = true;
    fetch(`/api/admin/aprovacao/fotos?projeto=${encodeURIComponent(slug)}&id=${encodeURIComponent(id)}`, { cache: "no-store" })
      .then((r) => r.json() as Promise<{ ok: boolean; fotos?: CandidataNoPainel[]; error?: string }>)
      .then((c) => {
        if (!vivo) return;
        if (c.ok) setFotos(c.fotos ?? []);
        else setErro(c.error ?? "não consegui ler as fotos");
      })
      .catch((e: unknown) => vivo && setErro(e instanceof Error ? e.message : String(e)));
    return () => {
      vivo = false;
    };
  }, [aberta, slug, id]);

  const usar = async (f: CandidataNoPainel) => {
    if (f.licencaPendente && confirmar !== f.indice) {
      setConfirmar(f.indice);
      return;
    }
    setOcupado(true);
    setErro("");
    try {
      const r = await fetch("/api/admin/aprovacao/fotos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projeto: slug, id, indice: f.indice }),
      });
      const c = (await r.json()) as { ok: boolean; detalhe?: string; error?: string };
      if (c.ok) {
        setRecado(c.detalhe ?? "Foto trocada.");
        setFotos((todas) => todas?.map((x) => ({ ...x, emUso: x.indice === f.indice })) ?? null);
        aoTrocar();
      } else setErro(c.error ?? "a foto não foi trocada");
    } catch (e) {
      setErro(e instanceof Error ? e.message : String(e));
    } finally {
      setOcupado(false);
      setConfirmar(null);
    }
  };

  return (
    <details
      className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[12px] text-slate-600"
      open={aberta}
      onToggle={(e) => setAberta(e.currentTarget.open)}
    >
      <summary className="cursor-pointer select-none font-medium text-slate-700">Fotos candidatas</summary>
      {recado ? <p className="mt-2 rounded-md bg-[#DCFCE7] p-2 text-[#14532D]">{recado}</p> : null}
      {erro ? <p className="mt-2 rounded-md bg-rose-50 p-2 text-rose-800">{erro}</p> : null}
      {!fotos && !erro ? <p className="mt-2">Carregando...</p> : null}
      {fotos?.length === 0 ? <p className="mt-2">A busca não guardou candidatas para esta pauta.</p> : null}
      <ul className="mt-2 grid gap-3 sm:grid-cols-2">
        {fotos?.map((f) => (
          <li key={f.indice} className="overflow-hidden rounded-lg border border-slate-200" data-pendente={f.licencaPendente}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={f.previa} alt={f.legenda ?? `Candidata ${f.indice + 1}`} className="aspect-[4/3] w-full bg-slate-100 object-contain" loading="lazy" />
            <div className="space-y-1 p-2.5">
              <p className="font-medium text-slate-900">
                {[f.fotografo, f.agencia || f.fonte.replace(/_/g, " ")].filter(Boolean).join(" · ")}
              </p>
              <p>Crédito da fonte: {f.creditoOriginal || "não informado"}</p>
              <p>{f.largura && f.altura ? `${f.largura} x ${f.altura} px` : "Medida não informada"}</p>
              {f.foraDoCarrossel ? (
                <p className="font-medium text-[#92400E]">Pequena para o carrossel. Serve para o portal e a newsletter.</p>
              ) : null}
              {f.licencaPendente ? (
                <p className="font-medium text-[#92400E]">Licença pendente: não há licença cadastrada.</p>
              ) : (
                <p>Licença: {f.licenca || "cadastrada"}</p>
              )}
              {f.legenda ? <p className="line-clamp-3">{f.legenda}</p> : null}
              {f.pagina ? (
                <a href={f.pagina} target="_blank" rel="noreferrer" className="inline-block font-medium text-slate-800 underline underline-offset-2">
                  Ver na origem
                </a>
              ) : null}
              {f.emUso ? (
                <p className="font-semibold text-[#14532D]">Em uso na capa</p>
              ) : pode && !(carrossel && f.foraDoCarrossel) ? (
                <button type="button" className="admin-botao-secundario w-full" disabled={ocupado} onClick={() => void usar(f)}>
                  {ocupado ? "Trocando..." : confirmar === f.indice ? "Confirmo que posso usar esta foto" : "Usar esta foto"}
                </button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
