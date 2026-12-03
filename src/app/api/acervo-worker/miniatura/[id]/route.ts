import type { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

export async function GET(_req: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!/^[a-f0-9]{16}$/.test(id)) return new Response(null, { status: 404 });
  const base = process.env.ACERVO_WORKER_URL?.replace(/\/$/, "");
  const token = process.env.ACERVO_API_TOKEN;
  if (!base || !token) return new Response(null, { status: 404 });
  try {
    const resposta = await fetch(`${base}/thumbs/${id}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10000), cache: "no-store",
    });
    if (!resposta.ok) return new Response(null, { status: 404 });
    return new Response(resposta.body, {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=86400" },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
