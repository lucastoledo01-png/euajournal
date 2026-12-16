import { expect, it } from "vitest";
import { linhaDeCredito } from "./legenda-final";

it("a etiqueta da Reuters sai, e o fotógrafo não se repete (16/12/2026)", () => {
  expect(
    linhaDeCredito([{ attribution: "REUTERS/Brendan McDermid" }, { attribution: "REUTERS/Jeenah Moon/File Photo" }, { attribution: "REUTERS/Brendan McDermid        TPX IMAGES OF THE DAY" }] as never),
  ).toBe("Fotos: Brendan McDermid e Jeenah Moon");
});
