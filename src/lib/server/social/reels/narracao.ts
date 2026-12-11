import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";

/*
 * A voz do eua.journal nos Reels de vídeo (09/12/2026, teste do dono com a
 * voz clonada no ElevenLabs, assinatura até 24/12/2026). Dois modos:
 *
 *   gancho   a voz abre o Reel com 1 ou 2 frases de contexto e a pessoa do
 *            vídeo fala depois; o áudio original fica baixo sob a narração.
 *   narrado  vídeo sem ninguém falando para a câmera (bastidores, cenas): a
 *            voz conta a notícia do começo ao fim, com legenda da narração.
 *
 * Quem decide se há narração é o Claude, na tarefa `escrever_reel`. Sem as
 * duas variáveis de ambiente, nada disso roda e o Reel sai como antes.
 */

export type ModoDaNarracao = "gancho" | "narrado";

export type Palavra = { texto: string; inicio: number; fim: number };

/** Como a voz deve falar um nome estrangeiro: "Powell" falado "Páuel". A legenda continua com a grafia certa. */
export type Pronuncia = { escrita: string; falada: string };

/*
 * Nomes que a voz em português lê errado (09/12/2026: "Powell" saiu "Paulo").
 * A grafia falada só vai para a voz; a legenda e o registro ficam com a escrita.
 *
 * Só entra aqui grafia OUVIDA. A primeira tabela tinha doze nomes escritos de
 * palpite, e "Mâsk" saiu "Mésk"; ouvido lado a lado, "Elon Musk" na grafia
 * original foi o melhor. A voz do eleven_v3 já lê nome famoso em inglês.
 */
export const PRONUNCIAS_PADRAO: Pronuncia[] = [{ escrita: "Powell", falada: "Páuel" }];

const palavrasDe = (t: string) => t.split(/\s+/).filter(Boolean);
const semPontuacao = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/*
 * Dinheiro por extenso para a voz (11/12/2026). A narração "cortou o salário
 * de Jensen Huang para US$ 1. É um gesto..." saiu falada "mil dólares": a voz
 * leu "1." como milhar. A legenda e o registro continuam com "US$".
 */
const ESCALAS = "mil|milhão|milhões|bilhão|bilhões|trilhão|trilhões";
export function dinheiroFalado(texto: string): string {
  return texto
    .replace(new RegExp(`US\\$\\s?(\\d+(?:[.,]\\d+)*)\\s+(${ESCALAS})\\b`, "gu"), "$1 $2 de dólares")
    .replace(/US\$\s?1(?![\d.,]*\d)/gu, "um dólar")
    .replace(/US\$\s?(\d+(?:[.,]\d+)*)/gu, "$1 dólares");
}

/**
 * Pura: o texto que vai para a voz, com cada nome trocado pela grafia falada.
 * Só troca quando a falada tem o mesmo número de palavras da escrita, para a
 * legenda poder voltar palavra por palavra à grafia certa.
 */
export function textoFalado(texto: string, pronuncias: Pronuncia[] = PRONUNCIAS_PADRAO): string {
  let palavras = palavrasDe(texto);
  for (const p of pronuncias) {
    const e = palavrasDe(p.escrita);
    const f = palavrasDe(p.falada);
    if (!e.length || e.length !== f.length) continue;
    const alvo = e.map((w) => w.toLowerCase());
    for (let i = 0; i + e.length <= palavras.length; i++) {
      const trecho = palavras.slice(i, i + e.length).map((w) => semPontuacao(w).toLowerCase());
      if (trecho.every((w, k) => w === alvo[k])) {
        const novas = palavras.slice(i, i + e.length).map((w, k) => w.replace(semPontuacao(w), f[k]));
        palavras = [...palavras.slice(0, i), ...novas, ...palavras.slice(i + e.length)];
      }
    }
  }
  return palavras.join(" ");
}

/** Pura: devolve à legenda a grafia escrita, palavra por palavra, quando a contagem bate. */
export function legendaComAGrafia(palavras: Palavra[], textoEscrito: string): Palavra[] {
  const escritas = palavrasDe(textoEscrito.replace(/\[[^\]]*\]/g, " ")).filter((p) => /[\p{L}\p{N}]/u.test(p));
  if (escritas.length !== palavras.length) return palavras;
  return palavras.map((p, i) => ({ ...p, texto: escritas[i] }));
}

export type Narracao = { audio: Buffer; palavras: Palavra[]; segundos: number; modelo: string; voz: string };

/** O modelo e o tom escolhidos pelo dono nas amostras de 09/12/2026 (a terceira, v3 com "[animado]"). */
export const MODELO_DA_VOZ = "eleven_v3";
export const TOM_PADRAO = "[animado]";

/** Volume do áudio original enquanto a voz fala: alto o bastante para dar ambiente, baixo para não disputar. */
export const VOLUME_DO_ORIGINAL_SOB_A_VOZ = 0.08;
/*
 * No narrado o som original costuma ser outra narração, em inglês, e a 15%
 * ela disputava com a nossa voz (o dono, 09/12/2026, no Reel de cripto). A 3%
 * ainda se ouvia; regra do dono no mesmo dia: sem ninguém falando para a
 * câmera, o original sai mudo e só a nossa voz fica.
 */
export const VOLUME_DO_ORIGINAL_NO_NARRADO = 0;

/** Limites em palavras de cada modo; a fala em português roda perto de 2,6 palavras por segundo. */
export const PALAVRAS_DO_GANCHO = { minimo: 6, maximo: 22 } as const;
export const PALAVRAS_DO_NARRADO = { minimo: 30, maximo: 95 } as const;
export const PALAVRAS_POR_SEGUNDO = 2.6;

export function vozConfigurada(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.ELEVENLABS_API_KEY?.trim() && env.ELEVENLABS_VOICE_ID?.trim());
}

/**
 * A chave da narração (11/12/2026, pedido do dono: "Claude, vamos desligar a
 * narração"). `settings.reels.narracao = false` desliga a voz no projeto: a
 * tarefa não oferece narração e o render não chama o ElevenLabs. Ausente vale
 * ligada. Desligada, a manchete na tela segura o Reel sozinha.
 */
export function narracaoLigada(projeto: { settings?: unknown } | null | undefined): boolean {
  const reels = (projeto?.settings as { reels?: { narracao?: unknown } } | null | undefined)?.reels;
  return reels?.narracao !== false;
}

export function contarPalavras(texto: string): number {
  return texto.replace(/\[[^\]]*\]/g, " ").split(/\s+/).filter((p) => /[\p{L}\p{N}]/u.test(p)).length;
}

/** Pura: quantos segundos a narração deve durar, para o trecho de vídeo do modo "narrado". */
export function segundosEstimados(texto: string): number {
  return Math.round((contarPalavras(texto) / PALAVRAS_POR_SEGUNDO) * 10) / 10;
}

/** Pura: motivos de reparo do texto da narração; vazio quando está certo. */
export function conferirNarracao(n: { modo: ModoDaNarracao; texto: string }): string[] {
  const motivos: string[] = [];
  const palavras = contarPalavras(n.texto);
  const faixa = n.modo === "gancho" ? PALAVRAS_DO_GANCHO : PALAVRAS_DO_NARRADO;
  if (palavras < faixa.minimo || palavras > faixa.maximo) {
    motivos.push(`[NARRACAO] o ${n.modo} tem ${palavras} palavras; o certo é de ${faixa.minimo} a ${faixa.maximo}`);
  }
  if (/[—–]/.test(n.texto)) motivos.push("[NARRACAO] travessão não entra na narração");
  /*
   * A narração conclui o assunto (10/12/2026): o dono ouviu um Reel que
   * terminava "parecendo cortado no meio". A última frase fecha com ponto e
   * não termina em conectivo nem em promessa do que vem depois.
   */
  const limpo = n.texto.replace(/\[[^\]]*\]/g, " ").trim();
  if (n.modo === "narrado") {
    if (!/[.!?]["”']?$/.test(limpo)) motivos.push("[NARRACAO] a narração termina sem ponto final: feche o assunto numa frase completa");
    const frases = limpo.split(/(?<=[.!?])\s+/).filter(Boolean);
    const ultima = frases[frases.length - 1] ?? "";
    if (contarPalavras(ultima) < 3) motivos.push("[NARRACAO] a última frase da narração é curta demais para fechar o assunto");
    if (/\b(e|mas|porque|que|quando|enquanto|como|então|and|but)\s*[.!?]?$/i.test(limpo)) {
      motivos.push("[NARRACAO] a narração termina num conectivo, como se fosse continuar: termine com o desfecho do fato");
    }
  }
  if (/\b(oi|olá|fala,? galera|e aí|bom dia|boa tarde|boa noite)\b/i.test(n.texto.slice(0, 40))) {
    motivos.push("[NARRACAO] a narração não abre com saudação: a primeira frase já é o fato");
  }
  if (/você não vai acreditar|ninguém (te )?conta|o segredo/i.test(n.texto)) {
    motivos.push("[NARRACAO] sem isca vazia (\"você não vai acreditar\", \"o segredo\"): abra com o fato mais específico do material");
  }
  return motivos;
}

/** Pura: o texto que vai para a voz, com o tom do v3 na frente quando o texto não traz um. */
export function textoParaAVoz(texto: string, tom = TOM_PADRAO): string {
  const t = texto.trim();
  return /^\[[^\]]+\]/.test(t) || !tom ? t : `${tom} ${t}`;
}

/**
 * Pura: as palavras a partir dos caracteres com tempo que o ElevenLabs devolve.
 * As indicações de tom entre colchetes não viram palavra.
 */
export function palavrasDoAlinhamento(a: {
  characters: string[];
  character_start_times_seconds: number[];
  character_end_times_seconds: number[];
}): Palavra[] {
  const palavras: Palavra[] = [];
  let atual = "";
  let inicio = 0;
  let fim = 0;
  let dentroDeTag = false;
  const fechar = () => {
    if (atual && /[\p{L}\p{N}]/u.test(atual)) palavras.push({ texto: atual, inicio, fim });
    atual = "";
  };
  a.characters.forEach((c, i) => {
    if (c === "[") dentroDeTag = true;
    if (dentroDeTag) {
      if (c === "]") dentroDeTag = false;
      return;
    }
    if (/\s/.test(c)) return fechar();
    if (!atual) inicio = a.character_start_times_seconds[i] ?? fim;
    atual += c;
    fim = a.character_end_times_seconds[i] ?? fim;
  });
  fechar();
  return palavras;
}

/** Pura: as palavras repartidas por igual no tempo, quando a API não devolve o alinhamento. */
export function palavrasPorIgual(texto: string, segundos: number): Palavra[] {
  const lista = texto.replace(/\[[^\]]*\]/g, " ").split(/\s+/).filter((p) => /[\p{L}\p{N}]/u.test(p));
  const passo = lista.length ? segundos / lista.length : 0;
  return lista.map((p, i) => ({ texto: p, inicio: i * passo, fim: (i + 1) * passo }));
}

/**
 * Pura: a legenda da narração, em pedaços de até 7 palavras, quebrando depois
 * de pontuação. `atraso` desloca tudo (a voz entra alguns décimos depois do 0).
 */
const MESES_NA_LEGENDA = /^(janeiro|fevereiro|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)$/i;

export function legendasDaNarracao(palavras: Palavra[], atraso = 0, maximo = 7): Array<{ inicio: number; fim: number; texto: string }> {
  const pedacos: Array<{ inicio: number; fim: number; texto: string }> = [];
  let grupo: Palavra[] = [];
  const fechar = () => {
    if (!grupo.length) return;
    pedacos.push({
      inicio: Math.round((grupo[0].inicio + atraso) * 100) / 100,
      fim: Math.round((grupo[grupo.length - 1].fim + atraso) * 100) / 100,
      texto: grupo.map((p) => p.texto).join(" "),
    });
    grupo = [];
  };
  /*
   * A legenda não quebra no meio de data, número ou expressão (10/12/2026):
   * o Reel da Câmara saiu com "até 19" numa tela e "de março" na seguinte.
   * No teto de palavras, o pedaço espera até três palavras a mais enquanto a
   * palavra de agora pede continuação (número, preposição, artigo, moeda) ou
   * a seguinte é "de" mais um mês.
   */
  const pedeContinuacao = (atual: string, seguinte?: string, depois?: string) =>
    /^\d/.test(atual) && Boolean(seguinte && /^de$/i.test(seguinte) && depois && MESES_NA_LEGENDA.test(depois)) ||
    /^(de|do|da|dos|das|a|o|as|os|e|em|no|na|até|por|para|com|um|uma|US\$|R\$)$/i.test(atual) ||
    (/^\d/.test(atual) && Boolean(seguinte && /^(mil|milhões|milhão|bilhões|bilhão|trilhões|trilhão|%|por|votos|pontos)/i.test(seguinte)));
  palavras.forEach((p, i) => {
    grupo.push(p);
    const fimDeFrase = /[.,;:!?]$/.test(p.texto);
    const cheio = grupo.length >= maximo;
    const segura = cheio && grupo.length < maximo + 3 && pedeContinuacao(p.texto, palavras[i + 1]?.texto, palavras[i + 2]?.texto?.replace(/[.,;:!?]$/, ""));
    if (fimDeFrase || (cheio && !segura)) fechar();
  });
  fechar();
  // Sem buraco entre pedaços: cada um fica na tela até o seguinte começar.
  for (let i = 0; i < pedacos.length - 1; i++) pedacos[i].fim = Math.max(pedacos[i].fim, pedacos[i + 1].inicio);
  return pedacos;
}

/** Pura: o filtro de áudio que põe a voz sobre o original, com o original baixo enquanto ela fala. */
export function filtroDaMistura(o: { modo: ModoDaNarracao; segundosDaVoz: number; atraso: number; temOriginal: boolean }): string {
  const ms = Math.round(o.atraso * 1000);
  const voz = `[1:a]adelay=${ms}|${ms},apad[voz]`;
  if (!o.temOriginal) return `${voz};[voz]anull[a]`;
  const ate = (o.atraso + o.segundosDaVoz + 0.25).toFixed(2);
  const original =
    o.modo === "narrado"
      ? `[0:a]volume=${VOLUME_DO_ORIGINAL_NO_NARRADO}[orig]`
      : `[0:a]volume='if(lt(t,${ate}),${VOLUME_DO_ORIGINAL_SOB_A_VOZ},1)':eval=frame[orig]`;
  return `${original};${voz};[orig][voz]amix=inputs=2:duration=first:normalize=0[a]`;
}

/** Gera a voz pelo ElevenLabs, com o tempo de cada palavra quando a API devolve. */
export async function narrar(
  texto: string,
  opcoes: {
    env?: Record<string, string | undefined>;
    fetcher?: typeof fetch;
    medirSegundos?: (audio: Buffer) => number;
    pronuncias?: Pronuncia[];
  } = {},
): Promise<Narracao> {
  const env = opcoes.env ?? process.env;
  const chave = env.ELEVENLABS_API_KEY?.trim();
  const voz = env.ELEVENLABS_VOICE_ID?.trim();
  if (!chave || !voz) throw new Error("ELEVENLABS_API_KEY ou ELEVENLABS_VOICE_ID ausente");
  const modelo = env.ELEVENLABS_MODEL?.trim() || MODELO_DA_VOZ;
  const fetcher = opcoes.fetcher ?? fetch;
  const corpo = JSON.stringify({
    text: textoParaAVoz(textoFalado(dinheiroFalado(texto), [...(opcoes.pronuncias ?? []), ...PRONUNCIAS_PADRAO]), env.ELEVENLABS_TOM ?? TOM_PADRAO),
    model_id: modelo,
    voice_settings: { stability: 0.5, similarity_boost: 0.8 },
  });
  const cabecalhos = { "xi-api-key": chave, "Content-Type": "application/json" };
  const base = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voz)}`;

  const r = await fetcher(`${base}/with-timestamps?output_format=mp3_44100_128`, {
    method: "POST",
    headers: cabecalhos,
    body: corpo,
    signal: AbortSignal.timeout(60_000),
  });
  if (r.ok) {
    const j = (await r.json()) as {
      audio_base64?: string;
      alignment?: { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] } | null;
    };
    if (j.audio_base64) {
      const audio = Buffer.from(j.audio_base64, "base64");
      const palavras = j.alignment ? palavrasDoAlinhamento(j.alignment) : [];
      const segundos = palavras.length ? palavras[palavras.length - 1].fim : (opcoes.medirSegundos ?? segundosDoAudio)(audio);
      return { audio, palavras: palavras.length ? legendaComAGrafia(palavras, texto) : palavrasPorIgual(texto, segundos), segundos, modelo, voz };
    }
  }
  // Sem o alinhamento (modelo que não devolve tempo): a voz pura e as palavras repartidas por igual.
  const s = await fetcher(`${base}?output_format=mp3_44100_128`, { method: "POST", headers: cabecalhos, body: corpo, signal: AbortSignal.timeout(60_000) });
  if (!s.ok) throw new Error(`o ElevenLabs recusou a voz (${s.status}): ${(await s.text()).slice(0, 200)}`);
  const audio = Buffer.from(await s.arrayBuffer());
  const segundos = (opcoes.medirSegundos ?? segundosDoAudio)(audio);
  return { audio, palavras: palavrasPorIgual(texto, segundos), segundos, modelo, voz };
}

function segundosDoAudio(audio: Buffer): number {
  const arquivo = path.join(process.env.TMPDIR ?? "/tmp", `voz-${Date.now()}.mp3`);
  writeFileSync(arquivo, audio);
  const s = Number(
    execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", arquivo]).toString().trim(),
  );
  return Number.isFinite(s) ? s : 0;
}

/** Mistura a voz no Reel já montado; o vídeo é copiado sem recodificar. */
export function misturarVoz(o: { reel: string; voz: string; saida: string; modo: ModoDaNarracao; segundosDaVoz: number; atraso: number; temOriginal: boolean }): void {
  const ffmpeg = process.env.FFMPEG_PATH?.trim() || "ffmpeg";
  execFileSync(ffmpeg, [
    "-y", "-v", "error",
    "-i", o.reel, "-i", o.voz,
    "-filter_complex", filtroDaMistura(o),
    "-map", "0:v", "-map", "[a]",
    "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart",
    o.saida,
  ]);
}
