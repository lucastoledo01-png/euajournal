"use client";

import { useState } from "react";

/**
 * A foto que preenche a caixa, e o desfoque só como último recurso (04/12/2026).
 *
 * Desde 14/10 (capa da matéria) e 05/11 (manchete da home) TODA foto ia
 * inteira sobre a cópia dela desfocada, para não cortar a cabeça do retrato
 * vertical. Só que a foto do banco da Reuters é 3:2, e a faixa desfocada dos
 * lados aparecia até onde a foto cabia. A regra do dono: a foto encaixa; o
 * desfoque fica para a vertical e a quadrada.
 *
 * O formato só se sabe quando o arquivo chega, então a foto entra preenchendo
 * e, se a medida disser que ela é em pé (largura menor que 1,3 vez a altura),
 * passa a ir inteira com o fundo desfocado.
 */
export const PROPORCAO_QUE_PREENCHE = 1.3;

export function ehFotoQuePreenche(largura: number, altura: number): boolean {
  if (!largura || !altura) return true;
  return largura / altura >= PROPORCAO_QUE_PREENCHE;
}

type Props = {
  imgProps: React.ImgHTMLAttributes<HTMLImageElement>;
  /** As classes da foto preenchendo (o preenchimento da caixa, o ponto do recorte, o efeito de passar o mouse). */
  classePreenchendo: string;
  /** As classes do fundo desfocado. */
  classeDoFundo: string;
};

export function FotoQueEncaixa({ imgProps, classePreenchendo, classeDoFundo }: Props) {
  const [emPe, setEmPe] = useState(false);
  const medir = (img: HTMLImageElement | null) => {
    if (img && img.complete && img.naturalWidth) setEmPe(!ehFotoQuePreenche(img.naturalWidth, img.naturalHeight));
  };
  return (
    <>
      {emPe ? (
        <div className="absolute inset-0 overflow-hidden bg-[#18181B]" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
          <img {...imgProps} alt="" className={classeDoFundo} />
        </div>
      ) : null}
      {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
      <img
        {...imgProps}
        ref={medir}
        onLoad={(e) => setEmPe(!ehFotoQuePreenche(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight))}
        className={emPe ? "absolute inset-0 h-full w-full object-contain" : classePreenchendo}
      />
    </>
  );
}
