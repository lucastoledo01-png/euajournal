import type { SupabaseClient } from "@supabase/supabase-js";
import type { DepsDaFila, ProjetoDaFila } from "@/lib/server/aprovacao/fila";
import { comDireitosDeAgora } from "@/lib/server/visual/direitos";
import { identidadeDaImagem } from "@/lib/imagem-da-capa";
import { aplicarFotoNaPeca, pautaDaPeca, reabrirFotoDoRascunho, tarefaDaFoto } from "./imagem";
import { fichaDaFoto, type CandidataDeFoto, type MaterialDaFoto } from "./dia/fotos";

/**
 * As fotos candidatas de uma peça, na revisão do painel (16/12/2026).
 *
 * O dono vê o que a busca achou (a da agência, com a licença pendente, e as
 * outras), com a origem, a medida e o crédito de cada uma, e troca a foto
 * dali. É a mesma lista que o Claude recebeu na tarefa `escolher_foto`.
 */
export type CandidataNoPainel = Omit<CandidataDeFoto, "asset" | "papel" | "credito"> & { emUso: boolean };

async function daPeca(client: SupabaseClient, projeto: ProjetoDaFila, aprovacaoId: string, deps: DepsDaFila) {
  const a = await deps.store.porId(aprovacaoId);
  if (!a || a.projectId !== projeto.id) return null;
  if (a.ramo !== "post" && a.ramo !== "artigo") return null;
  const storyId = await pautaDaPeca(client, a);
  const tarefa = storyId ? await tarefaDaFoto(client, projeto.id, storyId) : null;
  return { a, material: (tarefa?.material ?? null) as MaterialDaFoto | null };
}

/** Pura: as candidatas como o painel mostra. */
export function candidatasParaOPainel(material: MaterialDaFoto | null, emUso: string): CandidataNoPainel[] {
  return (material?.candidatas ?? []).flatMap((c) => {
    const guardado = material?.assets?.[c.indice];
    if (!guardado?.imageUrl) return [];
    const asset = comDireitosDeAgora(guardado);
    return [
      {
        indice: c.indice,
        imageUrl: c.imageUrl,
        previa: c.previa || c.imageUrl,
        fonte: c.fonte,
        ...(c.legenda ? { legenda: c.legenda } : {}),
        // Do asset, e não da lista gravada: a tarefa aberta antes desta data não tem a ficha.
        ...fichaDaFoto(asset),
        emUso: Boolean(emUso) && identidadeDaImagem(emUso) === identidadeDaImagem(asset.imageUrl),
      },
    ];
  });
}

export async function fotosDaPeca(client: SupabaseClient, projeto: ProjetoDaFila, aprovacaoId: string, deps: DepsDaFila): Promise<CandidataNoPainel[] | null> {
  const p = await daPeca(client, projeto, aprovacaoId, deps);
  if (!p) return null;
  const lida = await deps.pecas.ler(p.a.ramo, p.a.pecaId);
  return candidatasParaOPainel(p.material, lida?.extras?.fotos?.[0] ?? "");
}

/** O dono escolheu a candidata no painel. A escolha dele é a decisão sobre a licença pendente. */
export async function usarFotoCandidata(
  client: SupabaseClient,
  projeto: ProjetoDaFila,
  aprovacaoId: string,
  indice: number,
  quem: string,
  deps: DepsDaFila,
): Promise<{ ok: true; detalhe: string } | { ok: false; motivo: string }> {
  const p = await daPeca(client, projeto, aprovacaoId, deps);
  if (!p) return { ok: false, motivo: "peça não encontrada, ou de um canal sem troca de foto" };
  if (p.a.estado !== "aguardando") return { ok: false, motivo: `a peça está "${p.a.estado}": a foto só se troca enquanto ela aguarda você` };
  const guardado = p.material?.assets?.[indice];
  if (!guardado?.imageUrl) return { ok: false, motivo: "essa candidata não existe mais" };
  const asset = comDireitosDeAgora(guardado);
  if (p.a.ramo === "post" && fichaDaFoto(asset).foraDoCarrossel) return { ok: false, motivo: "essa foto é pequena para o carrossel: o recorte 4:5 precisa de 1080x1350 px sem ampliar. Ela serve para o portal e a newsletter" };
  const reaberta = await reabrirFotoDoRascunho(client, p.a, `a candidata de índice ${indice}`, quem);
  if (reaberta) return { ok: true, detalhe: "Foto anotada. O Claude monta o post com ela no próximo \"faça o dia\"." };
  const r = await aplicarFotoNaPeca(projeto, p.a, asset, "", deps, client);
  return r.ok ? { ok: true, detalhe: "Foto trocada. A peça nova está aguardando a sua aprovação." } : { ok: false, motivo: r.motivo };
}
