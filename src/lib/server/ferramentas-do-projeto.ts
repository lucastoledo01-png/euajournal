import type { Project } from "./projects";

/**
 * Os atalhos para as ferramentas de fora do painel (Listmonk, OpenReply), que
 * o card do projeto mostra na home.
 *
 * Moram em `settings.ferramentas` do projeto, e não no código: cada projeto
 * tem as suas instâncias, e o projeto de teste não tem nenhuma. Só endereço
 * https entra, até quatro, e nada além de rótulo e endereço: o card é porta de
 * entrada, a senha continua na própria ferramenta.
 */
export type FerramentaDoProjeto = { rotulo: string; url: string };

export const MAXIMO_DE_FERRAMENTAS = 4;

export function ferramentasDoProjeto(projeto: Pick<Project, "settings">): FerramentaDoProjeto[] {
  const bruto = (projeto.settings ?? {})["ferramentas"];
  if (!Array.isArray(bruto)) return [];
  const saida: FerramentaDoProjeto[] = [];
  for (const item of bruto) {
    if (!item || typeof item !== "object") continue;
    const { rotulo, url } = item as Record<string, unknown>;
    if (typeof rotulo !== "string" || !rotulo.trim() || typeof url !== "string") continue;
    let endereco: URL;
    try {
      endereco = new URL(url);
    } catch {
      continue;
    }
    if (endereco.protocol !== "https:") continue;
    saida.push({ rotulo: rotulo.trim().slice(0, 40), url: endereco.toString() });
    if (saida.length >= MAXIMO_DE_FERRAMENTAS) break;
  }
  return saida;
}
