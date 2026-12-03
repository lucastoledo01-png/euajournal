import type { NextRequest } from "next/server";
import { corpoDoPedido, rotaDoMcp } from "@/lib/server/mcp/rota";
import { fotosDoAcervo } from "@/lib/server/mcp/imagem";

/** `fotos_do_acervo`, para o servidor local do MCP. */
export async function POST(req: NextRequest) {
  const corpo = await corpoDoPedido(req);
  return rotaDoMcp(req, "fotos_do_acervo", (acesso) => fotosDoAcervo(acesso, corpo));
}

// O Apify sob demanda leva de 30 s a 4 min.
export const maxDuration = 300;
