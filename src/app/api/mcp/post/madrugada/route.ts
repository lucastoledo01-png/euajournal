import type { NextRequest } from "next/server";
import { corpoDoPedido, rotaDoMcp } from "@/lib/server/mcp/rota";
import { publicarDeMadrugada } from "@/lib/server/mcp/servico";

/** `publicar_de_madrugada`, para o servidor local do MCP. */
export async function POST(req: NextRequest) {
  const corpo = await corpoDoPedido(req);
  return rotaDoMcp(req, "publicar_de_madrugada", (acesso) => publicarDeMadrugada(acesso, corpo));
}
