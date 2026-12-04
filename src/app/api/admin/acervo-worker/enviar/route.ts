import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireColetorOrAdmin } from "@/lib/server/api-auth";

export const dynamic = "force-dynamic";

/**
 * Recebe uma foto coletada no Mac (`nutrir.py`, no repositório do worker) e
 * repassa ao Acervo Worker, que valida, deduplica e grava no catálogo
 * (03/12/2026). O worker não tem porta pública; o token dele não sai daqui.
 * Corpo: os bytes do JPG. Cabeçalho X-Registro: o registro do catálogo, em
 * JSON base64.
 */
export async function POST(req: NextRequest) {
  const negado = await requireColetorOrAdmin(req);
  if (negado) return negado;
  const base = process.env.ACERVO_WORKER_URL?.replace(/\/$/, "");
  const token = process.env.ACERVO_API_TOKEN;
  if (!base || !token) {
    return NextResponse.json({ ok: false, motivo: "ACERVO_WORKER_URL ou ACERVO_API_TOKEN ausente no serviço web" }, { status: 503 });
  }
  const registro = req.headers.get("x-registro") ?? "";
  if (!registro || registro.length > 64_000) {
    return NextResponse.json({ ok: false, motivo: "X-Registro ausente ou grande demais" }, { status: 400 });
  }
  const corpo = await req.arrayBuffer();
  if (corpo.byteLength < 1 || corpo.byteLength > 40 * 1024 * 1024) {
    return NextResponse.json({ ok: false, motivo: "imagem vazia ou acima de 40 MB" }, { status: 413 });
  }
  try {
    const r = await fetch(`${base}/upload`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "X-Registro": registro, "Content-Type": "image/jpeg" },
      body: corpo,
      signal: AbortSignal.timeout(60_000),
      cache: "no-store",
    });
    const texto = await r.text();
    let worker: unknown = texto;
    try {
      worker = JSON.parse(texto);
    } catch {}
    return NextResponse.json({ ok: r.ok, status: r.status, worker }, { status: r.ok ? 200 : r.status });
  } catch (e) {
    return NextResponse.json({ ok: false, motivo: "worker inalcançável", erro: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
