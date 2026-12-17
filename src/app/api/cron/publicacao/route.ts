import { NextResponse, after } from "next/server";
import type { NextRequest } from "next/server";
import { requireCron } from "@/lib/server/api-auth";
import { publicarOQueVenceu } from "@/lib/server/publicacao-agendada";
import { DEFAULT_PROJECT_SLUG, listProjects } from "@/lib/server/projects";
import { atenderFilaDeFotos } from "@/lib/server/acervo-externo/fotos-online";
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";
import { coletaAgendada } from "@/lib/server/newsroom/coleta-agendada";
import { rodadaAgendadaDosCanais } from "@/lib/server/social/reels/rodada-dos-canais";

export const maxDuration = 60;

/**
 * O relógio da publicação (RF-01, 05/10/2026).
 *
 * Chamado de minuto em minuto. Publica no portal o que a produção da véspera
 * deixou com hora marcada e cuja hora chegou, nos projetos com
 * `producao_vespera` em `enforce`. Nos demais não faz nada, então instalar a
 * linha do crontab antes de ligar a capacidade é inócuo.
 *
 * Síncrona: são duas consultas por projeto, e a resposta é o próprio relatório.
 *
 * Depois da resposta, confere se venceu a rodada de 3 em 3 horas dos canais
 * oficiais de vídeo e a da coleta de pautas (17/12/2026). Mora aqui porque este é o relógio que já roda
 * em produção, e fica no `after` para nunca atrasar a publicação.
 */
async function handle(req: NextRequest) {
  const denied = requireCron(req);
  if (denied) return denied;

  after(async () => {
    try {
      const client = getSupabaseAdminClient();
      const projetos = await listProjects(true);
      // O acervo é um só, do projeto principal: a fila de fotos anda com o computador desligado (17/12/2026).
      const principal = projetos.find((p) => p.slug === DEFAULT_PROJECT_SLUG);
      if (principal) {
        const desfecho = await atenderFilaDeFotos(principal);
        if (desfecho.situacao === "atendida" || desfecho.situacao === "falhou") {
          await client.from("platform_events").insert({ event_type: "fotos_online", project_id: principal.id, payload: desfecho });
        }
      }
      for (const projeto of projetos) await rodadaAgendadaDosCanais(projeto, client);
      for (const projeto of projetos) await coletaAgendada(projeto, client);
    } catch (err) {
      console.error("[CRON PUBLICACAO] coleta online:", err instanceof Error ? err.message : err);
    }
  });

  try {
    const projetos = await publicarOQueVenceu();
    const comErro = projetos.some((p) => p.erros.length > 0);
    return NextResponse.json({ ok: !comErro, projetos }, { status: comErro ? 500 : 200 });
  } catch (err) {
    console.error("[CRON PUBLICACAO ERROR]", err);
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  return handle(req);
}

export async function POST(req: NextRequest) {
  return handle(req);
}
