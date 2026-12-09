"use client";

import Script from "next/script";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";
import {
  CHAVE_DO_CONSENTIMENTO,
  EVENTO_DE_CONSENTIMENTO_ACEITO,
  paginaMedida,
  scriptDoTagManager,
  type DecisaoDeConsentimento,
} from "@/lib/medicao";

type JanelaComDataLayer = Window & { dataLayer?: unknown[] };

// Sem armazenamento (navegação privada), a decisão vale enquanto a aba vive.
let decisaoNaMemoria: DecisaoDeConsentimento | null = null;

function lerDecisao(): DecisaoDeConsentimento | null {
  try {
    const v = window.localStorage.getItem(CHAVE_DO_CONSENTIMENTO);
    return v === "aceito" || v === "recusado" ? v : decisaoNaMemoria;
  } catch {
    return decisaoNaMemoria;
  }
}

const ouvintes = new Set<() => void>();
function assinar(f: () => void) {
  ouvintes.add(f);
  return () => {
    ouvintes.delete(f);
  };
}

function registrar(decisao: DecisaoDeConsentimento) {
  decisaoNaMemoria = decisao;
  try {
    window.localStorage.setItem(CHAVE_DO_CONSENTIMENTO, decisao);
  } catch {
    // navegação privada sem armazenamento: vale só nesta página
  }
  const w = window as JanelaComDataLayer;
  w.dataLayer = w.dataLayer || [];
  const estado = decisao === "aceito" ? "granted" : "denied";
  // O gtag precisa do objeto `arguments`, não de um array comum.
  const gtag: (...args: unknown[]) => void = function () {
    // eslint-disable-next-line prefer-rest-params
    w.dataLayer!.push(arguments);
  };
  gtag("consent", "update", {
    analytics_storage: estado,
    ad_storage: estado,
    ad_user_data: estado,
    ad_personalization: estado,
  });
  if (decisao === "aceito") w.dataLayer.push({ event: EVENTO_DE_CONSENTIMENTO_ACEITO });
  for (const f of ouvintes) f();
}

export function MedicaoDoSite() {
  const caminho = usePathname();
  // No servidor a decisão é desconhecida: o banner só aparece no navegador.
  const decisao = useSyncExternalStore<DecisaoDeConsentimento | null | "lendo">(assinar, lerDecisao, () => "lendo");

  if (!paginaMedida(caminho)) return null;

  const decidir = (d: DecisaoDeConsentimento) => registrar(d);

  return (
    <>
      <Script id="tag-manager" strategy="afterInteractive">
        {scriptDoTagManager()}
      </Script>
      {decisao === null ? (
        <div
          role="dialog"
          aria-label="Cookies de medição"
          className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-2xl rounded-xl bg-[#0B1F3A] p-4 text-white shadow-2xl sm:flex sm:items-center sm:gap-4"
        >
          <p className="text-sm leading-relaxed">
            Usamos cookies para medir a audiência e entender o que você lê no eua.journal. Você escolhe se libera.{" "}
            <a href="/privacidade" className="underline underline-offset-2 hover:text-white/80">
              Política de privacidade
            </a>
          </p>
          <div className="mt-3 flex shrink-0 gap-2 sm:mt-0">
            <button
              type="button"
              onClick={() => decidir("recusado")}
              className="rounded-full border border-white/40 px-4 py-2 text-sm font-semibold text-white hover:bg-white/10"
            >
              Recusar
            </button>
            <button
              type="button"
              onClick={() => decidir("aceito")}
              className="rounded-full bg-[#E91C32] px-4 py-2 text-sm font-semibold text-white hover:bg-[#C8102E]"
            >
              Aceitar
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
