import { describe, expect, it, vi } from "vitest";

const calls = vi.hoisted(() => [] as Array<{ path: string; init?: { method?: string; body?: string } }>);
vi.mock("@/state/api", () => ({
  api: async (path: string, init?: { method?: string; body?: string }) => {
    calls.push({ path, init });
    return { id: "p1", code: "ABC-123", expiresAt: 1, url: null, inviteUrl: null, hint: null, person: "bob@acme.test" };
  },
}));
const { canGetPersonCode, personCodeErrorKey, requestPersonCode, serverGivesPersonCodes } = await import("./person-code");

const refusal = (code: string) => Object.assign(new Error("refused"), { status: 403, body: { code } });

describe("person code", () => {
  it("asks for a code for one address", async () => {
    const offer = await requestPersonCode("bob@acme.test");
    expect(offer.code).toBe("ABC-123");
    expect(calls[0]).toEqual({ path: "/api/auth/pairing", init: { method: "POST", body: JSON.stringify({ person: "bob@acme.test" }) } });
  });

  it("names each refusal in plain words", () => {
    expect(personCodeErrorKey(refusal("person_signed_in"))).toBe("personCode.signedIn");
    expect(personCodeErrorKey(refusal("person_not_listed"))).toBe("personCode.notListed");
    for (const code of ["person_invalid", "person_scope", "person_unavailable", "other"]) expect(personCodeErrorKey(refusal(code))).toBe("personCode.failed");
    expect(personCodeErrorKey(new Error("x"))).toBe("personCode.failed");
    expect(personCodeErrorKey(null)).toBe("personCode.failed");
  });

  const row = { isDomain: false, devices: 0 };
  it("offers a code only for a listed address with no device", () => {
    expect(canGetPersonCode(row, {})).toBe(true);
    expect(canGetPersonCode({ ...row, isDomain: true }, {})).toBe(false);
    expect(canGetPersonCode({ ...row, via: "@acme.test" }, {})).toBe(false);
    expect(canGetPersonCode({ ...row, devices: 1 }, {})).toBe(false);
  });

  it("offers no code where the server does not manage its own people", () => {
    expect(serverGivesPersonCodes({ membership: { authority: "local", pairingCodes: true } })).toBe(true);
    expect(serverGivesPersonCodes({ cloudHome: true })).toBe(false);
    expect(serverGivesPersonCodes({ membership: { authority: "portal", pairingCodes: true } })).toBe(false);
    expect(serverGivesPersonCodes({ membership: { authority: "local", pairingCodes: false } })).toBe(false);
    expect(canGetPersonCode(row, { cloudHome: true })).toBe(false);
  });
});
