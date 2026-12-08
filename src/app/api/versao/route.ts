import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

const INICIADO_EM = new Date().toISOString();

/**
 * Prova de deploy (08/12/2026). `montadoEm` é a hora do build, gravada no
 * bundle pelo `next.config.ts`; `iniciadoEm` é a hora em que este processo
 * subiu. Build novo no ar é `montadoEm` depois do push. Não expõe nada além
 * das duas horas.
 */
export function GET() {
  return NextResponse.json(
    { montadoEm: process.env.MONTADO_EM ?? null, iniciadoEm: INICIADO_EM },
    { headers: { "cache-control": "no-store" } },
  );
}
