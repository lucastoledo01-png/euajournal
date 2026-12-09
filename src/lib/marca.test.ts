
describe("logotipo de Natal do portal (09/12/2026)", () => {
  it("vale até 25/12 em Brasília e volta ao de sempre no dia 26", async () => {
    const { logoDoPortal, logoDoSite, LOGO_DE_NATAL } = await import("./marca");
    expect(logoDoPortal(false, new Date("2026-12-25T23:59:00-03:00"))).toBe(LOGO_DE_NATAL.claro);
    expect(logoDoPortal(true, new Date("2026-12-10T12:00:00-03:00"))).toBe(LOGO_DE_NATAL.escuro);
    expect(logoDoPortal(false, new Date("2026-12-26T00:00:00-03:00"))).toBe(logoDoSite(false));
    expect(logoDoPortal(true, new Date("2027-01-02T00:00:00-03:00"))).toBe(logoDoSite(true));
  });
});
