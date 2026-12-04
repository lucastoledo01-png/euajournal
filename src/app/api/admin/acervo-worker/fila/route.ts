import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireColetorOrAdmin } from "@/lib/server/api-auth";
import { chamarWorker, statusDaRecusa } from "@/lib/server/acervo-externo/worker";

export const dynamic = "force-dynamic";

/**
 * A fila do coletor, de fora (03/12/2026). Nível 1 dos quatro da foto.
 *
 * O coletor que roda no computador de quem produz o dia não alcança o worker,
 * que só escuta na rede interna. Ele lê a fila aqui (GET, que também conta
 * como sinal de vida) com o CRON_SECRET e o cabeçalho `X-Coletor` com o nome
 * do computador. POST enfileira à mão: `{"termos": [{"termo", "story_id"}]}`.
 */
async function repassar(req: NextRequest, metodo: "GET" | "POST") {
  const negado = await requireColetorOrAdmin(req);
  if (negado) return negado;
  let corpo: unknown;
  if (metodo === "POST") {
    try {
      corpo = await req.json();
    } catch {
      return NextResponse.json({ ok: false, motivo: "corpo inválido" }, { status: 400 });
    }
  }
  const r = await chamarWorker("/fila", { metodo, corpo, coletor: req.headers.get("x-coletor") ?? undefined });
  return r.ok ? NextResponse.json(r.corpo) : NextResponse.json({ ok: false, motivo: r.motivo }, { status: statusDaRecusa(r) });
}

export const GET = (req: NextRequest) => repassar(req, "GET");
export const POST = (req: NextRequest) => repassar(req, "POST");
