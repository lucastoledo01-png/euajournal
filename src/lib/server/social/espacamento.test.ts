import { describe, expect, it } from "vitest";
import { horarioSemColar, foraDaMadrugada } from "./espacamento";

const t = (iso: string) => Date.parse(iso);
const min = 60_000;

describe("horarioSemColar", () => {
  it("horário planejado livre fica como está", () => {
    expect(horarioSemColar({ planejadoMs: t("2026-11-10T21:07:00Z"), agoraMs: t("2026-11-10T19:00:00Z"), ocupadosMs: [t("2026-11-10T17:45:00Z")] })).toBe(
      t("2026-11-10T21:07:00Z"),
    );
  });

  it("dois Reels aprovados para as 18:07 de 10/11: o segundo sai 45 minutos depois", () => {
    expect(horarioSemColar({ planejadoMs: t("2026-11-10T21:07:00Z"), agoraMs: t("2026-11-10T19:09:00Z"), ocupadosMs: [t("2026-11-10T21:07:00Z")] })).toBe(
      t("2026-11-10T21:07:00Z") + 45 * min,
    );
  });

  it("aprovado atrasado às 23:04 de 09/11, com outro às 23:15: sai depois do outro, nunca colado", () => {
    const r = horarioSemColar({
      planejadoMs: t("2026-11-09T22:00:00Z"),
      agoraMs: t("2026-11-09T23:04:00Z"),
      ocupadosMs: [t("2026-11-09T22:30:00Z"), t("2026-11-09T23:15:00Z"), t("2026-11-09T23:45:00Z")],
    });
    for (const o of [t("2026-11-09T22:30:00Z"), t("2026-11-09T23:15:00Z"), t("2026-11-09T23:45:00Z")]) {
      expect(Math.abs(r - o)).toBeGreaterThanOrEqual(45 * min);
    }
    expect(r).toBe(t("2026-11-09T23:45:00Z") + 45 * min);
  });

  it("aprovado atrasado sem ninguém por perto sai agora", () => {
    expect(horarioSemColar({ planejadoMs: t("2026-11-09T11:00:00Z"), agoraMs: t("2026-11-09T13:15:00Z"), ocupadosMs: [t("2026-11-09T14:22:00Z")] })).toBe(
      t("2026-11-09T13:15:00Z"),
    );
  });

  it("sem horário planejado, vale agora com a mesma régua", () => {
    expect(horarioSemColar({ planejadoMs: null, agoraMs: t("2026-11-10T12:00:00Z"), ocupadosMs: [t("2026-11-10T12:10:00Z")] })).toBe(
      t("2026-11-10T12:55:00Z"),
    );
  });

  it("08/12: aprovado às 09:00 com o horário vencido não toma a vaga planejada dos outros", () => {
    // Horários em UTC; Brasília é 3 horas a menos. Planejados de 45 em 45 a partir das 13:45.
    const reservados = [0, 1, 2, 3, 4, 5].map((n) => t("2026-12-08T13:45:00Z") + n * 45 * min);
    const r = horarioSemColar({
      planejadoMs: t("2026-12-08T09:15:00Z"),
      agoraMs: t("2026-12-08T12:00:00Z"),
      ocupadosMs: [t("2026-12-08T12:00:00Z")],
      reservadosMs: reservados,
    });
    for (const o of [t("2026-12-08T12:00:00Z"), ...reservados]) expect(Math.abs(r - o)).toBeGreaterThanOrEqual(45 * min);
    expect(r).toBe(t("2026-12-08T12:45:00Z"));
  });

  it("sem intervalo livre no dia, o atrasado vai para depois do último planejado", () => {
    const reservados = [0, 1, 2].map((n) => t("2026-12-08T12:30:00Z") + n * 45 * min);
    const r = horarioSemColar({ planejadoMs: t("2026-12-08T09:15:00Z"), agoraMs: t("2026-12-08T12:00:00Z"), ocupadosMs: [], reservadosMs: reservados });
    expect(r).toBe(reservados[2] + 45 * min);
  });

  it("o post no horário planejado não é empurrado pelos reservados", () => {
    const r = horarioSemColar({
      planejadoMs: t("2026-12-08T15:00:00Z"),
      agoraMs: t("2026-12-08T12:00:00Z"),
      ocupadosMs: [],
      reservadosMs: [t("2026-12-08T15:10:00Z")],
    });
    expect(r).toBe(t("2026-12-08T15:00:00Z"));
  });

  it("08/12: liberado pelo relógio segundos depois do horário, sai no horário e não vai para o fim do dia", () => {
    const reservados = [0, 1, 2, 3].map((n) => t("2026-12-08T16:45:00Z") + n * 45 * min);
    const r = horarioSemColar({
      planejadoMs: t("2026-12-08T14:30:00Z"),
      agoraMs: t("2026-12-08T14:30:20Z"),
      ocupadosMs: [t("2026-12-08T13:45:00Z")],
      reservadosMs: reservados,
    });
    expect(r).toBe(t("2026-12-08T14:30:20Z"));
  });

  it("atrasado mais que a tolerância continua procurando intervalo livre", () => {
    const r = horarioSemColar({
      planejadoMs: t("2026-12-08T14:30:00Z"),
      agoraMs: t("2026-12-08T14:45:00Z"),
      ocupadosMs: [],
      reservadosMs: [t("2026-12-08T15:00:00Z")],
    });
    expect(r).toBe(t("2026-12-08T15:45:00Z"));
  });
});

describe("nunca de madrugada (09/12/2026)", () => {
  const brasilia = (iso: string) => Date.parse(`${iso}-03:00`);
  it("o horário entre 22:30 e 06:15 vai para 06:15 da manhã seguinte", () => {
    expect(foraDaMadrugada(brasilia("2026-12-09T23:10:00"))).toBe(brasilia("2026-12-10T06:15:00"));
    expect(foraDaMadrugada(brasilia("2026-12-10T02:00:00"))).toBe(brasilia("2026-12-10T06:15:00"));
    expect(foraDaMadrugada(brasilia("2026-12-09T22:30:00"))).toBe(brasilia("2026-12-09T22:30:00"));
    expect(foraDaMadrugada(brasilia("2026-12-09T06:15:00"))).toBe(brasilia("2026-12-09T06:15:00"));
    expect(foraDaMadrugada(brasilia("2026-12-09T14:00:00"))).toBe(brasilia("2026-12-09T14:00:00"));
  });
  it("aprovado à 01:00 com o horário vencido, sai às 06:15, depois dos posts já marcados ali", () => {
    const t = horarioSemColar({
      planejadoMs: brasilia("2026-12-09T21:15:00"),
      agoraMs: brasilia("2026-12-10T01:00:00"),
      ocupadosMs: [brasilia("2026-12-10T06:15:00")],
    });
    expect(t).toBe(brasilia("2026-12-10T07:00:00"));
  });
  it("empurrado pelo espaçamento para depois das 22:30, vai para a manhã", () => {
    const t = horarioSemColar({
      planejadoMs: brasilia("2026-12-09T22:00:00"),
      agoraMs: brasilia("2026-12-09T21:00:00"),
      ocupadosMs: [brasilia("2026-12-09T22:00:00")],
    });
    expect(t).toBe(brasilia("2026-12-10T06:15:00"));
  });
});
