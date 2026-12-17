import type { SupabaseClient } from "@supabase/supabase-js";
import { getProjectBySlug, type Project } from "@/lib/server/projects";
import { comInstrucoesDoProjeto } from "@/lib/server/instrucoes";
import { criarCandidatosStore } from "@/lib/server/editorial/candidatos-store";
import { vozesDosRamosComMemoria } from "@/lib/server/ramos/vozes";
import { resolverKeywordCanonica } from "@/lib/server/social/keyword-canonica";
import { hashtagsLigadasNoProjeto } from "@/lib/server/social/legenda-final";
import type { MarcaSocial } from "@/lib/server/social/copy";
import { tarefasSupabase } from "../tarefas-store";
import { planosSupabase, postsDoPlano } from "../dia/plano-store";
import { materialDaPauta } from "../dia/material";
import { lerImagemDaPauta } from "@/lib/server/visual/acervo/imagem-da-pauta";
import type { DepsDoAgendamento } from "./agendar";
import type { DepsDoPost } from "./fluxo";
import { linhaDaFonte, materialDaLinha, slugDaFonteDasPautas } from "./material";

/**
 * As dependências de verdade do post do Claude, montadas para as rotas.
 *
 * A marca é a do ciclo social: o briefing do projeto mais a voz do post COM a
 * memória da fila (erros recentes, regras aprovadas e exemplos do canal), e a
 * keyword do funil permanente. É o que faz o aprendizado do painel chegar ao
 * Claude do mesmo jeito que chega à esteira.
 */

export async function marcaDoPostDoClaude(projeto: Project): Promise<MarcaSocial> {
  const [vozes, canonica] = await Promise.all([vozesDosRamosComMemoria(projeto), resolverKeywordCanonica(projeto.id)]);
  return {
    nome: projeto.brand.displayName || projeto.name,
    nicho: projeto.niche,
    extra: [projeto.editorialPromptExtra ?? "", vozes.post].filter(Boolean).join("\n\n"),
    keyword: canonica.ok ? canonica.keyword : "",
    hashtags: hashtagsLigadasNoProjeto(projeto.settings),
  };
}

export async function projetoDaFonte(projeto: Project): Promise<Project | null> {
  const slug = slugDaFonteDasPautas(projeto);
  return slug === projeto.slug ? projeto : getProjectBySlug(slug);
}

export function depsDoPost(client: SupabaseClient): DepsDoPost & DepsDoAgendamento {
  const candidatos = criarCandidatosStore(client);
  return {
    client,
    tarefas: tarefasSupabase(client),
    marca: marcaDoPostDoClaude,
    comInstrucoes: (projeto, fn) => comInstrucoesDoProjeto(projeto, fn),
    // O avaliador da manchete (08/12/2026): a régua do perfil e o feed dos últimos 7 dias.
    contextoDaManchete: async (projectId, data) => {
      const [{ calibracaoDoPerfil }, { manchetesDoPerfil }] = await Promise.all([import("./calibracao"), import("../dia/deps")]);
      const desde = new Date(Date.parse(`${data}T12:00:00Z`) - 7 * 86_400_000).toISOString().slice(0, 10);
      const [calibracao, recentes] = await Promise.all([
        calibracaoDoPerfil(client, projectId),
        manchetesDoPerfil(client, projectId, desde).catch(() => []),
      ]);
      return { calibracao, recentes: recentes.map((r) => r.split(" | ").slice(1).join(" | ")) };
    },
    candidata: async (projectIdDaFonte, storyId) =>
      (await candidatos.buscarPorStoryIds(projectIdDaFonte, [storyId])).get(storyId) ?? null,
    fotoDaPauta: (projectId, storyId) => lerImagemDaPauta(client, projectId, storyId),
    material: async (projeto, storyId, data, opcoes) => {
      /*
       * A pauta do plano do dia (29/10/2026): a triagem, o pacote e a foto do
       * próprio Claude. Só sem plano aprovado com a pauta é que vale o caminho
       * antigo, que reaproveita os posts que a esteira produziu.
       */
      const plano = await planosSupabase(client).doDia(projeto.id, data);
      // O extra (link ou complemento) sai antes de o plano ser aprovado (10/11/2026):
      // sem isto as quatro pautas por link da Bruna caíam no caminho antigo e travavam.
      const posts = postsDoPlano(plano.itens);
      const doPlano = plano.estado === "aprovado" ? posts.includes(storyId) : (plano.itens.extras ?? []).includes(storyId);
      if (doPlano) {
        const candidata = (await candidatos.buscarPorStoryIds(projeto.id, [storyId])).get(storyId);
        if (!candidata) return { ok: false, motivo: `a pauta ${storyId} não está na triagem do projeto` };
        const foto = await lerImagemDaPauta(client, projeto.id, storyId);
        return materialDaPauta(candidata, foto, data, posts.indexOf(storyId) + 1, opcoes);
      }
      const fonte = await projetoDaFonte(projeto);
      if (!fonte) return { ok: false, motivo: `o projeto de pautas "${slugDaFonteDasPautas(projeto)}" não existe` };
      const linha = await linhaDaFonte(client, fonte.id, storyId);
      if (!linha) return { ok: false, motivo: `a pauta ${storyId} não está entre os posts de ${fonte.slug}` };
      return materialDaLinha(linha, fonte.id, data);
    },
  };
}
