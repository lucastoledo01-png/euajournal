import { NextResponse } from "next/server";
import { normalizePageview } from "@/lib/server/platform-events";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";
import { aparelho, ehRobo, origemDaVisita } from "@/lib/server/visitas";
import { hostPublicoDoPedido } from "@/lib/server/mcp/origem";
import { paginaMedida } from "@/lib/medicao";

/** Uma página vista no portal. Não grava IP, cookie nem o navegador da pessoa (ver `visitas.ts`). */
export async function POST(request: Request) {
  const userAgent = request.headers.get("user-agent");
  const site = request.headers.get("sec-fetch-site");
  // Robô e pedido de outro site não contam, e a resposta não diz isso.
  if (ehRobo(userAgent) || (site && site !== "same-origin")) return new NextResponse(null, { status: 204 });

  const corpo = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  let path: string;
  try {
    path = normalizePageview({ path: corpo.path as string }).path.split(/[?#]/)[0];
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  if (!paginaMedida(path)) return new NextResponse(null, { status: 204 });

  const { error } = await getSupabaseAdminClient().from("pageviews").insert({
    path,
    referrer: origemDaVisita({
      referrer: corpo.referrer,
      utm: corpo.utm,
      interno: corpo.interno,
      userAgent,
      hostDoSite: hostPublicoDoPedido(request) ?? "",
    }),
    user_agent: aparelho(userAgent),
  });
  if (error) {
    console.error("[VISITAS] página vista não gravada:", error.message);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
  return new NextResponse(null, { status: 204 });
}
