/*
 * Medição do portal (08/12/2026), decidida pelo dono: Tag Manager no código,
 * e GA4 e Clarity configurados DENTRO dele, na conta euajournal@gmail.com.
 * Os IDs não são segredo: eles saem impressos em toda página.
 *
 * O consentimento segue o modo de consentimento do Google: tudo nasce negado,
 * e só o "Aceitar" do banner libera. O GA4 respeita isso sozinho (sem cookie
 * enquanto negado). O Clarity, no contêiner, exige `analytics_storage` e
 * dispara também no evento `consentimento_aceito`, para valer já na página em
 * que o leitor aceitou.
 */
export const GTM_ID = "GTM-NSVXFRN2";

export const CHAVE_DO_CONSENTIMENTO = "eua_consentimento";

export type DecisaoDeConsentimento = "aceito" | "recusado";

export const EVENTO_DE_CONSENTIMENTO_ACEITO = "consentimento_aceito";

/** O painel não é medido: quem o abre é a redação, não o leitor. */
export function paginaMedida(caminho: string | null | undefined): boolean {
  if (!caminho) return true;
  return !(caminho === "/admin" || caminho.startsWith("/admin/"));
}

/**
 * O script que roda antes do Tag Manager: consentimento padrão negado,
 * a decisão já gravada pelo leitor reaplicada, e só então o contêiner.
 * A ordem é o ponto: o padrão precisa existir antes de qualquer tag.
 */
export function scriptDoTagManager(gtmId: string = GTM_ID): string {
  const id = JSON.stringify(gtmId);
  const chave = JSON.stringify(CHAVE_DO_CONSENTIMENTO);
  return [
    "window.dataLayer=window.dataLayer||[];",
    "function gtag(){dataLayer.push(arguments);}",
    "gtag('consent','default',{analytics_storage:'denied',ad_storage:'denied',ad_user_data:'denied',ad_personalization:'denied',functionality_storage:'granted',security_storage:'granted',wait_for_update:500});",
    `try{if(localStorage.getItem(${chave})==='aceito'){gtag('consent','update',{analytics_storage:'granted',ad_storage:'granted',ad_user_data:'granted',ad_personalization:'granted'});}}catch(e){}`,
    "(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})",
    `(window,document,'script','dataLayer',${id});`,
  ].join("");
}
