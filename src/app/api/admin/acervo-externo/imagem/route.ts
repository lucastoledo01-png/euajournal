import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import sharp from "sharp";
import { requireAdmin } from "@/lib/server/api-auth";
import { arquivoDaFoto } from "@/lib/server/acervo-externo/catalogo";

/**
 * Uma foto do acervo externo, servida da pasta ACERVO_PATH da VPS. Só para a
 * sessão do painel, e só arquivo de imagem DENTRO da pasta (`arquivoDaFoto`).
 * `?w=` entrega a miniatura, para a lista não baixar originais de 2400 px.
 */
export const dynamic = "force-dynamic";

const TIPOS: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

export async function GET(req: NextRequest) {
  const negado = await requireAdmin(req);
  if (negado) return negado;

  const arquivo = arquivoDaFoto(req.nextUrl.searchParams.get("caminho") ?? "");
  if (!arquivo) return NextResponse.json({ error: "foto fora do acervo" }, { status: 404 });
  try {
    const bruto = await readFile(arquivo);
    const largura = Number(req.nextUrl.searchParams.get("w") ?? 0);
    if (largura >= 64 && largura <= 1200) {
      const mini = await sharp(bruto).rotate().resize({ width: Math.round(largura), withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
      return new Response(new Uint8Array(mini), { headers: { "content-type": "image/jpeg", "cache-control": "private, max-age=3600" } });
    }
    const tipo = TIPOS[path.extname(arquivo).toLowerCase()] ?? "application/octet-stream";
    return new Response(new Uint8Array(bruto), { headers: { "content-type": tipo, "cache-control": "private, max-age=3600" } });
  } catch {
    return NextResponse.json({ error: "foto não encontrada" }, { status: 404 });
  }
}
