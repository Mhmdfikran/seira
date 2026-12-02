import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MACHINE_MINTER } from "../bot-api-host.ts";
import { BotApiManager } from "../bot-api.ts";
import { startTeamRoster, TEAM_ROSTER_EVERY_MS } from "../cloud-team-roster.ts";
import { createTeamPeople } from "../team-people.ts";
import { KEY_MAKER_WORD_MS, keyMakerAddresses, keyMakerMay, keyMakerRoster, type KeyMakerPerson } from "./key-maker.ts";

const NOW = Date.UTC(2026, 11, 3, 9);
const keyOf = (email: string) => `p_${email.split("@")[0]}`;
const OLIVE: KeyMakerPerson = { email: "olive@acme.test", role: "owner", lastSeenAt: NOW };
const ALI: KeyMakerPerson = { email: "ali@acme.test", role: "admin", lastSeenAt: NOW };
const ADA: KeyMakerPerson = { email: "ada@acme.test", role: "member", lastSeenAt: NOW };

function check(people: readonly KeyMakerPerson[] | null | (() => never), options: { team?: boolean; edits?: Record<string, string[]>; now?: number } = {}) {
  const edits = options.edits ?? { "ada@acme.test": ["scout"] };
  return keyMakerMay({ team: options.team ?? true, keyOf, people: typeof people === "function" ? people : () => people,
    memberEdits: (email, botId) => edits[email]?.includes(botId) ?? false, now: () => options.now ?? NOW });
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
    const may = keyMakerMay({ team: true, keyOf, people: () => [ADA], memberEdits: () => { throw new Error("broken"); }, now: () => NOW });
    expect(may("scout", "p_ada")).toBe(false);
  });

  it("refuses a maker whose last word from the Admin is older than a day, until the Admin answers again", () => {
    expect(check([OLIVE], { now: NOW + KEY_MAKER_WORD_MS })("scout", "p_olive")).toBe(true);
    expect(check([OLIVE], { now: NOW + KEY_MAKER_WORD_MS + 1 })("scout", "p_olive")).toBe(false);
    expect(check([{ ...OLIVE, lastSeenAt: NOW + KEY_MAKER_WORD_MS }], { now: NOW + KEY_MAKER_WORD_MS + 1 })("scout", "p_olive")).toBe(true);
  });

  it("names for the roster check each maker of a key that still works, never one who left or made no key", () => {
    expect(keyMakerAddresses([OLIVE, ALI, { ...ADA, leftAt: 1 }], keyOf, ["p_ali", "p_ada", "p_mallory"])).toEqual(["ali@acme.test"]);
  });
});

describe("a key maker's authority over time, with no session", () => {
  let dir = "", clock = NOW;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "seira-key-maker-")); clock = NOW; });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  /** The server's wiring: the team directory, the keys, the roster check with no session to ask about, and the check at each call. */
  function team(roster: Record<string, string | null>) {
    const people = createTeamPeople(dir, () => clock), keys = new BotApiManager({ file: join(dir, "bot-api.json"), now: () => clock });
    const asked: string[][] = [];
    let down = false;
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      if (down) throw new TypeError("fetch failed");
      const emails = (JSON.parse(String(init.body)) as { emails: string[] }).emails;
      asked.push(emails);
      return Response.json({ members: Object.fromEntries(emails.map((email) => [email, roster[email] ?? null])) });
    }) as unknown as typeof fetch;
    const check = startTeamRoster({ machineId: "cm-home", adminOrigin: "https://cloud.example.test", secret: "s".repeat(43), fetchImpl, now: () => clock, setTimer: () => ({}), clearTimer: () => {},
      sessions: { membersToVouch: () => [], vouchMember: () => {}, revokeMember: () => 0 },
      ...keyMakerRoster({ people, keyOf, keys, left: (email) => people.left(email) }) }).check;
    const may = keyMakerMay({ team: true, keyOf, people: () => people.everyone(), memberEdits: (email, botId) => email === ADA.email && botId === "scout", now: () => clock });
    return { people, keys, check, may, asked, setDown: (value: boolean) => { down = value; } };
  }

  it("follows a role change the Admin reports for a maker who has no session", async () => {
    const roster: Record<string, string | null> = { [ALI.email]: "admin" };
    const { people, keys, check, may, asked } = team(roster);
    people.seen(ALI.email, "admin");
    const { key } = keys.enable("ledger", keyOf(ALI.email));
    expect(may("ledger", keyOf(ALI.email))).toBe(true);
    roster[ALI.email] = "member";
    clock += TEAM_ROSTER_EVERY_MS;
    await check();
    expect(asked).toEqual([[ALI.email]]);
    expect(people.everyone().find((one) => one.email === ALI.email)?.role).toBe("member");
    expect(may("ledger", keyOf(ALI.email)), "a member who may not edit the bot").toBe(false);
    expect(keys.authorize("ledger", key), "the key stays, so a grant later can bring it back").toBe(true);
  });

  it("records a removal the Admin reports, and switches off the keys the person made", async () => {
    const { people, keys, check, may } = team({});
    people.seen(ADA.email, "member");
    const { key } = keys.enable("scout", keyOf(ADA.email));
    expect(may("scout", keyOf(ADA.email))).toBe(true);
    clock += TEAM_ROSTER_EVERY_MS;
    await check();
    expect(people.gone(ADA.email)).toBe(true);
    expect(keys.authorize("scout", key)).toBe(false);
    expect(may("scout", keyOf(ADA.email))).toBe(false);
    expect(createTeamPeople(dir).gone(ADA.email), "kept across a restart").toBe(true);
  });

  it("keeps a key while the Admin answers, stops it after a day without an answer, and starts it at the next answer", async () => {
    const { people, keys, check, may, setDown } = team({ [OLIVE.email]: "owner" });
    people.seen(OLIVE.email, "owner");
    keys.enable("ledger", keyOf(OLIVE.email));
    for (let hour = 1; hour <= 30; hour += 1) { clock += 60 * 60_000; await check(); }
    expect(may("ledger", keyOf(OLIVE.email))).toBe(true);
    setDown(true);
    clock += KEY_MAKER_WORD_MS + 1;
    await check();
    expect(may("ledger", keyOf(OLIVE.email))).toBe(false);
    setDown(false);
    await check();
    expect(may("ledger", keyOf(OLIVE.email))).toBe(true);
  });
});
