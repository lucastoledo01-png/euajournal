import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireColetorOrAdmin } from "@/lib/server/api-auth";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";

export const dynamic = "force-dynamic";

/**
 * O pacote do coletor de fotos (03/12/2026).
 *
 * O Claude no computador de quem produz o dia instala o coletor sozinho: pede
 * o token do coletor, baixa o zip daqui e instala. O repositório do coletor é
 * privado, e pedir login do GitHub na máquina da operadora seria um passo a
 * mais. O zip mora no bucket privado `ferramentas` do Storage; atualizar o
 * coletor é subir um zip novo, sem deploy.
 */
export async function GET(req: NextRequest) {
  const negado = await requireColetorOrAdmin(req);
  if (negado) return negado;
  const { data, error } = await getSupabaseAdminClient().storage.from("ferramentas").download("coletor-eua.zip");
  if (error || !data) {
    return NextResponse.json({ ok: false, motivo: `o pacote não pôde ser lido: ${error?.message ?? "vazio"}` }, { status: 502 });
  }
  return new Response(data, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="coletor-eua.zip"',
      "Cache-Control": "no-store",
    },
  });
}
