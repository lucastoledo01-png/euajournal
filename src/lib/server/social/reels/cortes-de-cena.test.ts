import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cortesDeCena } from "./corte";

function temFfmpeg(): boolean {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe.skipIf(!temFfmpeg())("cortesDeCena", () => {
  it("acha a troca de cena num vídeo de verdade (o showinfo sai no stderr)", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "cenas-"));
    try {
      const arquivo = path.join(dir, "v.mp4");
      execFileSync("ffmpeg", [
        "-v", "error", "-y",
        "-f", "lavfi", "-i", "color=c=red:s=160x90:d=2:r=10",
        "-f", "lavfi", "-i", "color=c=blue:s=160x90:d=2:r=10",
        "-filter_complex", "[0:v][1:v]concat=n=2:v=1[v]", "-map", "[v]", arquivo,
      ]);
      const cortes = cortesDeCena(arquivo);
      expect(cortes).toHaveLength(1);
      expect(cortes[0]).toBeCloseTo(2, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

import { tetoDeBitrate } from "./baixar";

describe("tetoDeBitrate", () => {
  it("vídeo curto fica com 4 Mbps, o de 240 s cabe em 45 MB", () => {
    expect(tetoDeBitrate(56)).toEqual(["-maxrate", "4000k", "-bufsize", "8000k"]);
    const [, kbps] = tetoDeBitrate(240);
    expect(((parseInt(kbps) + 160) * 240) / 8 / 1000).toBeLessThanOrEqual(45);
  });
});
