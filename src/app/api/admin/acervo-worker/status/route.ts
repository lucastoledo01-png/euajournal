import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireAdminOrCron } from "@/lib/server/api-auth";

export const dynamic = "force-dynamic";

/**
 * O estado do Acervo Worker, lido de fora (03/12/2026).
 *
 * O worker só escuta na rede interna do EasyPanel, e o usuário `deploy` da VPS
 * não alcança log de contêiner. Cada diagnóstico dependia de alguém copiar o
 * log do EasyPanel para o chat. Esta rota repassa o GET /status do worker (log
 * recente, pautas, catálogo e o último teste de rede) e, com `?rede=1`, pede o
 * teste de rede na hora. O token do worker nunca sai daqui.
 */
async function repassar(caminho: string, metodo: "GET" | "POST", prazo: number) {
  const base = process.env.ACERVO_WORKER_URL?.replace(/\/$/, "");
  const token = process.env.ACERVO_API_TOKEN;
  if (!base || !token) {
    return NextResponse.json(
      { ok: false, motivo: "ACERVO_WORKER_URL ou ACERVO_API_TOKEN ausente no serviço web" },
      { status: 503 },
    );
  }
  const inicio = Date.now();
  try {
    const resposta = await fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(prazo),
      cache: "no-store",
    });
    const texto = await resposta.text();
    let corpo: unknown = texto;
    try {
      corpo = JSON.parse(texto);
    } catch {
      /* corpo que não é JSON vai como texto */
    }
    return NextResponse.json(
      {
        ok: resposta.ok,
        status: resposta.status,
        ms: Date.now() - inicio,
        licencaAprovada: process.env.ACERVO_WORKER_LICENSE_APPROVED === "true",
        worker: corpo,
      },
      { status: resposta.ok ? 200 : 502 },
    );
  } catch (erro) {
    return NextResponse.json(
      { ok: false, ms: Date.now() - inicio, motivo: `worker inalcançável: ${(erro as Error).name}: ${(erro as Error).message}` },
      { status: 502 },
    );
  }
}

export async function GET(req: NextRequest) {
  const negado = await requireAdminOrCron(req);
  if (negado) return negado;
  if (req.nextUrl.searchParams.get("rede") === "1") return repassar("/rede", "POST", 90_000);
  return repassar("/status", "GET", 10_000);
}
