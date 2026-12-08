import type { SupabaseClient } from "@supabase/supabase-js";
import type { CalibracaoDoPerfil } from "./manchete";

/**
 * A régua do avaliador de manchetes, tirada do nosso perfil (08/12/2026).
 *
 * Curtidas e comentários vêm na própria listagem de mídia da Graph API, uma
 * chamada por cem posts, com a chave que publica. A tabela de métricas
 * (`instagram_metricas_post`) tinha 21 linhas nessa data, pouco para calibrar.
 * A manchete sai de `social_posts.title`, pelo `provider_post_id`.
 *
 * Post com menos de dois dias ainda está crescendo e fica de fora. Falha da
 * Meta devolve null: a avaliação segue sem calibração, nunca com número
 * inventado.
 */

const JANELA_DIAS = 60;
const MINIMO_DE_IDADE_MS = 2 * 86_400_000;
const QUANTOS = 6;
const VALIDADE_MS = 6 * 3_600_000;

type Midia = { id: string; timestamp: string; like_count?: number; comments_count?: number; media_type?: string };

let cache: { em: number; projectId: string; valor: CalibracaoDoPerfil | null } | null = null;

export function engajamento(m: Pick<Midia, "like_count" | "comments_count">): number {
  return (m.like_count ?? 0) + 3 * (m.comments_count ?? 0);
}

/** Pura: as melhores e as piores, a partir das mídias e das manchetes gravadas. */
export function montarCalibracao(midias: Midia[], manchetes: Map<string, string>, agoraMs: number): CalibracaoDoPerfil | null {
  const desde = agoraMs - JANELA_DIAS * 86_400_000;
  const linhas = midias
    .filter((m) => {
      const t = Date.parse(m.timestamp);
      return t >= desde && t <= agoraMs - MINIMO_DE_IDADE_MS && manchetes.has(m.id);
    })
    .map((m) => ({ manchete: manchetes.get(m.id)!, engajamento: engajamento(m), formato: m.media_type ?? "" }))
    .sort((a, b) => b.engajamento - a.engajamento);
  if (linhas.length < QUANTOS * 2) return null;
  return { melhores: linhas.slice(0, QUANTOS), piores: linhas.slice(-QUANTOS).reverse() };
}

export async function calibracaoDoPerfil(
  client: SupabaseClient,
  projectId: string,
  env: Record<string, string | undefined> = process.env,
  fetcher: typeof fetch = fetch,
): Promise<CalibracaoDoPerfil | null> {
  const agora = Date.now();
  if (cache && cache.projectId === projectId && agora - cache.em < VALIDADE_MS) return cache.valor;
  try {
    const { resolveInstagramToken } = await import("@/lib/server/social/instagram/meta-token");
    const conta = env.INSTAGRAM_ACCOUNT_ID?.trim();
    const token = await resolveInstagramToken(projectId, env);
    if (!conta || !token) return null;
    const desde = new Date(agora - JANELA_DIAS * 86_400_000).toISOString();
    const midias: Midia[] = [];
    let url: string | undefined =
      `https://graph.facebook.com/v22.0/${conta}/media?fields=id,timestamp,like_count,comments_count,media_type&limit=100&access_token=${encodeURIComponent(token)}`;
    for (let pagina = 0; url && pagina < 6; pagina++) {
      const r = await fetcher(url, { signal: AbortSignal.timeout(15_000) });
      const json = (await r.json().catch(() => ({}))) as { data?: Midia[]; paging?: { next?: string } };
      if (!r.ok || !Array.isArray(json.data)) throw new Error(`Meta ${r.status}`);
      midias.push(...json.data);
      if (!json.data.length || json.data[json.data.length - 1].timestamp < desde) break;
      url = json.paging?.next;
    }
    const ids = midias.map((m) => m.id);
    const manchetes = new Map<string, string>();
    for (let i = 0; i < ids.length; i += 100) {
      const { data } = await client
        .from("social_posts")
        .select("title, provider_post_id")
        .eq("project_id", projectId)
        .in("provider_post_id", ids.slice(i, i + 100));
      for (const l of (data ?? []) as Array<{ title: string | null; provider_post_id: string | null }>) {
        if (l.provider_post_id && l.title) manchetes.set(l.provider_post_id, l.title);
      }
    }
    const valor = montarCalibracao(midias, manchetes, agora);
    cache = { em: agora, projectId, valor };
    return valor;
  } catch (e) {
    console.warn("[MANCHETE] calibração indisponível:", e instanceof Error ? e.message : e);
    return null;
  }
}
