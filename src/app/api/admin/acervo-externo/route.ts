import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/api-auth";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";
import { DEFAULT_PROJECT_SLUG, getProjectBySlug, projectToday } from "@/lib/server/projects";
import { fotosDaPauta, lerCatalogo } from "@/lib/server/acervo-externo/catalogo";
import { pautasComTermo } from "@/lib/server/acervo-externo/pautas";

/**
 * O acervo externo da VPS para as pautas do plano de um dia (02/12/2026): o
 * catálogo que a coleta grava em ACERVO_PATH, cruzado com o termo de cada
 * pauta. Só leitura.
 */
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const negado = await requireAdmin(req);
  if (negado) return negado;

  const slug = req.nextUrl.searchParams.get("projeto") || DEFAULT_PROJECT_SLUG;
  try {
    const projeto = await getProjectBySlug(slug);
    if (!projeto) return NextResponse.json({ ok: false, error: `projeto "${slug}" não existe` }, { status: 404 });
    const pedida = req.nextUrl.searchParams.get("data") ?? "";
    const data = /^\d{4}-\d{2}-\d{2}$/.test(pedida) ? pedida : projectToday(projeto);

    const catalogo = await lerCatalogo();
    if (!catalogo.ok) return NextResponse.json({ ok: true, data, configurado: catalogo.configurado, erro: catalogo.motivo, pautas: [], total: 0 });

    const client = getSupabaseAdminClient();
    const { data: plano, error } = await client
      .from("planos_do_dia")
      .select("itens, estado")
      .eq("project_id", projeto.id)
      .eq("data", data)
      .maybeSingle();
    if (error) throw new Error(`o plano do dia não pôde ser lido: ${error.message}`);

    const pautas = plano ? await pautasComTermo(client, projeto.id, plano.itens ?? {}) : [];
    return NextResponse.json({
      ok: true,
      data,
      configurado: true,
      estadoDoPlano: plano?.estado ?? null,
      total: catalogo.fotos.length,
      pautas: pautas.map((p) => ({ ...p, fotos: fotosDaPauta(catalogo.fotos, [p.termo]) })),
    });
  } catch (erro) {
    return NextResponse.json({ ok: false, error: erro instanceof Error ? erro.message : String(erro) }, { status: 500 });
  }
}
