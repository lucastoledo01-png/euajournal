/**
 * O texto do carrossel virando slides desenháveis.
 *
 * Este módulo é a fronteira entre o que o modelo escreveu e o que o renderer
 * entende. Ele não decide conteúdo e não decide forma: a forma veio da
 * estrutura, o conteúdo veio da copy, e o que falta é traduzir papel em
 * `InstagramSlide` com a variante certa.
 *
 * A capa e o fechamento são montados AQUI, em código, e não pelo modelo. A capa
 * é a manchete que a guarda já ancorou; o fechamento é o CTA da keyword
 * canônica.
 */

import type { InstagramSlide } from "../../../carousel-templates/types";
import { sobrancelha, type EntradaDaCapa, type FotoDaCapa, type GramaticaDaCapa } from "../arte";
import type { CopyDoCarrossel, SlideDeTexto } from "./copy";
import { papeisDoModelo, type PapelDeSlide } from "./estrutura";
import { blocosDoCorpo, destaqueEhTrechoDaManchete, ehPassoDaNoticia } from "./guarda";

/**
 * As variantes de desenho de cada tipo de slide do carrossel.
 *
 * Declaradas, e não deixadas para o `firstVariantKey` do renderer. A resolução
 * por primeira-variante-do-tipo devolveria `terminal_claro` para um passo, que
 * é um desenho de terminal de linha de comando, herdado do nicho de tecnologia:
 * um post sobre etapas de imigração sairia com cara de tutorial de programação.
 * Determinismo aqui é o que o item 9 do pedido pede.
 */
const VARIANTE_POR_TIPO: Record<string, string> = {
  cover: "capa_jornal",
  content: "miolo_jornal",
  step: "miolo_jornal",
  quote_highlight: "miolo_jornal",
  practical_impact: "miolo_jornal",
  tip: "miolo_jornal",
  // 02/12/2026, regra do dono: todo carrossel fecha com a arte da newsletter.
  cta: "cta_assinatura",
};

/** O desenho do slide de notícia e do convite final, no método de 06/10/2026. */
export const VARIANTE_DO_PASSO_DA_NOTICIA = "miolo_noticia";
export const VARIANTE_DO_CONVITE = "cta_assinatura";

function slideVazio(index: number, type: string, variant: string): InstagramSlide {
  return {
    index,
    type,
    eyebrow: "",
    title: "",
    body: "",
    bullet_points: [],
    highlight_text: "",
    variant,
    cover_variant: "dark_speaker",
    headline_style: "clean",
    /* Vazio sempre: é o campo que o renderer antigo usa como busca de imagem. */
    cover_image_prompt: "",
    bg_image_url: "",
    cta_text: "",
  } as InstagramSlide;
}

/**
 * O slide de conteúdo, a partir do que o modelo escreveu para aquele papel.
 *
 * A comparação é o único caso que remaneja campos: os dois lados vão em
 * `bullet_points` e os rótulos em `highlight_text`, porque é o que
 * `InstagramSlide` oferece sem acrescentar campo ao schema que o caminho legado
 * também valida.
 */
export function slideDoPapel(
  papel: PapelDeSlide,
  texto: SlideDeTexto,
  index: number,
  eixo: string,
  /** O chapéu já decidido para a peça (tema ou editoria). Ausente, a editoria. */
  chapeu?: string,
): InstagramSlide {
  /*
   * O slide de NOTÍCIA (06/10/2026): só os blocos vão para a arte.
   *
   * O título do passo é rótulo interno ("escala", "detalhe") e não é impresso;
   * o chapéu é a EDITORIA, igual ao da capa, porque no método do Not Journal
   * todo slide carrega o mesmo chapéu pequeno e espaçado. Os blocos vão
   * separados por linha em branco, que é o que `miolo_noticia` desenha como
   * dois parágrafos.
   */
  if (ehPassoDaNoticia(papel)) {
    const slide = slideVazio(index, papel.tipo, VARIANTE_DO_PASSO_DA_NOTICIA);
    // O mesmo chapéu da capa, com o tema quando a pauta tem (06/10/2026).
    slide.eyebrow = (chapeu ?? "").trim() || sobrancelha(eixo);
    slide.title = "";
    slide.body = blocosDoCorpo(texto.corpo).join("\n\n");
    return slide;
  }

  const variante = papel.variante ?? VARIANTE_POR_TIPO[papel.tipo] ?? "";
  const slide = slideVazio(index, papel.tipo, variante);

  slide.eyebrow = rotuloDoPapel(papel, eixo);
  slide.title = texto.titulo;

  if (papel.variante === "comparacao_duas_colunas") {
    slide.bullet_points = [texto.lado_a, texto.lado_b].filter(Boolean);
    slide.highlight_text = [texto.lado_a ? "de um lado" : "", texto.lado_b ? "do outro" : ""]
      .filter(Boolean)
      .join(" | ");
    slide.body = texto.corpo;
    return slide;
  }

  slide.body = texto.corpo;
  slide.bullet_points = (texto.bullets ?? []).filter(Boolean);

  return slide;
}

/**
 * A sobrancelha de cada papel.
 *
 * O eixo editorial serve à capa, e a capa é a única que o recebe. Nos slides de
 * conteúdo, o rótulo diz o que aquele slide faz: é o que orienta quem chegou no
 * slide 4 sem ter lido o 1.
 */
function rotuloDoPapel(papel: PapelDeSlide, eixo: string): string {
  if (papel.tipo === "cover") return eixo;

  const porPapel: Record<string, string> = {
    "o que é": "O QUE É",
    "como funciona": "COMO FUNCIONA",
    "para quem": "PARA QUEM",
    ressalva: "ATENÇÃO",
    atenção: "ATENÇÃO",
    resposta: "RESPOSTA",
    contexto: "CONTEXTO",
    resumo: "RESUMO",
    "lado A": "PRIMEIRO",
    "lado B": "SEGUNDO",
    "diferença 1": "A DIFERENÇA",
    "diferença 2": "OUTRA DIFERENÇA",
  };

  if (porPapel[papel.papel]) return porPapel[papel.papel];
  if (papel.tipo === "step") return papel.papel.toUpperCase();
  return "";
}

export type EntradasDoCarrossel = {
  entradas: EntradaDaCapa[];
  /** Os papéis efetivamente desenhados, na ordem, incluindo capa e fechamento. */
  papeis: PapelDeSlide[];
};

/**
 * O carrossel inteiro como entradas de render, na ordem de leitura.
 *
 * `total` vai em todas as entradas porque é ele que liga a paginação discreta
 * do cabeçalho: com `total` igual a 1 o chrome não desenha indicador nenhum, o
 * que é exatamente o certo para a peça única e exatamente errado para um
 * carrossel de cinco.
 */
export function entradasDoCarrossel(
  copy: CopyDoCarrossel,
  papeis: PapelDeSlide[],
  opcoes: {
    eixo: string;
    asset: FotoDaCapa | null;
    /** A vice-campeã do resolvedor, que a capa desenha em círculo. */
    assetSecundario?: FotoDaCapa | null;
    /** Onde a bolha fica e os rostos que ela evita. Ver `bolha-sem-rosto.ts`. */
    posicaoDaBolha?: string;
    rostosDaBolha?: EntradaDaCapa["rostosDaBolha"];
    motivoSemFoto: string;
    /**
     * A gramática da CAPA, decidida pelo ritmo e não aqui.
     *
     * Vale só para o slide de capa: o miolo tem desenho próprio por papel, e
     * trocar a gramática do miolo no meio do carrossel faria a peça mudar de
     * identidade entre as telas.
     */
    gramatica?: GramaticaDaCapa;
    /** O corpo do recorte, quando a capa sai nessa gramática. */
    corpo?: string;
    /**
     * A foto de cada slide de conteúdo, na ordem dos slides do modelo
     * (06/10/2026). Só a notícia usa: no método do Not Journal todo slide é
     * foto. Posição sem foto sai no fundo azul-marinho da gramática, que é
     * melhor que repetir a foto de outro slide.
     *
     * ATUALIZADO no mesmo dia, por decisão do dono: slide de notícia sem foto
     * não existe. Ele sai do carrossel antes daqui (`podarMioloSemFoto`), e o
     * slide de notícia que chega sem foto falha no render (`exigeFoto`) em vez
     * de virar texto sobre azul-marinho.
     */
    fotosDoMiolo?: Array<FotoDaCapa | null>;
    /**
     * A bolha de cada slide de conteúdo: só no slide em que um SEGUNDO
     * personagem nomeado entra na história, e só com a foto dele.
     */
    bolhasDoMiolo?: Array<FotoDaCapa | null>;
    /**
     * Onde fica a bolha de cada slide de conteúdo e os rostos que ela evita,
     * decididos pelo ciclo contra a foto do slide (06/10/2026). Bolha sem
     * posição decidida não chega aqui: o ciclo a tira.
     */
    posicoesDasBolhasDoMiolo?: Array<string | null>;
    rostosDasBolhasDoMiolo?: Array<EntradaDaCapa["rostosDaBolha"] | null>;
    /** O chapéu da peça (tema ou editoria), igual na capa e no miolo. */
    chapeu?: string;
  },
): EntradasDoCarrossel {
  const doModelo = papeisDoModelo(papeis);
  const total = papeis.length;
  const entradas: EntradaDaCapa[] = [];

  papeis.forEach((papel, i) => {
    const posicao = i + 1;

    if (papel.tipo === "cover") {
      /*
       * A capa passa pelo caminho normal da arte, com foto e crédito.
       *
       * É o mesmo `montarCapaDoPost` do post de imagem única, com o mesmo
       * tratamento de foto e de crédito de licença. O que muda é a variante:
       * `estiloDaCapa: "carrossel"` pede a faixa escura com a frase-chave
       * marcada, em vez da serifa sobre creme da notícia.
       *
       * A diferença é deliberada, e substitui a regra anterior de capa única.
       * Notícia do dia e material de referência são dois produtos no mesmo
       * feed: quando as duas capas eram iguais, o leitor só descobria qual era
       * qual depois de ler. O que continua igual é tudo o que identifica a
       * marca: colchetes de corte, arroba, tipografia e paleta.
       */
      entradas.push({
        headline: copy.headline,
        eixo: opcoes.eixo,
        ...(opcoes.chapeu ? { chapeu: opcoes.chapeu } : {}),
        asset: opcoes.asset,
        // A bolha vale para a CAPA. Os slides de miolo usam a mesma gramática
        // sem ela: um círculo repetido em cinco telas vira moldura, não ênfase.
        assetSecundario: opcoes.assetSecundario ?? null,
        posicaoDaBolha: opcoes.posicaoDaBolha,
        rostosDaBolha: opcoes.rostosDaBolha,
        motivoSemFoto: opcoes.motivoSemFoto,
        posicao,
        total,
        affordance: "discreta",
        estiloDaCapa: "carrossel",
        destaque: copy.destaque ?? "",
        molduraDiscreta: true,
        gramatica: opcoes.gramatica,
        corpo: opcoes.corpo,
      });
      return;
    }

    if (papel.tipo === "cta" && papeis.some(ehPassoDaNoticia)) {
      /*
       * O fechamento da NOTÍCIA convida a assinar a newsletter (06/10/2026).
       *
       * É a regra "o CTA do Instagram oferece a NEWSLETTER" levada à arte. O
       * texto do convite é da marca e mora no desenho; o que vem daqui é só a
       * palavra do comentário, quando há automação escutando. Sem ela, o slide
       * convida do mesmo jeito, só sem a linha de como pedir o link.
       *
       * ATUALIZADO em 09/11/2026: o convite é para seguir o perfil, e o fundo
       * é a foto da CAPA desfocada (desenho aprovado pelo dono). A foto entra
       * por `asset`, como nos outros slides, e passa pelo mesmo download; se
       * não baixar, o slide sai no fundo preto, sem buraco.
       */
      const slide = slideVazio(posicao, "cta", VARIANTE_DO_CONVITE);
      slide.cta_text = copy.cta;
      slide.highlight_text = palavraDoCta(copy.cta);
      entradas.push({
        headline: copy.headline,
        asset: opcoes.asset ?? null,
        slidePronto: slide,
        posicao,
        total,
        affordance: "discreta",
        molduraDiscreta: true,
      });
      return;
    }

    if (papel.tipo === "cta") {
      const slide = slideVazio(posicao, "cta", VARIANTE_POR_TIPO.cta);
      /*
       * O título do fechamento é sempre texto ANCORADO.
       *
       * `copy.destaque` só entra se for um trecho literal da manchete, que é o
       * que a guarda ancorou: trecho de texto ancorado está ancorado. Sem isso,
       * um destaque com número inventado ia impresso no último slide sem
       * nenhuma conferência, e era o caso em três de cada quatro posts, porque
       * o slide de fechamento existe sempre que há CTA.
       *
       * Quando o destaque não serve, a manchete inteira serve, e a peça sai com
       * um título mais longo em vez de um título não conferido.
       *
       * O texto do CTA é o `copy.cta`, que veio de `ctaDaPosicao` com a keyword
       * canônica: sem automação escutando, este slide não existe, porque
       * `papeisPara` não o inclui.
       */
      slide.title = destaqueEhTrechoDaManchete(copy.destaque, copy.headline)
        ? copy.destaque || copy.headline
        : copy.headline;
      slide.cta_text = copy.cta;
      slide.highlight_text = palavraDoCta(copy.cta);
      entradas.push({
        headline: copy.headline,
        asset: null,
        slidePronto: slide,
        posicao,
        total,
        affordance: "discreta",
        molduraDiscreta: true,
      });
      return;
    }

    const indiceNoModelo = doModelo.indexOf(papel);
    const texto = copy.slides[indiceNoModelo];
    if (!texto) return;

    const passoDaNoticia = ehPassoDaNoticia(papel);
    const posicaoDaBolhaDoMiolo = opcoes.posicoesDasBolhasDoMiolo?.[indiceNoModelo] ?? null;
    const rostosDaBolhaDoMiolo = opcoes.rostosDasBolhasDoMiolo?.[indiceNoModelo] ?? null;
    entradas.push({
      headline: copy.headline,
      asset: opcoes.fotosDoMiolo?.[indiceNoModelo] ?? null,
      assetSecundario: opcoes.bolhasDoMiolo?.[indiceNoModelo] ?? null,
      ...(posicaoDaBolhaDoMiolo ? { posicaoDaBolha: posicaoDaBolhaDoMiolo } : {}),
      ...(rostosDaBolhaDoMiolo ? { rostosDaBolha: rostosDaBolhaDoMiolo } : {}),
      slidePronto: slideDoPapel(papel, texto, posicao, opcoes.eixo, opcoes.chapeu),
      // O slide de notícia não sai sem foto (06/10/2026).
      ...(passoDaNoticia ? { exigeFoto: true } : {}),
      posicao,
      total,
      /*
       * Paginação sim, convite escrito não.
       *
       * O chrome de `noticia` é o editorial, e o rodapé dele escreve
       * "SWIPE" com seta em toda peça de mais de um slide. Na peça única
       * isso nunca apareceu porque `total` é 1; no primeiro carrossel
       * desenhado apareceu em todos os slides.
       */
      affordance: "discreta",
      molduraDiscreta: true,
    });
  });

  return { entradas, papeis };
}

/**
 * A palavra que a pessoa comenta, extraída do CTA já montado.
 *
 * Extrair em vez de receber é de propósito: a keyword chega aqui dentro de uma
 * frase que `ctaDaPosicao` montou, e passá-la por fora abriria a porta para o
 * slide imprimir uma palavra e a legenda pedir outra. Se o padrão não casar, o
 * slide sai sem a palavra em destaque, o que é feio e honesto; imprimir um
 * palpite seria pedir para comentar algo que o listener não escuta.
 */
export function palavraDoCta(cta: string): string {
  const m = /\bcomente\s+([A-Z][A-Z0-9]{1,19})\b/i.exec(cta ?? "");
  return m ? m[1].toUpperCase() : "";
}
