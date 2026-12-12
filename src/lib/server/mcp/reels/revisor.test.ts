import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Project } from "@/lib/server/projects";
import { tarefasEmMemoria } from "../tarefas-store";
import {
  abrirRevisaoDoReel,
  entregarRevisaoDoReel,
  julgarRevisaoDoReel,
  type MaterialDaRevisaoDoReel,
  type RevisaoDoReel,
} from "./revisor";

const projeto = (modo?: string) => ({ id: "p1", slug: "desbuguei", settings: modo ? { capacidades: { revisor_de_video: modo } } : {} }) as unknown as Project;

const MATERIAL: MaterialDaRevisaoDoReel = {
  candidatoId: "c1",
  postId: "post1",
  manchete: "TRUMP DIZ QUE WARSH NÃO QUER ENFRENTAR O CONSELHO DO FED",
  folhaFinalUrl: "https://x/folha.jpg",
  rosto: { x: 150, y: 60, largura: 370, altura: 410 },
  borrar: [],
};

const LIMPO: RevisaoDoReel = {
  rosto: { aparece: true, cabeca_inteira: true, centralizado: true, onde: "" },
  terceiro: { visivel: false, o_que: [] },
  leitura: { manchete_limpa: true, legenda_limpa: true },
  observacao: "",
};

function clienteQueAnota() {
  const eventos: Array<Record<string, unknown>> = [];
  const client = {
    from: () => ({
      insert: async (linha: Record<string, unknown>) => {
        eventos.push(linha);
        return { error: null };
      },
    }),
  } as unknown as SupabaseClient;
  return { client, eventos };
}

describe("o revisor do Reel pronto (12/12/2026)", () => {
  it("o Reel limpo passa sem falha", () => {
    expect(julgarRevisaoDoReel(LIMPO, {})).toEqual([]);
  });

  it("o Reel do Trump de 11/12 seria barrado: cabeça no alto e legenda em inglês atrás da nossa", () => {
    const falhas = julgarRevisaoDoReel(
      {
        ...LIMPO,
        rosto: { aparece: true, cabeca_inteira: true, centralizado: false, onde: "quadros 1 a 6: a cabeça colada no alto" },
        terceiro: { visivel: true, o_que: ["quadro 2, embaixo: legenda em inglês", "quadro 1: manchete da Reuters"] },
        leitura: { manchete_limpa: false, legenda_limpa: false },
      },
      {},
    );
    expect(falhas.join(" ")).toContain("[ENQUADRAMENTO]");
    expect(falhas.join(" ")).toContain("legenda em inglês");
    expect(falhas.filter((f) => f.startsWith("[LEITURA]"))).toHaveLength(2);
  });

  it("no narrado, ninguém falar para a câmera não é falha", () => {
    const semRosto = { ...LIMPO, rosto: { aparece: false, cabeca_inteira: false, centralizado: false, onde: "" } };
    expect(julgarRevisaoDoReel(semRosto, { narrado: true })).toEqual([]);
    expect(julgarRevisaoDoReel(semRosto, { narrado: false })[0]).toContain("ninguém aparece");
  });

  it("desligado não abre tarefa; em ensaio abre uma por versão do Reel", async () => {
    const tarefas = tarefasEmMemoria();
    expect(await abrirRevisaoDoReel(projeto(), "2026-12-12", MATERIAL, tarefas)).toBeNull();
    const t = await abrirRevisaoDoReel(projeto("dry_run"), "2026-12-12", MATERIAL, tarefas);
    expect(t?.tipo).toBe("revisar_reel");
    expect(t?.chave).toBe("c1#revisor#post1");
    expect(JSON.stringify(t?.instrucao)).toContain('ver_reel(\\"c1\\")');
  });

  it("a entrega grava o veredito no banco e, em ensaio, não segura nada", async () => {
    const tarefas = tarefasEmMemoria();
    const t = (await abrirRevisaoDoReel(projeto("dry_run"), "2026-12-12", MATERIAL, tarefas))!;
    const { client, eventos } = clienteQueAnota();
    const r = await entregarRevisaoDoReel(
      projeto("dry_run"),
      t,
      { ...LIMPO, terceiro: { visivel: true, o_que: ["quadro 1: data da Reuters"] } },
      "claude",
      client,
      tarefas,
    );
    expect(r.desfecho).toBe("revisado");
    expect(r.aprovado).toBe(false);
    expect(String(r.nota)).toContain("ensaio");
    expect(eventos).toHaveLength(1);
    expect(eventos[0].event_type).toBe("revisor_de_video");
    expect((eventos[0].payload as { pedido: { rosto: unknown } }).pedido.rosto).toEqual(MATERIAL.rosto);
  });

  it("resposta fora do esquema volta para reparo e não grava evento", async () => {
    const tarefas = tarefasEmMemoria();
    const t = (await abrirRevisaoDoReel(projeto("dry_run"), "2026-12-12", MATERIAL, tarefas))!;
    const { client, eventos } = clienteQueAnota();
    const r = await entregarRevisaoDoReel(projeto("dry_run"), t, { rosto: "ok" }, "claude", client, tarefas);
    expect(r.desfecho).toBe("reparar");
    expect(eventos).toHaveLength(0);
  });
});
