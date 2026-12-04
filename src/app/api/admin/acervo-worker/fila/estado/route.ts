import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireColetorOrAdmin } from "@/lib/server/api-auth";
import { chamarWorker, statusDaRecusa } from "@/lib/server/acervo-externo/worker";

export const dynamic = "force-dynamic";

/**
 * O coletor relata o que aconteceu com cada pauta (03/12/2026):
 * `{"termo", "estado", "fotos", "motivo"}`, com estado `coletando`, `ok`,
 * `sem_resultado`, `captcha`, `bloqueado` ou `erro`. É o que o Claude lê na
 * tarefa da foto para decidir se desce de nível.
 */
export async function POST(req: NextRequest) {
  const negado = await requireColetorOrAdmin(req);
  if (negado) return negado;
  let corpo: unknown;
  try {
    corpo = await req.json();
  } catch {
    return NextResponse.json({ ok: false, motivo: "corpo inválido" }, { status: 400 });
  }
  const r = await chamarWorker("/fila/estado", { metodo: "POST", corpo, coletor: req.headers.get("x-coletor") ?? undefined });
  return r.ok ? NextResponse.json(r.corpo) : NextResponse.json({ ok: false, motivo: r.motivo }, { status: statusDaRecusa(r) });
}
