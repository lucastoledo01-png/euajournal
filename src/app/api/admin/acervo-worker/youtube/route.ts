import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireColetorOrAdmin } from "@/lib/server/api-auth";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";
import {
  JANELA_DO_COLETOR_HORAS,
  baixadoPeloColetor,
  bloqueadoPeloYoutube,
  enderecoDoColetorValido,
  metricasDoColetor,
} from "@/lib/server/social/reels/youtube-pelo-coletor";

export const dynamic = "force-dynamic";

const DO_YOUTUBE = /^https:\/\/(www\.|m\.)?(youtube\.com|youtu\.be)\//i;

type Linha = {
  id: string;
  fonte: string;
  permalink: string | null;
  titulo: string | null;
  motivo: string | null;
  metricas: Record<string, unknown> | null;
};

/**
 * Os Reels do YouTube que a VPS não conseguiu baixar (11/12/2026). Ver
 * `social/reels/youtube-pelo-coletor.ts`. O coletor do computador lê a lista,
 * baixa cada vídeo, sobe por `/videos/arquivo` e devolve o endereço no POST.
 */
export async function GET(req: NextRequest) {
  const negado = await requireColetorOrAdmin(req);
  if (negado) return negado;
  const desde = new Date(Date.now() - JANELA_DO_COLETOR_HORAS * 3_600_000).toISOString();
  const { data, error } = await getSupabaseAdminClient()
    .from("reels_candidatos")
    .select("id,fonte,permalink,titulo,motivo,metricas")
    .eq("estado", "falhou")
    .in("fonte", ["youtube", "link"])
    .gte("atualizada_em", desde)
    .order("atualizada_em", { ascending: false })
    .limit(20);
  if (error) return NextResponse.json({ ok: false, motivo: error.message }, { status: 502 });
  const itens = ((data ?? []) as Linha[])
    .filter((l) => l.permalink && DO_YOUTUBE.test(l.permalink))
    .filter((l) => bloqueadoPeloYoutube(l.motivo) && !baixadoPeloColetor(l.metricas))
    .map((l) => ({ id: l.id, url: l.permalink, titulo: l.titulo }));
  return NextResponse.json({ ok: true, itens });
}

/** Corpo: `{"id", "video_url", "legenda_vtt_texto"?}`. Volta o candidato à fila do worker, com o vídeo do coletor. */
export async function POST(req: NextRequest) {
  const negado = await requireColetorOrAdmin(req);
  if (negado) return negado;
  let corpo: { id?: unknown; video_url?: unknown; legenda_vtt_texto?: unknown };
  try {
    corpo = await req.json();
  } catch {
    return NextResponse.json({ ok: false, motivo: "corpo inválido" }, { status: 400 });
  }
  const id = typeof corpo.id === "string" ? corpo.id : "";
  const videoUrl = typeof corpo.video_url === "string" ? corpo.video_url : "";
  const legenda = typeof corpo.legenda_vtt_texto === "string" ? corpo.legenda_vtt_texto.slice(0, 500_000) : null;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ ok: false, motivo: "id inválido" }, { status: 400 });
  if (!enderecoDoColetorValido(videoUrl)) return NextResponse.json({ ok: false, motivo: "video_url não é um MP4 do bucket dos Reels" }, { status: 400 });

  const client = getSupabaseAdminClient();
  const { data: linha, error: erroLeitura } = await client
    .from("reels_candidatos")
    .select("id,estado,metricas")
    .eq("id", id)
    .maybeSingle();
  if (erroLeitura) return NextResponse.json({ ok: false, motivo: erroLeitura.message }, { status: 502 });
  if (!linha) return NextResponse.json({ ok: false, motivo: "candidato não existe" }, { status: 404 });
  if (linha.estado !== "falhou") return NextResponse.json({ ok: false, motivo: `candidato está ${linha.estado}` }, { status: 409 });

  // Preparo zerado: o worker prepara de novo, agora com o MP4 do Storage. Texto antigo também sai.
  const { data, error } = await client
    .from("reels_candidatos")
    .update({
      url_video: videoUrl,
      metricas: metricasDoColetor((linha.metricas ?? {}) as Record<string, unknown>, legenda),
      preparo: null,
      texto: null,
      estado: "escolhida",
      motivo: null,
      atualizada_em: new Date().toISOString(),
    })
    .eq("id", id)
    .eq("estado", "falhou")
    .select("id");
  if (error) return NextResponse.json({ ok: false, motivo: error.message }, { status: 502 });
  if (!data?.length) return NextResponse.json({ ok: false, motivo: "outro processo mexeu no candidato" }, { status: 409 });
  return NextResponse.json({ ok: true, id });
}
