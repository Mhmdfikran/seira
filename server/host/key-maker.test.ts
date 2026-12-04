import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { MACHINE_MINTER } from "../bot-api-host.ts";
import { BotApiManager } from "../bot-api.ts";
import { startTeamRoster, TEAM_ROSTER_EVERY_MS } from "../cloud-team-roster.ts";
import { SessionRegistry } from "../sessions.ts";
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

  it("refuses a maker the Admin said is not in the team, while the directory still names them", () => {
    const may = keyMakerMay({ team: true, keyOf, people: () => [OLIVE, ADA], memberEdits: () => true, now: () => NOW, refused: (mintedBy) => mintedBy === keyOf(ADA.email) });
    expect(may("scout", keyOf(ADA.email))).toBe(false);
    expect(may("scout", keyOf(OLIVE.email))).toBe(true);
  });

  it("holds a removal in memory until the directory and the keys are both written, and runs every step", () => {
    const revoked: string[] = [], seen: string[] = [], logs: string[] = [];
    let leftFails = true, revokeFails = true;
    const word = keyMakerRoster({ people: { seen: (email) => { seen.push(email); }, everyone: () => [] }, keyOf,
      keys: { makers: () => [], revokeMintedBy: (person) => { revoked.push(person); if (revokeFails) throw new Error("keys not written"); } },
      left: () => !leftFails, log: (line) => logs.push(line) });
    expect(() => word.notInTeam(ADA.email)).toThrow("the team directory could not be saved");
    expect(revoked, "the keys are still switched off after the directory fails").toEqual([keyOf(ADA.email)]);
    expect(word.refused(keyOf(ADA.email))).toBe(true);
    expect(word.keyMakers(), "the roster check asks the Admin about it again").toEqual([ADA.email]);
    leftFails = false;
    word.leave(ADA.email);
    expect(logs, "a member-left notice never throws").toHaveLength(1);
    expect(word.refused(keyOf(ADA.email))).toBe(true);
    revokeFails = false;
    word.notInTeam(ADA.email);
    expect([word.refused(keyOf(ADA.email)), word.keyMakers()], "written: the directory says it now").toEqual([false, []]);
    leftFails = true;
    expect(() => word.notInTeam(ALI.email)).toThrow();
    word.vouched(ALI.email, "admin");
    expect([word.refused(keyOf(ALI.email)), word.keyMakers()], "the Admin names them in the team again").toEqual([false, []]);
    expect(seen).toEqual([ALI.email]);
  });

  it("refuses every maker after a stop that was not clean, or when that cannot be told, until the Admin names them", () => {
    const dir = mkdtempSync(join(tmpdir(), "seira-key-maker-marker-"));
    try {
      const word = (marker: string) => keyMakerRoster({ people: { seen: () => {}, everyone: () => [] }, keyOf, keys: { makers: () => [], revokeMintedBy: () => [] }, left: () => true, marker });
      const marker = join(dir, "team-people.json.open");
      const clean = word(marker);
      expect([clean.refused(keyOf(ALI.email)), existsSync(marker)], "a first start trusts the directory and marks itself open").toEqual([false, true]);
      const unclean = word(marker);
      expect(unclean.refused(keyOf(ALI.email)), "the last start did not stop cleanly").toBe(true);
      unclean.vouched(ALI.email, "admin");
      expect([unclean.refused(keyOf(ALI.email)), unclean.refused(keyOf(OLIVE.email))]).toEqual([false, true]);
      unclean.close();
      expect(existsSync(marker), "a clean stop with nothing unwritten").toBe(false);
      expect(() => word(join(dir, "missing", "team-people.json.open")), "no start without the guard on disk").toThrow("Could not establish safe team directory storage.");
      word(marker);
      const after = word(marker);
      after.issued({ email: ADA.email, membershipAuthority: "team", memberCheckedAt: NOW });
      after.issued({ email: ADA.email, membershipAuthority: "team", moveIn: "scout" });
      after.issued({ email: ADA.email, membershipAuthority: "portal" });
      after.issued({ email: ADA.email });
      expect(after.refused(keyOf(ADA.email)), "a crash: a phone's code, a move-in or another sign-in is no word of the Admin").toBe(true);
      after.issued({ email: ADA.email, membershipAuthority: "team" });
      expect(after.refused(keyOf(ADA.email)), "a pairing the Admin signed after the start").toBe(false);
      after.notInTeam(ADA.email);
      after.vouched(ADA.email, "member");
      after.notInTeam(ADA.email);
      expect(after.refused(keyOf(ADA.email)), "removed since, the removal written").toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("names for the roster check each maker of a key that still works, never one who left or made no key", () => {
    expect(keyMakerAddresses([OLIVE, ALI, { ...ADA, leftAt: 1 }], keyOf, ["p_ali", "p_ada", "p_mallory"])).toEqual(["ali@acme.test"]);
  });
});

describe("a key maker's authority over time, with no session", () => {
  let dir = "", clock = NOW;
  const FOLDERS = ["people", "keys", "sessions", "guard"], registries: SessionRegistry[] = [];
  /** A disk that refuses writes to one folder: the folder moves away and a plain file takes its place. */
  const block = (name: string) => { renameSync(join(dir, name), join(dir, `${name}.away`)); writeFileSync(join(dir, name), ""); };
  const unblock = (name: string) => { rmSync(join(dir, name)); renameSync(join(dir, `${name}.away`), join(dir, name)); };
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "seira-key-maker-")); clock = NOW; });
  afterEach(() => {
    for (const name of FOLDERS) if (existsSync(join(dir, `${name}.away`))) unblock(name);
    // The newest first: an older one is a start the test treats as crashed, and its marker is gone by then.
    for (const registry of registries.splice(0).reverse()) { try { registry.close(); } catch { /* a crashed start */ } }
    rmSync(dir, { recursive: true, force: true });
  });

  /** The server's wiring with its real files: the team directory, the keys, the sessions, the roster check and the check at each call. */
  function team(roster: Record<string, string | null>) {
    for (const name of FOLDERS) if (!existsSync(join(dir, name))) mkdirSync(join(dir, name));
    const people = createTeamPeople(join(dir, "people"), () => clock), keys = new BotApiManager({ file: join(dir, "keys", "bot-api.json"), now: () => clock });
    const unclean = existsSync(join(dir, "sessions", "sessions.json.open"));
    const sessions = new SessionRegistry({ file: join(dir, "sessions", "sessions.json"), now: () => clock });
    registries.push(sessions);
    const asked: string[][] = [];
    let down = false;
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      if (down) throw new TypeError("fetch failed");
      const emails = (JSON.parse(String(init.body)) as { emails: string[] }).emails;
      asked.push(emails);
      return Response.json({ members: Object.fromEntries(emails.map((email) => [email, roster[email] ?? null])) });
    }) as unknown as typeof fetch;
    const word = keyMakerRoster({ people, keyOf, keys, left: (email) => people.left(email), marker: join(dir, "guard", "team-people.json.open"), unclean });
    sessions.onSessionIssued(word.issued);
    const check = startTeamRoster({ machineId: "cm-home", adminOrigin: "https://cloud.example.test", secret: "s".repeat(43), fetchImpl, now: () => clock, setTimer: () => ({}), clearTimer: () => {},
      sessions, vouched: word.vouched, notInTeam: word.notInTeam, keyMakers: word.keyMakers }).check;
    const may = keyMakerMay({ team: true, keyOf, people: () => people.everyone(), memberEdits: (email, botId) => email === ADA.email && botId === "scout", now: () => clock, refused: word.refused });
    /** A sign-in the Admin signed for this member. */
    const signIn = (member: KeyMakerPerson) => {
      const { code } = sessions.openPairing({ scopes: ["client"], member: { email: member.email, role: member.role }, device: "computer" });
      const paired = sessions.exchange({ code, label: "Desktop", source: "a" });
      if (!paired.ok) throw new Error(paired.error);
      return paired.token;
    };
    return { people, keys, sessions, word, check, may, asked, signIn, setDown: (value: boolean) => { down = value; } };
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
    expect(createTeamPeople(join(dir, "people")).gone(ADA.email), "kept across a restart").toBe(true);
  });

  it("ends every session and key of a removed member when nothing can be written, asks again, and writes it all when the disk is back", async () => {
    const { people, keys, sessions, check, may, asked, signIn } = team({ [ALI.email]: "member" });
    people.seen(ALI.email, "admin");
    people.seen(ADA.email, "member");
    const desktop = signIn(ADA), laptop = signIn(ADA);
    const scout = keys.enable("scout", keyOf(ADA.email)).key, ledger = keys.enable("ledger", keyOf(ADA.email)).key;
    keys.enable("atlas", keyOf(ALI.email));
    const keyFile = join(dir, "keys", "bot-api.json");
    const sessionsInFile = () => (JSON.parse(readFileSync(join(dir, "sessions", "sessions.json"), "utf8")) as { sessions: Array<{ email?: string }> }).sessions.filter((one) => one.email === ADA.email).length;
    for (const name of FOLDERS) block(name);
    clock += TEAM_ROSTER_EVERY_MS;
    await check();
    expect(asked, "Ada as a person with a session, then Ali as a key maker").toEqual([[ADA.email], [ALI.email]]);
    expect([sessions.authenticate(desktop), sessions.authenticate(laptop)], "every session ends, not only the first").toEqual([null, null]);
    expect([keys.authorize("scout", scout), keys.authorize("ledger", ledger)], "every key stops, not only the first").toEqual([false, false]);
    expect(may("scout", keyOf(ADA.email))).toBe(false);
    expect(people.everyone().find((one) => one.email === ALI.email)?.role, "the next address after the failures").toBe("member");
    clock += TEAM_ROSTER_EVERY_MS;
    await check();
    expect(asked.slice(2), "nothing is written, so the Admin is asked about Ada again").toEqual([[ADA.email], [ALI.email]]);
    for (const name of FOLDERS) unblock(name);
    // What a restart now would read: the files from before the removal.
    expect(createTeamPeople(join(dir, "people")).gone(ADA.email)).toBe(false);
    expect(new BotApiManager({ file: keyFile }).authorize("scout", scout)).toBe(true);
    expect(sessionsInFile()).toBe(2);
    clock += TEAM_ROSTER_EVERY_MS;
    await check();
    expect(asked[4]).toEqual([ADA.email]);
    expect(createTeamPeople(join(dir, "people")).gone(ADA.email), "written").toBe(true);
    const reread = new BotApiManager({ file: keyFile });
    expect([reread.authorize("scout", scout), reread.authorize("ledger", ledger)]).toEqual([false, false]);
    expect(sessionsInFile()).toBe(0);
    expect(may("scout", keyOf(ADA.email)), "the directory now says Ada left").toBe(false);
    clock += TEAM_ROSTER_EVERY_MS;
    const before = asked.length;
    await check();
    expect(asked.slice(before).flat(), "nothing is left to write").not.toContain(ADA.email);
  });

  it.each(["a crash", "a clean stop"])("holds a removal that is not written across a restart after %s, until the Admin's new word is written", async (stop) => {
    const before = team({ [ALI.email]: "admin" });
    before.people.seen(ALI.email, "admin");
    before.people.seen(ADA.email, "member");
    const desktop = before.signIn(ADA);
    const scout = before.keys.enable("scout", keyOf(ADA.email)).key, atlas = before.keys.enable("atlas", keyOf(ALI.email)).key;
    for (const name of FOLDERS) block(name);
    clock += TEAM_ROSTER_EVERY_MS;
    await before.check();
    expect(before.may("scout", keyOf(ADA.email))).toBe(false);
    if (stop === "a clean stop") {
      before.word.close();
      expect(() => before.sessions.close(), "the sessions cannot be written either").toThrow();
    }
    for (const name of FOLDERS) unblock(name);
    clock += 60_000;
    // The next start reads the files from before the removal.
    const after = team({ [ALI.email]: "admin" });
    expect([after.keys.authorize("scout", scout), after.people.gone(ADA.email)], "the saved files are the old ones").toEqual([true, false]);
    expect(after.sessions.authenticate(desktop), "Ada's session does not come back").toBeNull();
    expect(after.may("scout", keyOf(ADA.email)), "nor does her key").toBe(false);
    expect(after.may("atlas", keyOf(ALI.email)), "no maker's key works until the Admin names them again").toBe(false);
    clock += TEAM_ROSTER_EVERY_MS;
    await after.check();
    expect(after.asked.map((emails) => [...emails].sort()), "the key makers, with no session left").toEqual([[ADA.email, ALI.email].sort()]);
    expect([after.may("atlas", keyOf(ALI.email)), after.keys.authorize("atlas", atlas)]).toEqual([true, true]);
    expect(after.may("scout", keyOf(ADA.email))).toBe(false);
    expect(createTeamPeople(join(dir, "people")).gone(ADA.email), "written now").toBe(true);
    expect(new BotApiManager({ file: join(dir, "keys", "bot-api.json") }).authorize("scout", scout)).toBe(false);
  });

  it("keeps refusing after a start that stopped cleanly before the Admin's new word, then trusts the files it wrote", async () => {
    const before = team({ [ALI.email]: "admin" });
    before.people.seen(ALI.email, "admin");
    before.people.seen(ADA.email, "member");
    before.keys.enable("scout", keyOf(ADA.email));
    before.keys.enable("atlas", keyOf(ALI.email));
    for (const name of FOLDERS) block(name);
    clock += TEAM_ROSTER_EVERY_MS;
    await before.check();
    for (const name of FOLDERS) unblock(name);
    // A crash, then a start that stops cleanly before the Admin answers.
    const second = team({ [ALI.email]: "admin" });
    second.word.close();
    second.sessions.close();
    const third = team({ [ALI.email]: "admin" });
    expect([third.may("scout", keyOf(ADA.email)), third.may("atlas", keyOf(ALI.email))]).toEqual([false, false]);
    clock += TEAM_ROSTER_EVERY_MS;
    await third.check();
    expect([third.may("scout", keyOf(ADA.email)), third.may("atlas", keyOf(ALI.email))]).toEqual([false, true]);
    third.word.close();
    third.sessions.close();
    expect(team({ [ALI.email]: "admin" }).may("atlas", keyOf(ALI.email)), "every maker has the Admin's word and every removal is written").toBe(true);
  });

  it("does not start while the guard cannot be written, as the session store", () => {
    const first = team({});
    first.word.close();
    first.sessions.close();
    block("guard");
    expect(() => team({}), "a start that could not tell a later crash").toThrow("Could not establish safe team directory storage.");
  });

  it.each(["a crash", "a clean stop"])("trusts nothing saved after a run whose disk failed after its start, then %s", async (stop) => {
    const first = team({});
    first.people.seen(ALI.email, "admin");
    first.people.seen(ADA.email, "member");
    const scout = first.keys.enable("scout", keyOf(ADA.email)).key;
    first.keys.enable("atlas", keyOf(ALI.email));
    first.word.close();
    first.sessions.close();
    const second = team({ [ALI.email]: "admin" });
    expect(second.may("atlas", keyOf(ALI.email)), "a clean stop with everything written").toBe(true);
    // The team directory and the keys cannot be written for the rest of this run; the guard and the sessions can.
    block("people");
    block("keys");
    clock += TEAM_ROSTER_EVERY_MS;
    await second.check();
    expect([second.may("scout", keyOf(ADA.email)), second.may("atlas", keyOf(ALI.email))], "Ada's removal holds in memory").toEqual([false, true]);
    if (stop === "a clean stop") {
      second.word.close();
      second.sessions.close();
    }
    unblock("people");
    unblock("keys");
    const third = team({ [ALI.email]: "admin" });
    expect([third.people.gone(ADA.email), third.keys.authorize("scout", scout)], "the saved files do not hold the removal").toEqual([false, true]);
    expect([third.may("scout", keyOf(ADA.email)), third.may("atlas", keyOf(ALI.email))], "nothing saved restores a key").toEqual([false, false]);
    clock += TEAM_ROSTER_EVERY_MS;
    await third.check();
    expect([third.may("scout", keyOf(ADA.email)), third.may("atlas", keyOf(ALI.email))]).toEqual([false, true]);
    expect([createTeamPeople(join(dir, "people")).gone(ADA.email), new BotApiManager({ file: join(dir, "keys", "bot-api.json") }).authorize("scout", scout)], "written now").toEqual([true, false]);
  });

  it("refuses every maker after a stop the session store saw as not clean, as after an older version with no guard", async () => {
    const first = team({ [ALI.email]: "admin" });
    first.people.seen(ALI.email, "admin");
    first.keys.enable("atlas", keyOf(ALI.email));
    first.word.close();
    expect(existsSync(join(dir, "guard", "team-people.json.open")), "no guard, as an older version leaves it").toBe(false);
    // A crash: the sessions were not closed.
    const second = team({ [ALI.email]: "admin" });
    expect(second.may("atlas", keyOf(ALI.email))).toBe(false);
    clock += TEAM_ROSTER_EVERY_MS;
    await second.check();
    expect(second.may("atlas", keyOf(ALI.email))).toBe(true);
  });

  it("takes a pairing the Admin signs after a crash as its word, never a phone's code", () => {
    const first = team({});
    first.people.seen(ADA.email, "member");
    first.keys.enable("scout", keyOf(ADA.email));
    // A crash.
    const second = team({});
    const { code } = second.sessions.openPairing({ scopes: ["client"], member: { email: ADA.email, role: "member" }, memberCheckedAt: clock, device: "phone" });
    expect(second.sessions.exchange({ code, label: "Phone", source: "b" }).ok).toBe(true);
    expect(second.may("scout", keyOf(ADA.email)), "a phone's code is no new word").toBe(false);
    second.signIn(ADA);
    expect(second.may("scout", keyOf(ADA.email)), "the Admin signed her desktop pairing").toBe(true);
  });

  it("keeps the guard at a clean stop while a role change is not written, so the next start waits for the Admin", async () => {
    const roster: Record<string, string | null> = { [ALI.email]: "admin" };
    const before = team(roster);
    before.people.seen(ALI.email, "admin");
    before.keys.enable("ledger", keyOf(ALI.email));
    roster[ALI.email] = "member";
    block("people");
    clock += TEAM_ROSTER_EVERY_MS;
    await before.check();
    expect(before.may("ledger", keyOf(ALI.email)), "a member who may not edit the bot").toBe(false);
    before.word.close();
    before.sessions.close();
    unblock("people");
    const after = team(roster);
    expect(after.people.everyone().find((one) => one.email === ALI.email)?.role, "the saved directory still says admin").toBe("admin");
    expect(after.may("ledger", keyOf(ALI.email)), "so the next start waits for the Admin").toBe(false);
    clock += TEAM_ROSTER_EVERY_MS;
    await after.check();
    expect(after.may("ledger", keyOf(ALI.email))).toBe(false);
    expect(createTeamPeople(join(dir, "people")).everyone().find((one) => one.email === ALI.email)?.role, "written now").toBe("member");
  });

  it("trusts the saved directory and keys at once after a clean stop with nothing left to write", () => {
    const before = team({});
    before.people.seen(ALI.email, "admin");
    before.keys.enable("atlas", keyOf(ALI.email));
    before.word.close();
    before.sessions.close();
    clock += 60_000;
    expect(team({}).may("atlas", keyOf(ALI.email))).toBe(true);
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
