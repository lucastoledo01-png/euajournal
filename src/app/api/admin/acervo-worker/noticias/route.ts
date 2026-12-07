import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireColetorOrAdmin } from "@/lib/server/api-auth";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";
import { DEFAULT_PROJECT_SLUG, getProjectBySlug } from "@/lib/server/projects";
import { projetoDaFonte } from "@/lib/server/mcp/post/deps";
import { criarCandidatosStore } from "@/lib/server/editorial/candidatos-store";
import { lerNoticiasDoColetor } from "@/lib/server/acervo-externo/noticias-do-coletor";

export const dynamic = "force-dynamic";

/**
 * As notícias da Reuters que o coletor do computador lê no Chrome (07/12/2026).
 *
 * Mesma autorização da fila de fotos: o CRON_SECRET e o cabeçalho
 * `X-Coletor`. Corpo: `{"itens": [{url, title, summary, published_at, texto}]}`.
 * Grava como `collected` no projeto que é a fonte das pautas, e a triagem do
 * dia seguinte já as lê, com a Reuters entre as fontes prioritárias.
 */
export async function POST(req: NextRequest) {
  const negado = await requireColetorOrAdmin(req);
  if (negado) return negado;
  let corpo: { itens?: unknown };
  try {
    corpo = await req.json();
  } catch {
    return NextResponse.json({ ok: false, motivo: "corpo inválido" }, { status: 400 });
  }
  const { linhas, recusadas } = lerNoticiasDoColetor(corpo?.itens);

  const projeto = await getProjectBySlug(DEFAULT_PROJECT_SLUG);
  const fonte = projeto ? await projetoDaFonte(projeto) : null;
  if (!fonte) return NextResponse.json({ ok: false, motivo: "projeto não encontrado" }, { status: 500 });

  const client = getSupabaseAdminClient();
  const r = linhas.length ? await criarCandidatosStore(client).gravarNovas(fonte.id, linhas) : { gravadas: 0, reaproveitadas: 0, erros: [] as string[] };

  await client.from("platform_events").insert({
    project_id: fonte.id,
    event_type: "coletor_noticias",
    payload: { coletor: req.headers.get("x-coletor"), recebidas: linhas.length + recusadas.length, gravadas: r.gravadas, ja_existiam: r.reaproveitadas, recusadas, erros: r.erros },
  });

  return NextResponse.json({ ok: r.erros.length === 0, gravadas: r.gravadas, ja_existiam: r.reaproveitadas, recusadas, erros: r.erros });
}
