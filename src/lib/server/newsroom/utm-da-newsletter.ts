/*
 * Marcação de origem dos links da newsletter que levam ao portal (08/12/2026).
 *
 * Sem ela, quem chega ao portal por um link vindo da newsletter aparece no GA4
 * como acesso direto, e o tráfego que o e-mail gera fica invisível. O único
 * link do e-mail que leva ao portal hoje é o de compartilhar no WhatsApp: quem
 * abre é o amigo do assinante, então a origem é o WhatsApp e a campanha diz
 * que veio da newsletter.
 */
export function linkCompartilhadoDaNewsletter(url: string, dataDaEdicao: string): string {
  const u = new URL(url);
  u.searchParams.set("utm_source", "whatsapp");
  u.searchParams.set("utm_medium", "compartilhamento");
  u.searchParams.set("utm_campaign", "newsletter");
  u.searchParams.set("utm_content", dataDaEdicao);
  return u.toString();
}
