import { CANVAS_DO_FEED } from "@/lib/carousel-templates/bolha";

/**
 * A foto em tela cheia do carrossel não é ampliada (17/12/2026, decisão do dono).
 *
 * A capa e os slides internos usam a foto no slide inteiro, 1080x1350. O
 * recorte que aparece na peça precisa ter pelo menos isso em pixels do arquivo:
 * uma foto 3:2 deitada precisa de 2025x1350. O mínimo do acervo é menor
 * (`LARGURA_MINIMA_DA_FOTO`), porque a mesma foto pode servir ao portal e à
 * newsletter.
 *
 * Quem pergunta: a entrega da foto, a troca pelo painel, o agendamento e, por
 * último, o render, que mede os bytes que baixou.
 */
export type MedidaDaFoto = { largura: number; altura: number };

/** Começo do motivo: quem recebe a falha do render reconhece a causa por ele. */
export const FOTO_PEQUENA = "FOTO_PEQUENA_PARA_O_CARROSSEL";

/** Pura: o pedaço do arquivo que a tela cheia mostra, em pixels do arquivo. */
export function recorteNaTelaCheia(m: MedidaDaFoto, tela: { width: number; height: number } = CANVAS_DO_FEED): MedidaDaFoto {
  const escala = Math.max(tela.width / m.largura, tela.height / m.altura);
  return { largura: Math.floor(tela.width / escala + 1e-6), altura: Math.floor(tela.height / escala + 1e-6) };
}

export function cabeNaTelaCheia(m: MedidaDaFoto, tela: { width: number; height: number } = CANVAS_DO_FEED): boolean {
  return m.largura >= tela.width && m.altura >= tela.height;
}

/** Pura: por que a foto não serve em tela cheia, ou null quando serve. Sem medida não se afirma que serve. */
export function motivoDoTamanho(m: MedidaDaFoto | null, tela: { width: number; height: number } = CANVAS_DO_FEED): string | null {
  if (!m || !(m.largura > 0) || !(m.altura > 0)) return `${FOTO_PEQUENA}: não consegui medir o arquivo da foto`;
  if (cabeNaTelaCheia(m, tela)) return null;
  const r = recorteNaTelaCheia(m, tela);
  return `${FOTO_PEQUENA}: o arquivo tem ${m.largura}x${m.altura}, e o recorte 4:5 dele fica com ${r.largura}x${r.altura}; o mínimo é ${tela.width}x${tela.height} sem ampliar`;
}

/** A medida como o navegador vai mostrar: a rotação do EXIF troca largura e altura. */
export async function medidaDoArquivo(bytes: Buffer): Promise<MedidaDaFoto | null> {
  try {
    const sharp = (await import("sharp")).default;
    const m = await sharp(bytes, { failOn: "none" }).metadata();
    if (!m.width || !m.height) return null;
    return (m.orientation ?? 1) >= 5 ? { largura: m.height, altura: m.width } : { largura: m.width, altura: m.height };
  } catch {
    return null;
  }
}

const AGENTE = { "User-Agent": "eua.journal/1.0 (+https://euajournal.com)" };
const medidas = new Map<string, MedidaDaFoto>();

/** Um pedido por vez em cada site: o Commons recusa a rajada, e a foto boa voltava sem medida (medido em 16/12/2026). */
const filaPorSite = new Map<string, Promise<unknown>>();
const pausa = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Mede o arquivo de verdade: o começo dele basta quase sempre; se não, baixa inteiro. Falha não fica na memória. */
export async function medirFoto(url: string, fetcher: typeof fetch = fetch, esperaMs = 1500): Promise<MedidaDaFoto | null> {
  const guardada = medidas.get(url);
  if (guardada) return guardada;
  let site: string;
  try {
    site = new URL(url).host;
  } catch {
    return null;
  }
  const minhaVez = (filaPorSite.get(site) ?? Promise.resolve()).then(() => medirAgora(url, fetcher, esperaMs));
  filaPorSite.set(site, minhaVez.catch(() => null));
  return minhaVez;
}

async function medirAgora(url: string, fetcher: typeof fetch, esperaMs: number): Promise<MedidaDaFoto | null> {
  const guardada = medidas.get(url);
  if (guardada) return guardada;
  const tentativas: Array<Record<string, string>> = [{ Range: "bytes=0-262143" }, { Range: "bytes=0-262143" }, {}];
  for (const cabecalho of tentativas) {
    try {
      const r = await fetcher(url, { headers: { ...AGENTE, ...cabecalho }, signal: AbortSignal.timeout(20_000) });
      if (!r.ok) {
        if (r.status !== 429 && r.status < 500) return null;
        await pausa(esperaMs);
        continue;
      }
      const m = await medidaDoArquivo(Buffer.from(await r.arrayBuffer()));
      if (!m) continue;
      if (medidas.size > 500) medidas.clear();
      medidas.set(url, m);
      return m;
    } catch {
      /* a próxima volta tenta de novo, e a última baixa o arquivo inteiro */
    }
  }
  return null;
}

export type Medidor = (url: string) => Promise<MedidaDaFoto | null>;
