"use client";

import { useEffect, useState } from "react";
import type { ResumoDasVisitas } from "@/lib/server/visitas";

type AnalyticsData = { dias: number; visitas: ResumoDasVisitas; totalLeads: number; totalComments: number };

const n = (v: number) => v.toLocaleString("pt-BR");

function Cartao({ titulo, valor, nota }: { titulo: string; valor: number; nota: string }) {
  return (
    <div className="admin-glass rounded-2xl p-5">
      <p className="text-xs font-semibold text-[#71717a]">{titulo}</p>
      <p className="mt-2 text-3xl font-bold text-[#18181b]">{n(valor)}</p>
      <span className="mt-1 inline-block text-[11px] font-medium text-[#71717a]">{nota}</span>
    </div>
  );
}

function Lista({ titulo, nota, linhas }: { titulo: string; nota: string; linhas: Array<{ nome: string; valor: number; href?: string }> }) {
  return (
    <div className="admin-glass rounded-2xl p-6">
      <h3 className="text-sm font-bold text-[#18181b]">{titulo}</h3>
      <p className="mt-0.5 text-xs text-[#71717a]">{nota}</p>
      {linhas.length === 0 ? <p className="py-6 text-center text-xs text-[#71717a]">Nenhuma visita registrada ainda.</p> : null}
      <ul className="mt-4 divide-y divide-[#f4f4f5] text-xs">
        {linhas.map((l) => (
          <li key={l.nome} className="flex items-center justify-between gap-4 py-2.5">
            {l.href ? (
              <a href={l.href} target="_blank" rel="noopener" className="min-w-0 truncate font-semibold text-[#18181b] hover:underline">
                {l.nome}
              </a>
            ) : (
              <span className="min-w-0 truncate font-semibold text-[#18181b]">{l.nome}</span>
            )}
            <span className="font-bold text-[#18181b]">{n(l.valor)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A audiência do portal pelo contador próprio, sem cookies (16/12/2026). */
export function AdminAnalyticsDashboard() {
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/admin/analytics")
      .then((r) => r.json())
      .then((json) => {
        if (json.ok && json.analytics) setData(json.analytics);
      })
      .catch((err) => console.error("Erro ao carregar analytics:", err))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="py-12 text-center text-xs font-semibold text-[#71717a]">Carregando as visitas...</div>;
  if (!data) return <div className="py-12 text-center text-xs font-semibold text-[#c0322f]">Não consegui ler as visitas. Recarregue a página.</div>;

  const v = data.visitas;
  return (
    <div className="space-y-8">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Cartao titulo="Visitas" valor={v.visitas} nota={`Últimos ${data.dias} dias, ${n(v.noCelular)} pelo celular`} />
        <Cartao titulo="Páginas vistas" valor={v.paginas} nota={`Últimos ${data.dias} dias`} />
        <Cartao titulo="Visitas vindas de IA" valor={v.deIa} nota="ChatGPT, Perplexity, Gemini, Claude e Copilot" />
        <Cartao titulo="Inscrições pelo site" valor={data.totalLeads} nota="Desde o início" />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Lista titulo="De onde vieram" nota="Direto: endereço digitado ou aplicativo que não informa a origem." linhas={v.origens.map((o) => ({ nome: o.nome, valor: o.visitas }))} />
        <Lista titulo="Visitas por dia" nota="Horário de Brasília." linhas={v.porDia.map((d) => ({ nome: d.dia.split("-").reverse().join("/"), valor: d.visitas }))} />
      </div>
      <Lista titulo="Páginas mais vistas" nota="Robôs e quem usa o painel não entram na conta." linhas={v.maisLidas.map((p) => ({ nome: p.caminho, valor: p.vistas, href: p.caminho }))} />
    </div>
  );
}
