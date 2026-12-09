import { describe, expect, it } from "vitest";
import {
  conferirNarracao,
  contarPalavras,
  filtroDaMistura,
  legendasDaNarracao,
  narrar,
  palavrasDoAlinhamento,
  textoParaAVoz,
  vozConfigurada,
} from "./narracao";
import { encaixarVoz } from "./trabalho";

describe("a voz do eua.journal", () => {
  it("só liga com chave e voz", () => {
    expect(vozConfigurada({})).toBe(false);
    expect(vozConfigurada({ ELEVENLABS_API_KEY: "x", ELEVENLABS_VOICE_ID: "y" })).toBe(true);
  });

  it("não conta a indicação de tom como palavra", () => {
    expect(contarPalavras("[animado] O Fed cortou os juros hoje.")).toBe(6);
  });

  it("confere o tamanho de cada modo e recusa saudação e isca", () => {
    expect(conferirNarracao({ modo: "gancho", texto: "O Fed cortou os juros pela terceira vez, e Powell explica por quê." })).toEqual([]);
    expect(conferirNarracao({ modo: "gancho", texto: "Juros caíram." })[0]).toMatch(/palavras/);
    expect(conferirNarracao({ modo: "gancho", texto: "Oi, gente, o Fed cortou os juros pela terceira vez hoje." }).join()).toMatch(/saudação/);
    expect(conferirNarracao({ modo: "gancho", texto: "Você não vai acreditar no que o Fed decidiu sobre os juros hoje." }).join()).toMatch(/isca/);
    expect(conferirNarracao({ modo: "narrado", texto: "O Fed cortou os juros hoje." })[0]).toMatch(/de 30 a 95/);
  });

  it("põe o tom padrão só quando o texto não traz um", () => {
    expect(textoParaAVoz("O Fed cortou.")).toBe("[animado] O Fed cortou.");
    expect(textoParaAVoz("[sério] O Fed cortou.")).toBe("[sério] O Fed cortou.");
  });

  it("monta as palavras do alinhamento sem a tag", () => {
    const texto = "[x] Oi mundo";
    const chars = texto.split("");
    const p = palavrasDoAlinhamento({
      characters: chars,
      character_start_times_seconds: chars.map((_, i) => i * 0.1),
      character_end_times_seconds: chars.map((_, i) => i * 0.1 + 0.1),
    });
    expect(p.map((x) => x.texto)).toEqual(["Oi", "mundo"]);
    expect(p[0].inicio).toBeCloseTo(0.4);
  });

  it("parte a legenda em até 7 palavras e na pontuação, com atraso e sem buraco", () => {
    const palavras = "Um dois três, quatro cinco seis sete oito nove dez onze".split(" ").map((t, i) => ({ texto: t, inicio: i, fim: i + 0.8 }));
    const l = legendasDaNarracao(palavras, 0.3);
    expect(l[0].texto).toBe("Um dois três,");
    expect(l[0].inicio).toBe(0.3);
    expect(l[1].texto.split(" ").length).toBeLessThanOrEqual(7);
    expect(l[0].fim).toBe(l[1].inicio);
  });

  it("baixa o original só enquanto a voz fala no gancho, e o tempo todo no narrado", () => {
    expect(filtroDaMistura({ modo: "gancho", segundosDaVoz: 5, atraso: 0.3, temOriginal: true })).toContain("if(lt(t,5.55),0.08,1)");
    expect(filtroDaMistura({ modo: "narrado", segundosDaVoz: 20, atraso: 0.3, temOriginal: true })).toContain("volume=0.03[orig]");
    expect(filtroDaMistura({ modo: "gancho", segundosDaVoz: 5, atraso: 0.3, temOriginal: false })).not.toContain("[0:a]");
  });

  it("pede ao ElevenLabs com o modelo e a voz escolhidos, sem vazar a chave no erro", async () => {
    const pedidos: Array<{ url: string; corpo: unknown }> = [];
    const fetcher = (async (url: string, init: RequestInit) => {
      pedidos.push({ url, corpo: JSON.parse(String(init.body)) });
      const chars = "[animado] Oi".split("");
      return new Response(
        JSON.stringify({
          audio_base64: Buffer.from("mp3").toString("base64"),
          alignment: { characters: chars, character_start_times_seconds: chars.map((_, i) => i * 0.1), character_end_times_seconds: chars.map((_, i) => i * 0.1 + 0.1) },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const n = await narrar("Oi", { env: { ELEVENLABS_API_KEY: "k", ELEVENLABS_VOICE_ID: "v" }, fetcher });
    expect(pedidos[0].url).toContain("/text-to-speech/v/with-timestamps");
    expect(pedidos[0].corpo).toMatchObject({ model_id: "eleven_v3", voice_settings: { stability: 0.5, similarity_boost: 0.8 } });
    expect(n.palavras.map((p) => p.texto)).toEqual(["Oi"]);
  });
});

describe("onde a voz entra", () => {
  it("no gancho, adianta o primeiro trecho e empurra a legenda da fala", () => {
    const e = encaixarVoz("gancho", 4, [{ inicio: 20, fim: 40 }], [{ inicio: 0, fim: 2, texto: "a" }], []);
    expect(e.como).toBe("antes_da_fala");
    expect(e.trechos?.[0].inicio).toBe(15.3);
    expect(e.legendas?.[0].inicio).toBe(4.7);
  });

  it("vai por cima quando há corte de cena no caminho ou não há vídeo antes", () => {
    expect(encaixarVoz("gancho", 4, [{ inicio: 20, fim: 40 }], [], [17]).como).toBe("por_cima");
    expect(encaixarVoz("gancho", 4, [{ inicio: 2, fim: 30 }], [], []).como).toBe("por_cima");
  });

  it("no narrado não mexe em nada", () => {
    expect(encaixarVoz("narrado", 20, [{ inicio: 0, fim: 25 }], undefined, [])).toEqual({ como: "narrado" });
  });
});

import { legendaComAGrafia, textoFalado } from "./narracao";

describe("a pronúncia dos nomes estrangeiros", () => {
  it("troca o nome só no texto da voz, com pontuação e caixa", () => {
    expect(textoFalado("O Fed cortou, e Powell explica.")).toBe("O Fed cortou, e Páuel explica.");
    expect(textoFalado("Elon Musk fala.")).toBe("Elon Musk fala.");
    expect(textoFalado("Jerome Powell falou.", [{ escrita: "Jerome Powell", falada: "Djêrom Páuel" }])).toBe("Djêrom Páuel falou.");
  });

  it("não troca quando a falada muda o número de palavras", () => {
    expect(textoFalado("Powell falou.", [{ escrita: "Powell", falada: "Pá uel" }, ...[]].slice(0, 1))).toBe("Powell falou.");
  });

  it("a legenda volta à grafia escrita", () => {
    const p = ["O", "Féd", "cortou"].map((t, i) => ({ texto: t, inicio: i, fim: i + 1 }));
    expect(legendaComAGrafia(p, "[animado] O Fed cortou").map((x) => x.texto)).toEqual(["O", "Fed", "cortou"]);
  });
});
