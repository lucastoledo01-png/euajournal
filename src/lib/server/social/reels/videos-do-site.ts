import { createHash } from "node:crypto";

/*
 * Os vídeos que o coletor do computador lê no site da Reuters e da Bloomberg
 * (09/12/2026, decisão do dono): a matéria e o vídeo vêm juntos do site, e o
 * YouTube vira reserva. O servidor não abre esses sites (401 e "Are you a
 * robot?"); o Chrome de quem produz o dia abre. O coletor manda o endereço do
 * vídeo (HLS ou MP4), a legenda com tempo e o texto que acompanha o vídeo.
 */

export const SITES_DE_VIDEO = {
  reuters: { credito: "Reuters", hosts: ["reuters.com", "reuters.tv"] },
  bloomberg: { credito: "Bloomberg", hosts: ["bloomberg.com", "bbthat.com", "bloomberg.net"] },
  /*
   * C-SPAN (09/12/2026, decisão do dono): os clips curtos que a própria C-SPAN
   * recorta de coletivas, discursos e audiências. O vídeo só baixa pelo
   * navegador, então o coletor sobe o arquivo (`videos/arquivo`) e manda aqui
   * o endereço no Storage, com a legenda em texto.
   */
  cspan: { credito: "C-SPAN", hosts: ["c-span.org"] },
  /*
   * AP e CNBC (09/12/2026, decisão do dono): a AP é a segunda agência
   * generalista, para o dia não depender só da Reuters; a CNBC traz tecnologia,
   * CEOs e mercado. As duas servem o vídeo em endereço público (o JW Player da
   * AP e o MP4 da CNBC), que o worker baixa direto.
   */
  ap: { credito: "AP", hosts: ["apnews.com"] },
  cnbc: { credito: "CNBC", hosts: ["cnbc.com"] },
  /*
   * CNN (16/12/2026, pedido do dono): a página declara o MP4 em 1080p e a
   * legenda com tempo, e responde também à VPS, sem o Chrome do coletor.
   */
  cnn: { credito: "CNN", hosts: ["cnn.com", "warnermediacdn.com"] },
} as const;

export type SiteDeVideo = keyof typeof SITES_DE_VIDEO;

/** Nota acima de qualquer vídeo do YouTube (que chega a 95): o vídeo do site vai na frente das sugestões. */
export const NOTA_DO_VIDEO_DO_SITE = 100;

export type VideoDoSite = {
  site: SiteDeVideo;
  url: string;
  titulo: string;
  descricao: string;
  publicadoEm: string;
  videoUrl: string;
  legendaVtt: string | null;
  /** A legenda em WebVTT, em texto, quando ela não tem endereço próprio (C-SPAN). */
  legendaTexto: string | null;
  transcricao: string;
  segundos: number | null;
};

const texto = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

function doHost(url: string, hosts: readonly string[]): boolean {
  try {
    const h = new URL(url).hostname;
    return url.startsWith("https://") && hosts.some((x) => h === x || h.endsWith(`.${x}`));
  } catch {
    return false;
  }
}

/** Pura: valida o que o coletor mandou; o que não serve volta com o motivo. */
export function lerVideosDoSite(itens: unknown): { videos: VideoDoSite[]; recusados: Array<{ url: string; motivo: string }> } {
  const videos: VideoDoSite[] = [];
  const recusados: Array<{ url: string; motivo: string }> = [];
  for (const bruto of Array.isArray(itens) ? itens.slice(0, 40) : []) {
    const i = (bruto ?? {}) as Record<string, unknown>;
    const url = texto(i.url, 500);
    const site = texto(i.site, 20) as SiteDeVideo;
    const regra = SITES_DE_VIDEO[site];
    if (!regra) {
      recusados.push({ url, motivo: `site fora da lista (${Object.keys(SITES_DE_VIDEO).join(", ")})` });
      continue;
    }
    const videoUrl = texto(i.video_url, 1000);
    if (!doHost(url, regra.hosts)) recusados.push({ url, motivo: "a página não é do site" });
    else if (!doHost(videoUrl, regra.hosts) && !/\.(m3u8|mp4)(\?|$)/.test(videoUrl)) recusados.push({ url, motivo: "sem endereço de vídeo" });
    else if (!texto(i.titulo, 300)) recusados.push({ url, motivo: "sem título" });
    else {
      const publicado = Date.parse(texto(i.publicado_em, 40));
      const vtt = texto(i.legenda_vtt, 1000);
      const seg = Number(i.segundos);
      videos.push({
        site,
        url,
        titulo: texto(i.titulo, 300),
        descricao: texto(i.descricao, 2000),
        publicadoEm: Number.isFinite(publicado) ? new Date(publicado).toISOString() : new Date().toISOString(),
        videoUrl,
        legendaVtt: vtt && /^https:\/\//.test(vtt) ? vtt : null,
        legendaTexto: typeof i.legenda_texto === "string" && /^\s*WEBVTT/.test(i.legenda_texto) ? i.legenda_texto.trim().slice(0, 80_000) : null,
        transcricao: typeof i.transcricao === "string" ? i.transcricao.trim().slice(0, 12000) : "",
        segundos: Number.isFinite(seg) && seg > 0 ? seg : null,
      });
    }
  }
  return { videos, recusados };
}

/** Pura: a linha de `reels_candidatos`, no formato do canal, que liga crédito e legenda no worker. */
export function linhaDoVideoDoSite(projectId: string, v: VideoDoSite) {
  const credito = SITES_DE_VIDEO[v.site].credito;
  const legenda = [v.descricao, v.transcricao ? `TRANSCRIÇÃO DO SITE:\n${v.transcricao}` : ""].filter(Boolean).join("\n\n");
  return {
    project_id: projectId,
    fonte: "link" as const,
    origem_id: `${v.site}:${createHash("sha1").update(v.url.replace(/[?#].*$/, "")).digest("hex").slice(0, 16)}`,
    permalink: v.url.replace(/[?#].*$/, ""),
    url_video: v.videoUrl,
    autor: credito,
    titulo: v.titulo,
    legenda: legenda || null,
    publicado_em: v.publicadoEm,
    metricas: {
      origem: "site",
      site: v.site,
      canal: { nome: credito, idioma: "en", credito, id: null, prioritario: true },
      ...(v.legendaVtt ? { legenda_vtt: v.legendaVtt } : {}),
      ...(v.legendaTexto ? { legenda_vtt_texto: v.legendaTexto } : {}),
      ...(v.segundos ? { segundos: v.segundos } : {}),
    },
    nota: NOTA_DO_VIDEO_DO_SITE,
    estado: "nova",
  };
}

export function ehVideoDoSite(metricas: Record<string, unknown> | null | undefined): boolean {
  return (metricas ?? {}).origem === "site";
}
