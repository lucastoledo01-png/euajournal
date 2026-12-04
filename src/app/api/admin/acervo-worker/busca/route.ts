import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { requireAdminOrCron } from "@/lib/server/api-auth";
import { bancoDoWorker } from "@/lib/server/acervo-externo/worker";

export const dynamic = "force-dynamic";

/**
 * A busca no banco do Acervo Worker, lida de fora (04/12/2026).
 *
 * O worker só escuta na rede interna, e a escolha de foto de um carrossel feita
 * fora do MCP (por quem opera a plataforma, ou num ensaio) não tinha como ver o
 * que o banco tem: o caso da audiência de Jensen Huang, com as fotos do
 * depoimento no catálogo e os slides montados com retrato antigo do Commons.
 * Devolve os registros (legenda, crédito, medida, data) e o endereço público de
 * cada foto. Só leitura; o token do worker não sai daqui.
 */
export async function GET(req: NextRequest) {
  const auth = await requireAdminOrCron(req);
  if (auth) return auth;
  const termo = (req.nextUrl.searchParams.get("termo") ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (!termo) return NextResponse.json({ ok: false, motivo: "informe ?termo=" }, { status: 400 });
  const r = await bancoDoWorker(termo);
  if (!r.ok) return NextResponse.json({ ok: false, motivo: r.motivo }, { status: 502 });
  const site = (process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
  return NextResponse.json({
    ok: true,
    termo,
    reserva: r.reserva,
    imagens: r.imagens.map((i) => ({ ...i, url: site ? `${site}/api/acervo-worker/imagem/${i.hash_url}` : null })),
  });
}
