import type { SupabaseClient } from "@supabase/supabase-js";
import type { Antiexemplo } from "../editorial/fundacao";

/**
 * Os antiexemplos que o dono marcou ao reprovar no painel (11/12/2026).
 * Valem para o perfil inteiro, não só para o canal da peça. Falha de leitura
 * devolve lista vazia: os antiexemplos fixos continuam valendo.
 */
export const LIMITE_DE_ANTIEXEMPLOS = 12;

type Linha = { ramo: string; etapa: string; motivo: string; texto_reprovado: string | null; created_at: string };

/** Pura: a linha da reprovação vira antiexemplo. */
export function antiexemploDaLinha(l: Linha): Antiexemplo {
  const texto = (l.texto_reprovado ?? "").replace(/\s+/g, " ").trim();
  return {
    peca: `${l.ramo}, ${l.created_at.slice(0, 10)}: ${texto.slice(0, 160)}${texto.length > 160 ? "..." : ""}`,
    erro: `${l.etapa}: ${l.motivo.trim()}`,
    regra: "o dono marcou como antiexemplo",
  };
}

export async function lerAntiexemplos(client: SupabaseClient, projectId: string): Promise<Antiexemplo[]> {
  try {
    const { data, error } = await client
      .from("reprovacoes")
      .select("ramo, etapa, motivo, texto_reprovado, created_at")
      .eq("project_id", projectId)
      .eq("detalhes->>antiexemplo", "true")
      .order("created_at", { ascending: false })
      .limit(LIMITE_DE_ANTIEXEMPLOS);
    if (error) return [];
    return ((data ?? []) as Linha[]).map(antiexemploDaLinha);
  } catch {
    return [];
  }
}
