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

export type Narracao = { audio: Buffer; palavras: Palavra[]; segundos: number; modelo: string; voz: string };

/** O modelo e o tom escolhidos pelo dono nas amostras de 09/12/2026 (a terceira, v3 com "[animado]"). */
export const MODELO_DA_VOZ = "eleven_v3";
export const TOM_PADRAO = "[animado]";

/** Volume do áudio original enquanto a voz fala: alto o bastante para dar ambiente, baixo para não disputar. */
export const VOLUME_DO_ORIGINAL_SOB_A_VOZ = 0.15;

/** Limites em palavras de cada modo; a fala em português roda perto de 2,6 palavras por segundo. */
export const PALAVRAS_DO_GANCHO = { minimo: 6, maximo: 22 } as const;
export const PALAVRAS_DO_NARRADO = { minimo: 30, maximo: 95 } as const;
export const PALAVRAS_POR_SEGUNDO = 2.6;

export function vozConfigurada(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.ELEVENLABS_API_KEY?.trim() && env.ELEVENLABS_VOICE_ID?.trim());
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
  for (const p of palavras) {
    grupo.push(p);
    if (grupo.length >= maximo || /[.,;:!?]$/.test(p.texto)) fechar();
  }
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
      ? `[0:a]volume=${VOLUME_DO_ORIGINAL_SOB_A_VOZ}[orig]`
      : `[0:a]volume='if(lt(t,${ate}),${VOLUME_DO_ORIGINAL_SOB_A_VOZ},1)':eval=frame[orig]`;
  return `${original};${voz};[orig][voz]amix=inputs=2:duration=first:normalize=0[a]`;
}

/** Gera a voz pelo ElevenLabs, com o tempo de cada palavra quando a API devolve. */
export async function narrar(
  texto: string,
  opcoes: { env?: Record<string, string | undefined>; fetcher?: typeof fetch; medirSegundos?: (audio: Buffer) => number } = {},
): Promise<Narracao> {
  const env = opcoes.env ?? process.env;
  const chave = env.ELEVENLABS_API_KEY?.trim();
  const voz = env.ELEVENLABS_VOICE_ID?.trim();
  if (!chave || !voz) throw new Error("ELEVENLABS_API_KEY ou ELEVENLABS_VOICE_ID ausente");
  const modelo = env.ELEVENLABS_MODEL?.trim() || MODELO_DA_VOZ;
  const fetcher = opcoes.fetcher ?? fetch;
  const corpo = JSON.stringify({
    text: textoParaAVoz(texto, env.ELEVENLABS_TOM ?? TOM_PADRAO),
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
      return { audio, palavras: palavras.length ? palavras : palavrasPorIgual(texto, segundos), segundos, modelo, voz };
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
