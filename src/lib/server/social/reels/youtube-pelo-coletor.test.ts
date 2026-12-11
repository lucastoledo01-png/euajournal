import { describe, expect, it } from "vitest";
import { baixadoPeloColetor, bloqueadoPeloYoutube, enderecoDoColetorValido, metricasDoColetor } from "./youtube-pelo-coletor";

describe("YouTube pelo coletor", () => {
  it("reconhece o bloqueio do IP pelo motivo real do yt-dlp", () => {
    expect(bloqueadoPeloYoutube("ERROR: [youtube] abc: Sign in to confirm you're not a bot. Use --cookies")).toBe(true);
    expect(bloqueadoPeloYoutube("o Storage recusou o arquivo")).toBe(false);
    expect(bloqueadoPeloYoutube(null)).toBe(false);
  });

  it("só aceita o MP4 que a rota do coletor guardou no bucket dos Reels", () => {
    expect(enderecoDoColetorValido("https://db.euajournal.com/storage/v1/object/public/reels/sites/yt-mfr2qrjpgy.mp4")).toBe(true);
    expect(enderecoDoColetorValido("https://exemplo.com/video.mp4")).toBe(false);
    expect(enderecoDoColetorValido("https://db.euajournal.com/storage/v1/object/public/public_assets/sites/x.mp4")).toBe(false);
  });

  it("marca a linha e guarda a legenda sem perder as métricas de antes", () => {
    const m = metricasDoColetor({ canal: { idioma: "en" } }, "WEBVTT\n\n00:00.000 --> 00:01.000\noi");
    expect(baixadoPeloColetor(m)).toBe(true);
    expect(m.canal).toEqual({ idioma: "en" });
    expect(String(m.legenda_vtt_texto)).toContain("-->");
    expect(metricasDoColetor({}, "sem tempo").legenda_vtt_texto).toBeUndefined();
  });
});
