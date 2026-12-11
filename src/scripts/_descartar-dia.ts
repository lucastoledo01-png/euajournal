// Cancela, pela regra da fila, toda peça aberta (não liberada) a partir de uma data.
// Uso: npx tsx src/scripts/_descartar-dia.ts --desde 2026-12-10 [--aplicar]
import { getSupabaseAdminClient } from "@/lib/server/supabase-admin";
import { depsDaFila } from "@/lib/server/aprovacao/integracao";
import { cancelar } from "@/lib/server/aprovacao/fila";
import { comoProjetoDaFila, projetoPeloSlug } from "@/lib/server/aprovacao/rotas";

async function main() {
  const i = process.argv.indexOf("--desde");
  const desde = i > 0 ? process.argv[i + 1] : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde)) throw new Error("--desde AAAA-MM-DD");
  const aplicar = process.argv.includes("--aplicar");
  const projeto = await projetoPeloSlug("desbuguei");
  if (!projeto) throw new Error("projeto não encontrado");
  const client = getSupabaseAdminClient();
  const { data, error } = await client
    .from("aprovacoes")
    .select("id, ramo, estado, publicar_em, liberado_em")
    .eq("project_id", projeto.id)
    .in("estado", ["aguardando", "aprovada", "refazendo", "reprovada"])
    .is("liberado_em", null)
    .gte("publicar_em", `${desde}T00:00:00-03:00`);
  if (error) throw new Error(error.message);
  console.log(`${data.length} peças abertas desde ${desde}`);
  const deps = depsDaFila(client, projeto);
  for (const a of data) {
    if (!aplicar) { console.log("ensaio", a.ramo, a.estado, a.publicar_em); continue; }
    const r = await cancelar(comoProjetoDaFila(projeto), a.id, "Descartado pelo dono: o dia foi refeito do zero", "claude", deps);
    console.log(r.ok ? "cancelada" : `NÃO: ${r.motivo}`, a.ramo, a.publicar_em);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
