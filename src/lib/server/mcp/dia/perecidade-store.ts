import type { SupabaseClient } from "@supabase/supabase-js";
import { nomesDoTitulo } from "@/lib/server/editorial/termometro";
import { blocoDosAntiexemplos } from "@/lib/server/editorial/fundacao";
import { lerAntiexemplos } from "@/lib/server/aprendizado/antiexemplos";
import type { DepsDaPerecidade, FatoDaPauta, ItemDaPerecidade } from "./perecidade";

/**
 * A data do fato, gravada na pauta (16/12/2026): `news_candidates.metadata_json.fato`
 * e, no vídeo, `reels_candidatos.metricas.fato`. Os dois campos têm outros
 * donos, então a gravação parte sempre do que está no banco.
 */

const ehUuid = (id: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(id);
const DIAS = 30;
type Json = Record<string, unknown>;
type Titulo = { titulo: string; publicadoEm: string };

const palavras = (t: string) =>
  new Set(
    t
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .split(/[^a-z0-9]+/)
      .filter((p) => p.length >= 4),
  );

/** Pura: os títulos mais parecidos com o da peça, sem repetir, em ordem de data. */
export function maisParecidos(titulo: string, linhas: Titulo[], maximo: number): Titulo[] {
  const meu = palavras(titulo);
  const vistos = new Set<string>();
  return linhas
    .map((l) => ({ l, n: [...palavras(l.titulo)].filter((p) => meu.has(p)).length }))
    .filter(({ l, n }) => n > 0 && !vistos.has(l.titulo) && vistos.add(l.titulo))
    .sort((a, b) => b.n - a.n || a.l.publicadoEm.localeCompare(b.l.publicadoEm))
    .slice(0, maximo)
    .map(({ l }) => l)
    .sort((a, b) => a.publicadoEm.localeCompare(b.publicadoEm));
}

export function perecidadeSupabase(client: SupabaseClient, projectId: string): DepsDaPerecidade {
  async function candidatas(ids: string[], campos: string): Promise<Json[]> {
    if (!ids.length) return [];
    const { data, error } = await client.from("news_candidates").select(campos).eq("project_id", projectId).in("story_id", ids);
    if (error) throw new Error(`perecidade: pautas ilegíveis: ${error.message}`);
    return (data ?? []) as unknown as Json[];
  }
  async function videos(ids: string[], campos: string): Promise<Json[]> {
    if (!ids.length) return [];
    const { data, error } = await client.from("reels_candidatos").select(campos).in("id", ids);
    if (error) throw new Error(`perecidade: vídeos ilegíveis: ${error.message}`);
    return (data ?? []) as unknown as Json[];
  }

  /** O que a coleta e o perfil já tinham com os mesmos nomes. Falha na leitura é histórico vazio, e o revisor busca na web. */
  async function passado(titulo: string): Promise<{ historico: Titulo[]; noPerfil: Titulo[] }> {
    const nomes = [...nomesDoTitulo(titulo)].filter((n) => /^[\p{L}\p{N}-]{3,}$/u.test(n)).slice(0, 3);
    if (!nomes.length) return { historico: [], noPerfil: [] };
    const desde = new Date(Date.now() - DIAS * 86_400_000).toISOString();
    const historico: Titulo[] = [];
    const noPerfil: Titulo[] = [];
    for (const nome of nomes) {
      const [c, p] = await Promise.all([
        client
          .from("news_candidates")
          .select("title, published_at")
          .eq("project_id", projectId)
          .gte("published_at", desde)
          .ilike("title", `%${nome}%`)
          .order("published_at", { ascending: true })
          .limit(400),
        client
          .from("social_posts")
          .select("title, caption, published_at")
          .eq("project_id", projectId)
          .eq("status", "published")
          .gte("published_at", desde)
          .ilike("caption", `%${nome}%`)
          .limit(60),
      ]);
      for (const l of (c.data ?? []) as Array<{ title: string; published_at: string }>) historico.push({ titulo: l.title, publicadoEm: l.published_at });
      for (const l of (p.data ?? []) as Array<{ title: string | null; caption: string | null; published_at: string }>) {
        noPerfil.push({ titulo: (l.title || String(l.caption ?? "").split("\n")[0]).slice(0, 160), publicadoEm: l.published_at });
      }
    }
    // O perfil escreve em português e a fonte em inglês: vale o nome, não a semelhança da frase.
    // Quem cita mais dos nomes vem primeiro: "Trump" sozinho traz o perfil inteiro.
    const vezes = new Map<string, number>();
    for (const t of noPerfil) vezes.set(t.titulo, (vezes.get(t.titulo) ?? 0) + 1);
    const doPerfil = [...new Map(noPerfil.map((t) => [t.titulo, t])).values()]
      .sort((a, b) => vezes.get(b.titulo)! - vezes.get(a.titulo)! || b.publicadoEm.localeCompare(a.publicadoEm))
      .slice(0, 12)
      .sort((a, b) => a.publicadoEm.localeCompare(b.publicadoEm));
    return { historico: maisParecidos(titulo, historico, 14), noPerfil: doPerfil };
  }

  return {
    antiexemplos: async () => blocoDosAntiexemplos(await lerAntiexemplos(client, projectId)),
    async fatos(ids) {
      const mapa = new Map<string, FatoDaPauta>();
      for (const l of await candidatas(ids.filter((i) => !ehUuid(i)), "story_id, metadata_json")) {
        const f = (l.metadata_json as { fato?: FatoDaPauta } | null)?.fato;
        // Sem a leitura do leitor (revisão de antes de 16/12 à tarde), a pauta é revista de novo.
        if (f?.fato_em && f.leitor) mapa.set(String(l.story_id), f);
      }
      for (const l of await videos(ids.filter(ehUuid), "id, metricas")) {
        const f = (l.metricas as { fato?: FatoDaPauta } | null)?.fato;
        // Sem a leitura do leitor (revisão de antes de 16/12 à tarde), a pauta é revista de novo.
        if (f?.fato_em && f.leitor) mapa.set(String(l.id), f);
      }
      return mapa;
    },
    async itens(ids) {
      const base: Array<Omit<ItemDaPerecidade, "historico" | "noPerfil">> = [
        ...(await candidatas(ids.filter((i) => !ehUuid(i)), "story_id, title, summary, published_at")).map((l) => ({
          id: String(l.story_id),
          titulo: String(l.title ?? ""),
          resumo: String(l.summary ?? ""),
          publicadoEm: (l.published_at as string | null) ?? null,
        })),
        ...(await videos(ids.filter(ehUuid), "id, titulo, publicado_em, metricas")).map((l) => ({
          id: String(l.id),
          titulo: String(l.titulo ?? ""),
          resumo: String((l.metricas as { angulo?: { fato?: string } } | null)?.angulo?.fato ?? ""),
          publicadoEm: (l.publicado_em as string | null) ?? null,
        })),
      ];
      const saida: ItemDaPerecidade[] = [];
      for (const b of base) saida.push({ ...b, ...(await passado(b.titulo)) });
      return saida;
    },
    async gravar(fatos) {
      const ids = Object.keys(fatos);
      for (const l of await candidatas(ids.filter((i) => !ehUuid(i)), "story_id, metadata_json")) {
        const id = String(l.story_id);
        const { error } = await client
          .from("news_candidates")
          .update({ metadata_json: { ...((l.metadata_json ?? {}) as Json), fato: fatos[id] } })
          .eq("project_id", projectId)
          .eq("story_id", id);
        if (error) throw new Error(`perecidade: a data do fato não foi gravada: ${error.message}`);
      }
      for (const l of await videos(ids.filter(ehUuid), "id, metricas")) {
        const id = String(l.id);
        const { error } = await client.from("reels_candidatos").update({ metricas: { ...((l.metricas ?? {}) as Json), fato: fatos[id] } }).eq("id", id);
        if (error) throw new Error(`perecidade: a data do fato não foi gravada: ${error.message}`);
      }
    },
  };
}

/** A data do fato e a da matéria, pelo `story_id` da peça: o Reel é `reel:<fonte>:<origem_id>`. Null: não se sabe. */
export async function datasDaPeca(client: SupabaseClient, projectId: string, storyId: string): Promise<{ fatoEm: string | null; publicadoEm: string | null } | null> {
  const reel = /^reel:([^:]+):(.+)$/.exec(storyId);
  if (reel) {
    const { data, error } = await client
      .from("reels_candidatos")
      .select("publicado_em, metricas")
      .eq("project_id", projectId)
      .eq("fonte", reel[1])
      .eq("origem_id", reel[2])
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data ? { fatoEm: (data.metricas as { fato?: FatoDaPauta } | null)?.fato?.fato_em ?? null, publicadoEm: data.publicado_em ?? null } : null;
  }
  const { data, error } = await client
    .from("news_candidates")
    .select("published_at, metadata_json")
    .eq("project_id", projectId)
    .eq("story_id", storyId)
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data ? { fatoEm: (data.metadata_json as { fato?: FatoDaPauta } | null)?.fato?.fato_em ?? null, publicadoEm: data.published_at ?? null } : null;
}
