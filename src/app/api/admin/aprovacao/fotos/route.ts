import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/server/api-auth";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";
import { depsDaFila } from "@/lib/server/aprovacao/integracao";
import { comoProjetoDaFila, projetoPeloSlug, quemDecide } from "@/lib/server/aprovacao/rotas";
import { fotosDaPeca, usarFotoCandidata } from "@/lib/server/mcp/fotos-da-peca";

/** As fotos candidatas de uma peça da fila (16/12/2026): GET lista, POST troca. Só com a sessão do painel. */
export const maxDuration = 300;

function falha(status: number, erro: unknown) {
  return NextResponse.json({ ok: false, error: erro instanceof Error ? erro.message : String(erro) }, { status });
}

export async function GET(req: NextRequest) {
  const denied = await requireAdmin(req);
  if (denied) return denied;
  try {
    const projeto = await projetoPeloSlug(req.nextUrl.searchParams.get("projeto"));
    if (!projeto) return falha(404, "projeto não encontrado");
    const p = comoProjetoDaFila(projeto);
    const client = getSupabaseAdminClient();
    const fotos = await fotosDaPeca(client, p, req.nextUrl.searchParams.get("id") ?? "", depsDaFila(client, p));
    return fotos ? NextResponse.json({ ok: true, fotos }) : falha(404, "peça não encontrada");
  } catch (e) {
    console.error("[ADMIN FOTOS]", e);
    return falha(500, e);
  }
}

export async function POST(req: NextRequest) {
  const denied = await requireAdmin(req);
  if (denied) return denied;
  try {
    const corpo = (await req.json().catch(() => ({}))) as { projeto?: unknown; id?: unknown; indice?: unknown };
    const projeto = await projetoPeloSlug(corpo.projeto);
    if (!projeto) return falha(404, "projeto não encontrado");
    if (typeof corpo.id !== "string" || !Number.isInteger(corpo.indice)) return falha(400, "informe o id da peça e o índice da foto");
    const p = comoProjetoDaFila(projeto);
    const client = getSupabaseAdminClient();
    const quem = quemDecide(req);
    const r = await usarFotoCandidata(client, p, corpo.id, corpo.indice as number, quem, depsDaFila(client, p));
    console.log(`[ADMIN FOTOS] ${projeto.slug} ${corpo.id} foto ${String(corpo.indice)} por ${quem}: ${r.ok ? "ok" : r.motivo}`);
    return r.ok ? NextResponse.json(r) : falha(409, r.motivo);
  } catch (e) {
    console.error("[ADMIN FOTOS]", e);
    return falha(500, e);
  }
}
