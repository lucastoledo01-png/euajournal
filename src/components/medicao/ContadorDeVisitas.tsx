"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { paginaMedida } from "@/lib/medicao";

/** Quem já abriu o painel neste navegador é da redação, e a visita dela ao portal não conta. */
const CHAVE_DA_REDACAO = "eua_redacao";

/**
 * Conta a página vista sem cookie e sem identificar ninguém (16/12/2026). Fica
 * fora do consentimento porque não guarda nada do leitor no aparelho dele.
 */
export function ContadorDeVisitas() {
  const caminho = usePathname();
  const ultimo = useRef<string | null>(null);

  useEffect(() => {
    if (!caminho || ultimo.current === caminho) return;
    const interno = ultimo.current !== null;
    ultimo.current = caminho;
    try {
      if (!paginaMedida(caminho)) {
        window.localStorage.setItem(CHAVE_DA_REDACAO, "1");
        return;
      }
      if (window.localStorage.getItem(CHAVE_DA_REDACAO)) return;
    } catch {
      // Sem armazenamento, conta normalmente.
      if (!paginaMedida(caminho)) return;
    }
    void fetch("/api/events/pageview", {
      method: "POST",
      keepalive: true,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: caminho,
        interno,
        referrer: document.referrer,
        utm: new URLSearchParams(window.location.search).get("utm_source") ?? "",
      }),
    }).catch(() => undefined);
  }, [caminho]);

  return null;
}
