import { describe, expect, it } from "vitest";
import { canalDaLista, consultaDaPauta, NOTA_DO_VIDEO_DA_PAUTA, videosDasPautas } from "./video-da-pauta";
import type { CanalDoYoutube } from "./canais";
import { linhaDoReel, reelsDoPlano } from "@/lib/server/mcp/dia/plano";

const canais: CanalDoYoutube[] = [
  { id: "UCreutersreutersreuters1", handle: null, nome: "Reuters", idioma: "en", credito: "Reuters" },
  { id: null, handle: "@CSPAN", nome: "C-SPAN", idioma: "en", credito: "C-SPAN" },
];

describe("a busca do vídeo da pauta (04/12/2026)", () => {
  it("leva o protagonista e as palavras de peso do título", () => {
    expect(consultaDaPauta({ storyId: "s", titulo: "Lawmakers scrutinize Huang on Nvidia's China ties", protagonista: "Jensen Huang" })).toBe(
      "Jensen Huang Lawmakers scrutinize Nvidia China",
    );
  });

  it("aceita só canal da lista, pelo id ou pelo nome", () => {
    expect(canalDaLista(canais, "UCreutersreutersreuters1", "qualquer")?.nome).toBe("Reuters");
    expect(canalDaLista(canais, "UCoutro", "C-SPAN")?.nome).toBe("C-SPAN");
    expect(canalDaLista(canais, "UCoutro", "Canal de Cortes do Fulano")).toBeNull();
  });

  it("grava o vídeo do canal da lista com o storyId da pauta e deixa o resto de fora", async () => {
    const agora = Date.parse("2026-12-04T15:00:00Z");
    const pedidos: string[] = [];
    const fetcher = (async (url: string) => {
      pedidos.push(url);
      if (url.includes("/search?")) {
        return new Response(
          JSON.stringify({
            items: [
              { id: { videoId: "bom" }, snippet: { channelId: "UCreutersreutersreuters1", channelTitle: "Reuters" } },
              { id: { videoId: "corte" }, snippet: { channelId: "UCcortes", channelTitle: "Cortes Políticos" } },
            ],
          }),
        );
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              id: "bom",
              snippet: { title: "Nvidia's Huang testifies before Senate", description: "", publishedAt: "2026-12-04T12:00:00Z", channelTitle: "Reuters", liveBroadcastContent: "none" },
              statistics: { viewCount: "1000" },
              contentDetails: { duration: "PT2M10S" },
            },
          ],
        }),
      );
    }) as unknown as typeof fetch;

    const r = await videosDasPautas([{ storyId: "u_jensen", titulo: "Huang testifies on China ties", protagonista: "Jensen Huang" }], canais, "CHAVE", {
      fetcher,
      agoraMs: agora,
    });
    expect(r.videos).toHaveLength(1);
    expect(r.videos[0]).toMatchObject({ origemId: "bom", nota: NOTA_DO_VIDEO_DA_PAUTA, metricas: { pauta: "u_jensen" } });
    expect(r.unidades).toBe(101); // achou na primeira, não gastou a segunda busca
    // O vídeo do canal fora da lista nem chega ao pedido de detalhes.
    expect(pedidos.find((u) => u.includes("/videos?"))).not.toContain("corte");
    // A chave não aparece em mensagem nenhuma.
    expect(JSON.stringify(r.leituras)).not.toContain("CHAVE");
  });
});

describe("os vídeos no plano", () => {
  const base = { projectId: "p", origemId: "o", urlVideo: null, legenda: null, publicadoEm: "2026-12-04T10:00:00Z", estado: "nova", motivo: null, preparo: null, texto: null, socialPostId: null, criadaEm: "", atualizadaEm: "" };
  it("o vídeo de canal vem antes do Reel pronto de perfil de jornal, e cada um leva a sua marca", () => {
    const lista = reelsDoPlano([
      { ...base, id: "ig", fonte: "instagram", permalink: "x", autor: "uolnoticias", titulo: "Árvore", metricas: {}, nota: 99 },
      { ...base, id: "yt", fonte: "youtube", permalink: "y", autor: "Reuters", titulo: "Huang", metricas: { pauta: "u_jensen" }, nota: 95 },
    ] as never);
    expect(lista.map((r) => r.id)).toEqual(["yt", "ig"]);
    expect(linhaDoReel(lista[0])).toContain("VÍDEO DA PAUTA u_jensen");
    expect(linhaDoReel(lista[1])).toContain("REEL EDITADO POR VEÍCULO");
  });
});
