import type { getSupabaseAdminClient } from "../../supabase-admin";
import { horarioSemColar } from "../espacamento";

/*
 * A Meta recusou, e isso passa: o post espera e tenta de novo (16/12/2026).
 *
 * Em 08/12 a Meta recusou 12 posts aprovados, e em 15 e 16/12 mais 9, todos na
 * CRIAÇÃO do container, com "does not exist / missing permissions" e "(#10)
 * Requires instagram_content_publish permission". O token era o mesmo antes e
 * depois, e o acesso voltou sem ninguém trocar nada no código. Cada um virou
 * `failed` na primeira recusa, e `failed` não volta sozinho: o feed ficou com
 * 3 posts num dia de 11.
 *
 * Só a criação do container entra aqui, porque ela vem ANTES da publicação:
 * tentar de novo não duplica post. Falha no publicar, ou depois dele, continua
 * indo para a revisão, como sempre.
 */
export const ESPERA_DA_NOVA_TENTATIVA_MINUTOS = 30;
/** Depois disso a notícia é de ontem, e o post fica `failed` para alguém decidir. */
export const PRAZO_DAS_TENTATIVAS_HORAS = 24;

const NA_CRIACAO_DO_CONTAINER = /^Falha ao criar o container/;
const RECUSA_QUE_PASSA =
  /\(#10\)|\(#200\)|missing permissions|requires \w+ permission|does not have permission|unexpected error|unknown error|temporarily unavailable|try again later|retry your request|fetch failed/i;

export function recusaQuePassa(mensagem: string): boolean {
  return NA_CRIACAO_DO_CONTAINER.test(mensagem) && RECUSA_QUE_PASSA.test(mensagem);
}

export interface RegistroDaTentativa {
  primeira_em: string;
  ultima_em: string;
  vezes: number;
  motivo: string;
}

/** O registro atualizado, ou null quando o prazo acabou. */
export function proximaTentativa(conteudo: unknown, motivo: string, agoraMs: number): RegistroDaTentativa | null {
  const anterior = (conteudo as { nova_tentativa?: Partial<RegistroDaTentativa> } | null)?.nova_tentativa;
  const lida = Date.parse(anterior?.primeira_em ?? "");
  const primeira = Number.isFinite(lida) ? lida : agoraMs;
  if (agoraMs - primeira >= PRAZO_DAS_TENTATIVAS_HORAS * 3_600_000) return null;
  return {
    primeira_em: new Date(primeira).toISOString(),
    ultima_em: new Date(agoraMs).toISOString(),
    vezes: (Number.isFinite(lida) ? Number(anterior?.vezes ?? 0) : 0) + 1,
    motivo: motivo.slice(0, 300),
  };
}

/**
 * Devolve o post à agenda. `null` quando não é caso de tentar de novo, ou
 * quando não deu para gravar: aí vale o caminho de sempre, que marca `failed`.
 */
export async function adiarPublicacao(
  supabase: ReturnType<typeof getSupabaseAdminClient>,
  post: { id: string; projectId: string; conteudo: unknown },
  mensagem: string,
  agoraMs: number = Date.now(),
): Promise<{ quando: string; vezes: number } | null> {
  if (!recusaQuePassa(mensagem)) return null;
  const registro = proximaTentativa(post.conteudo, mensagem, agoraMs);
  if (!registro) return null;

  // A linha de agora: o manifesto foi reescrito durante esta tentativa.
  const { data: linha, error: erroDaLinha } = await supabase
    .from("social_posts")
    .select("content_json, slides_manifest")
    .eq("id", post.id)
    .maybeSingle();
  if (erroDaLinha || !linha) return null;

  const { data: vizinhos, error: erroDosVizinhos } = await supabase
    .from("social_posts")
    .select("id, scheduled_at, dry_run")
    .eq("project_id", post.projectId)
    .eq("platform", "instagram")
    .in("status", ["scheduled", "published"])
    .neq("id", post.id)
    .gte("scheduled_at", new Date(agoraMs - 2 * 3_600_000).toISOString());
  if (erroDosVizinhos) return null;

  const conteudo = (linha.content_json ?? {}) as Record<string, unknown>;
  const quando = new Date(
    horarioSemColar({
      planejadoMs: agoraMs + ESPERA_DA_NOVA_TENTATIVA_MINUTOS * 60_000,
      agoraMs,
      ocupadosMs: (vizinhos ?? []).filter((v) => v.dry_run !== true).map((v) => Date.parse(String(v.scheduled_at ?? ""))),
      madrugadaLiberada: conteudo.publicar_de_madrugada === true,
    }),
  ).toISOString();

  const campos: Record<string, unknown> = {
    status: "scheduled",
    scheduled_at: quando,
    error_message: `NOVA TENTATIVA ${registro.vezes}: ${mensagem}`.slice(0, 1000),
    content_json: { ...conteudo, nova_tentativa: registro },
    updated_at: new Date(agoraMs).toISOString(),
  };
  // Container filho da Meta expira em 24 horas: a próxima tentativa cria os dela.
  if (Array.isArray(linha.slides_manifest)) {
    campos.slides_manifest = (linha.slides_manifest as unknown[]).map((s) =>
      s && typeof s === "object" ? { ...s, provider_child_id: null } : s,
    );
  }
  // `generated` é a posse deste giro: sem ela, a linha é de outro e não se mexe.
  const { data: gravadas, error } = await supabase
    .from("social_posts")
    .update(campos)
    .eq("id", post.id)
    .eq("status", "generated")
    .select("id");
  if (error || !gravadas?.length) return null;
  return { quando, vezes: registro.vezes };
}
