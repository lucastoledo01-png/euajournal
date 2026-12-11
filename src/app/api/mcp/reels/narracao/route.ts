import type { NextRequest } from "next/server";
import { corpoDoPedido, rotaDoMcp } from "@/lib/server/mcp/rota";
import { narracaoDosReels } from "@/lib/server/mcp/servico";

/** `narracao_dos_reels`, para o servidor local do MCP. */
export async function POST(req: NextRequest) {
  const corpo = await corpoDoPedido(req);
  return rotaDoMcp(req, "narracao_dos_reels", (acesso) => narracaoDosReels(acesso, corpo));
}
