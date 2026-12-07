export type PageviewInput = {
  path?: unknown;
  referrer?: unknown;
};

export type SignupInput = {
  email?: unknown;
  source?: unknown;
  nome?: unknown;
  telefone?: unknown;
};

/**
 * O telefone como a pessoa digitou, reduzido a dígitos com o "+" do DDI
 * (07/12/2026). Sem DDI, é número do Brasil: entra o 55. Fora de 10 a 15
 * dígitos não é telefone, e o campo fica vazio em vez de gravar lixo.
 */
export function normalizarTelefone(valor: unknown): string {
  if (typeof valor !== "string") return "";
  const comMais = valor.trim().startsWith("+");
  let digitos = valor.replace(/\D/g, "");
  if (!comMais && (digitos.length === 10 || digitos.length === 11)) digitos = `55${digitos}`;
  if (digitos.length < 10 || digitos.length > 15) return "";
  return `+${digitos}`;
}

export function normalizePageview(input: PageviewInput) {
  if (typeof input.path !== "string" || !input.path.startsWith("/") || input.path.startsWith("//")) {
    throw new Error("path invalido");
  }

  return {
    path: input.path.slice(0, 300),
    referrer: typeof input.referrer === "string" ? input.referrer.slice(0, 500) : null,
  };
}

export function normalizeSignupEvent(input: SignupInput) {
  if (typeof input.email !== "string" || !input.email.includes("@")) {
    throw new Error("email invalido");
  }

  const nome = typeof input.nome === "string" ? input.nome.replace(/\s+/g, " ").trim().slice(0, 120) : "";
  const telefone = normalizarTelefone(input.telefone);
  return {
    email: input.email.trim().toLowerCase().slice(0, 320),
    source: typeof input.source === "string" ? input.source.slice(0, 80) : "site",
    ...(nome ? { nome } : {}),
    ...(telefone ? { telefone } : {}),
  };
}
