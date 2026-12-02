import { describe, expect, it } from "vitest";

import { MACHINE_MINTER } from "../bot-api-host.ts";
import { keyMakerMay, type KeyMakerPerson } from "./key-maker.ts";

const keyOf = (email: string) => `p_${email.split("@")[0]}`;
const OLIVE: KeyMakerPerson = { email: "olive@acme.test", role: "owner" };
const ALI: KeyMakerPerson = { email: "ali@acme.test", role: "admin" };
const ADA: KeyMakerPerson = { email: "ada@acme.test", role: "member" };

function check(people: readonly KeyMakerPerson[] | null | (() => never), options: { team?: boolean; edits?: Record<string, string[]> } = {}) {
  const edits = options.edits ?? { "ada@acme.test": ["scout"] };
  return keyMakerMay({ team: options.team ?? true, keyOf, people: typeof people === "function" ? people : () => people,
    memberEdits: (email, botId) => edits[email]?.includes(botId) ?? false });
}

describe("the maker of a Bot API key on a Team Cloud", () => {
  it("changes nothing off a team", () => {
    expect(check(null, { team: false })("scout", undefined)).toBe(true);
    expect(check(null, { team: false })("scout", "p_nobody")).toBe(true);
  });

  it("keeps a key made from the machine itself", () => {
    expect(check([])("scout", MACHINE_MINTER)).toBe(true);
  });

  it("refuses a key with no maker", () => {
    expect(check([OLIVE, ADA])("scout", undefined)).toBe(false);
  });

  it("refuses a maker the team directory does not name, even with a live session elsewhere", () => {
    expect(check([OLIVE, ADA])("scout", "p_mallory")).toBe(false);
  });

  it("refuses a maker who left", () => {
    expect(check([OLIVE, { ...ADA, leftAt: 1 }])("scout", "p_ada")).toBe(false);
    expect(check([{ ...ALI, leftAt: 1 }])("scout", "p_ali")).toBe(false);
  });

  it("keeps the keys of the Owner and an Admin for every bot", () => {
    expect(check([OLIVE, ALI])("ledger", "p_olive")).toBe(true);
    expect(check([OLIVE, ALI])("ledger", "p_ali")).toBe(true);
  });

  it("keeps a member's key only for a bot they may edit now", () => {
    expect(check([ADA])("scout", "p_ada")).toBe(true);
    expect(check([ADA])("ledger", "p_ada")).toBe(false);
  });

  it("follows the role the directory holds now: a demoted Admin keeps only the bots they may edit", () => {
    const demoted = { ...ALI, role: "member" as const };
    expect(check([demoted], { edits: {} })("ledger", "p_ali")).toBe(false);
    expect(check([demoted], { edits: { "ali@acme.test": ["ledger"] } })("ledger", "p_ali")).toBe(true);
  });

  it("refuses every maker when there is no directory or it cannot be read", () => {
    expect(check(null)("scout", "p_olive")).toBe(false);
    expect(check(() => { throw new Error("unreadable"); })("scout", "p_olive")).toBe(false);
  });

  it("refuses when the edit check fails", () => {
    const may = keyMakerMay({ team: true, keyOf, people: () => [ADA], memberEdits: () => { throw new Error("broken"); } });
    expect(may("scout", "p_ada")).toBe(false);
  });
});
