import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";
import { requireAdmin } from "@/lib/server/api-auth";
import { resumirVisitas, type LinhaDeVisita } from "@/lib/server/visitas";

const DIAS = 7;
const PAGINA = 1000;
const TETO = 50_000;

/** As páginas vistas do período, de mil em mil: o PostgREST não devolve mais que isso por vez. */
async function lerVisitas(supabase: ReturnType<typeof getSupabaseAdminClient>): Promise<LinhaDeVisita[]> {
  const desde = new Date(Date.now() - DIAS * 86_400_000).toISOString();
  const linhas: LinhaDeVisita[] = [];
  for (let de = 0; de < TETO; de += PAGINA) {
    const { data, error } = await supabase
      .from("pageviews")
      .select("path, referrer, user_agent, created_at")
      .gte("created_at", desde)
      .order("created_at", { ascending: false })
      .range(de, de + PAGINA - 1);
    if (error) throw new Error(`não consegui ler as visitas: ${error.message}`);
    linhas.push(...((data ?? []) as LinhaDeVisita[]));
    if ((data ?? []).length < PAGINA) break;
  }
  return linhas;
}

export async function GET(req: NextRequest) {
  const authErr = await requireAdmin(req);
  if (authErr) return authErr;

  const supabase = getSupabaseAdminClient();

  // 1. Leads de Newsletter (contagem real no banco)
  const { count: realLeads } = await supabase
    .from("newsletter_leads")
    .select("*", { count: "exact", head: true });

  // 3. Comentários Reais
  const { count: realComments } = await supabase
    .from("article_comments")
    .select("*", { count: "exact", head: true });

  // 5. Eventos da plataforma
  const { data: recentEvents } = await supabase
    .from("platform_events")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(10);

  let visitas;
  try {
    visitas = resumirVisitas(await lerVisitas(supabase), "America/Sao_Paulo");
  } catch (e) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    analytics: {
      dias: DIAS,
      visitas,
      totalLeads: realLeads || 0,
      totalComments: realComments || 0,
      recentEvents: recentEvents || [],
    },
  });
}
