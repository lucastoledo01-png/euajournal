import { describe, expect, it } from "vitest";
import { canalDoCandidato } from "./canais";
import { segmentosDoVtt } from "./transcricao";
import { ehVideoDoSite, lerVideosDoSite, linhaDoVideoDoSite, NOTA_DO_VIDEO_DO_SITE } from "./videos-do-site";

const REUTERS = {
  site: "reuters",
  url: "https://www.reuters.com/video/watch/idRW432709122026RP1/?chan=home",
  titulo: "EU diversification push",
  descricao: "The European Commission plans to focus on permanent magnets.",
  publicado_em: "2026-12-09T16:01:42Z",
  video_url: "https://ajo.prod.reuters.tv/v3/playlist/798521/master.m3u8",
  legenda_vtt: "https://ajo.prod.reuters.tv/v3/caption/en_US/798521",
  transcricao: "Speaker 1: What the European Commission has proposed...",
  segundos: 176,
};

describe("os vídeos do site que o coletor manda", () => {
  it("aceita o vídeo da Reuters e recusa site de fora e página de outro domínio", () => {
    const { videos, recusados } = lerVideosDoSite([REUTERS, { ...REUTERS, site: "cnn" }, { ...REUTERS, url: "https://evil.com/x" }]);
    expect(videos).toHaveLength(1);
    expect(recusados.map((r) => r.motivo)).toEqual(["site fora da lista (reuters, bloomberg)", "a página não é do site"]);
  });

  it("vira candidato de Reel com crédito, legenda com tempo e nota acima do YouTube", () => {
    const [v] = lerVideosDoSite([REUTERS]).videos;
    const linha = linhaDoVideoDoSite("p1", v);
    expect(linha.permalink).toBe("https://www.reuters.com/video/watch/idRW432709122026RP1/");
    expect(linha.origem_id).toMatch(/^reuters:/);
    expect(linha.nota).toBe(NOTA_DO_VIDEO_DO_SITE);
    expect(linha.legenda).toContain("TRANSCRIÇÃO DO SITE");
    expect(ehVideoDoSite(linha.metricas)).toBe(true);
    expect(canalDoCandidato(linha.metricas)).toMatchObject({ credito: "Reuters", idioma: "en", prioritario: true });
  });

  it("a legenda da Reuters, com posição na linha, vira segmentos com tempo", () => {
    const vtt = "WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:186000,LOCAL:00:00:00.000\n\n1\n00:00:01.043 --> 00:00:04.403 line:-14\nWhat the European Commission has proposed\n\n2\n00:00:04.404 --> 00:00:10.604 line:-14\nto ensure it is not reliant on a single country.\n";
    const s = segmentosDoVtt(vtt);
    expect(s.length).toBeGreaterThan(0);
    expect(s[0].inicio).toBeCloseTo(1.04, 1);
    expect(s.map((x) => x.texto).join(" ")).toContain("European Commission");
  });
});
