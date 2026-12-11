/**
 * O vídeo do YouTube que a VPS não baixa, baixado pelo coletor do computador
 * (11/12/2026, decisão do dono).
 *
 * O YouTube recusa o IP da VPS ("Sign in to confirm you're not a bot") mesmo
 * com os cookies de uma conta (`cookies-do-youtube.ts`). No computador de quem
 * produz o dia o mesmo vídeo baixa. Então o coletor pergunta quais candidatos
 * do YouTube falharam por isso, baixa cada um, sobe o MP4 por
 * `/api/admin/acervo-worker/videos/arquivo` e devolve o endereço aqui.
 *
 * O candidato é o MESMO: a linha guarda o `origem_id` e a pauta, para a
 * régua de repetição continuar reconhecendo o vídeo. Muda só `url_video`, que
 * passa a ser o MP4 do Storage, e `metricas.baixado_pelo_coletor`, que diz ao
 * worker para não chamar o yt-dlp de novo (nem para a legenda).
 */

/** O motivo que o yt-dlp devolve quando o YouTube recusa o IP. */
export function bloqueadoPeloYoutube(motivo: string | null | undefined): boolean {
  return /not a bot|sign in to confirm|confirm you.?re not a bot/i.test(motivo ?? "");
}

/** Janela dos candidatos que o coletor ainda conserta: vídeo velho não vira Reel. */
export const JANELA_DO_COLETOR_HORAS = 36;

/** O que o worker usa: o vídeo veio pronto do coletor, sem yt-dlp. */
export function baixadoPeloColetor(metricas: Record<string, unknown> | null | undefined): boolean {
  return metricas?.baixado_pelo_coletor === true;
}

/** Só o MP4 que a nossa rota guardou no bucket dos Reels é aceito como vídeo do coletor. */
export function enderecoDoColetorValido(url: string): boolean {
  return /^https:\/\/[^/?#]+\/storage\/v1\/object\/public\/reels\/sites\/[a-z0-9-]{3,60}\.mp4$/i.test(url);
}

/** As métricas novas: as de antes, mais a marca e a legenda, se veio. */
export function metricasDoColetor(antes: Record<string, unknown>, legendaVtt: string | null): Record<string, unknown> {
  const novas: Record<string, unknown> = { ...antes, baixado_pelo_coletor: true };
  if (legendaVtt && legendaVtt.includes("-->")) novas.legenda_vtt_texto = legendaVtt;
  return novas;
}
