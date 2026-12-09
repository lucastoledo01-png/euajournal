import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireColetorOrAdmin } from "@/lib/server/api-auth";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";
import { DEFAULT_PROJECT_SLUG, getProjectBySlug } from "@/lib/server/projects";
import { lerVideosDoSite, linhaDoVideoDoSite } from "@/lib/server/social/reels/videos-do-site";

export const dynamic = "force-dynamic";

/**
 * Os vídeos da Reuters e da Bloomberg que o coletor do computador lê no site
 * (09/12/2026). Mesma autorização das notícias. Corpo:
 * `{"itens": [{site, url, titulo, descricao, publicado_em, video_url, legenda_vtt, transcricao, segundos}]}`.
 * Viram candidatos de Reel com nota acima de qualquer vídeo do YouTube.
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
  const { videos, recusados } = lerVideosDoSite(corpo?.itens);
  const projeto = await getProjectBySlug(DEFAULT_PROJECT_SLUG);
  if (!projeto) return NextResponse.json({ ok: false, motivo: "projeto não encontrado" }, { status: 500 });

  const client = getSupabaseAdminClient();
  const erros: string[] = [];
  let gravados = 0;
  if (videos.length) {
    const { data, error } = await client
      .from("reels_candidatos")
      .upsert(videos.map((v) => linhaDoVideoDoSite(projeto.id, v)), { onConflict: "project_id,fonte,origem_id", ignoreDuplicates: true })
      .select("id");
    if (error) erros.push(error.message);
    else gravados = data?.length ?? 0;
  }
  await client.from("platform_events").insert({
    project_id: projeto.id,
    event_type: "coletor_videos",
    payload: { coletor: req.headers.get("x-coletor"), recebidos: videos.length + recusados.length, gravados, ja_existiam: videos.length - gravados, recusados, erros },
  });
  return NextResponse.json({ ok: erros.length === 0, gravados, ja_existiam: videos.length - gravados, recusados, erros });
}
