// Per-member department and bot grants on a real Team Cloud: Olive (Owner), Alex (Admin) and two Members, Ada (limited by
// a grant) and Bob. Each test sets the grant it needs, tries the routes as Ada, and checks that Olive and Alex still see
// everything. The engine is the synthetic Claude CLI.
import { randomBytes } from "node:crypto";
import { statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { launchCloudSendFixture, type CloudSendFixture, type CloudTeamFixture } from "../scripts/testing/cloud-send-fixture.ts";
import { hostTimeout } from "./testing/host-timeout.ts";

const OLIVE = { email: "olive@example.com", role: "owner" as const };
const ALEX = { email: "alex@example.com", role: "admin" as const };
const ADA = { email: "ada@example.com", role: "member" as const };
const BOB = { email: "bob@example.com", role: "member" as const };
const CY = { email: "cy@example.com", role: "member" as const };

type Bot = { id: string; name: string; threadId: string; yourAccess?: string; defaultBot?: { person?: string }; chiefOfStaff?: boolean; access?: { everyone: string; people: Record<string, string> } };
type Grant = { departments: Array<{ name: string; level: "view" | "chat" }>; bots: Array<{ id: string; level: "view" | "chat" }> };

let fx: CloudSendFixture, team: CloudTeamFixture;
const token: Record<string, string> = {};
let otter: Bot, heron: Bot, zebra: Bot, crane: Bot, vault: Bot;
let salesRoom = "", mixedRoom = "", zebraRoutine = "";

const as = (who: string, method: string, path: string, body?: unknown) => team.as(token[who]!, method, path, body);
const bots = async (who: string) => (await as(who, "GET", "/api/bots?messages=0")).body.bots as Bot[];
const names = async (who: string) => (await bots(who)).filter((bot) => !bot.defaultBot && !bot.chiefOfStaff).map((bot) => bot.name).sort();
const rooms = async (who: string) => ((await as(who, "GET", "/api/bots?messages=0")).body.groups as Array<{ id: string }>).map((group) => group.id);
const put = (entry: string, access: Grant | null) => as("olive", "PUT", "/api/department-access", { entry, access });
const grantAda = async (access: Grant | null = { departments: [{ name: "Sales", level: "chat" }], bots: [{ id: crane.id, level: "chat" }] }) => {
  const saved = await put(ADA.email, access);
  expect(saved.status, JSON.stringify(saved.body)).toBe(200);
};
const lowerCase = (value: string) => value.toLowerCase();

async function until(done: () => Promise<boolean> | boolean, timeoutMs = 10_000): Promise<boolean> {
  const end = Date.now() + timeoutMs;
  while (!(await done())) {
    if (Date.now() > end) return false;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return true;
}

/** One person's live stream: every frame it was sent. */
async function listen(who: string) {
  const controller = new AbortController();
  const stream = await fetch(`${team.base}/api/events`, { headers: { ...fx.edge, authorization: `Bearer ${token[who]}`, accept: "text/event-stream" }, signal: controller.signal });
  expect(stream.status).toBe(200);
  const reader = stream.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  const done = (async () => { for (;;) { const { value, done } = await reader.read(); if (done) return; text += decoder.decode(value, { stream: true }); } })().catch(() => {});
  expect(await until(() => text.includes("\"hello\""))).toBe(true);
  return { text: () => text, close: async () => { controller.abort(); await done; } };
}

beforeAll(async () => {
  fx = await launchCloudSendFixture({ onePasswordToken: `ops_fake-team-${randomBytes(8).toString("hex")}`, team: { id: "team-grants-1", name: "Acme" } });
  team = fx.team!;
  for (const [who, member] of Object.entries({ olive: OLIVE, alex: ALEX, ada: ADA, bob: BOB, cy: CY })) {
    const paired = await team.pair(member);
    expect(paired.token, JSON.stringify(paired.body)).toBeTruthy();
    token[who] = paired.token!;
  }
  const create = async (name: string, section: string) => {
    const created = await as("olive", "POST", "/api/bots", { name, section });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    return created.body.bot as Bot;
  };
  otter = await create("Sales Otter", "Sales");
  heron = await create("Sales Heron", "Sales");
  vault = await create("Sales Vault", "Sales");
  zebra = await create("Finance Zebra", "Finance");
  crane = await create("Ops Crane", "Ops");
  for (const bot of [otter, heron, zebra, crane]) {
    const shared = await as("olive", "PUT", `/api/bots/${bot.id}/access`, { everyone: "none", people: { [ADA.email]: "chat", [BOB.email]: "chat" } });
    expect(shared.status, JSON.stringify(shared.body)).toBe(200);
  }
  const room = async (memberIds: string[], name: string, section: string) => {
    const made = await as("olive", "POST", "/api/groups", { memberIds, name, section, setup: { bulletin: "", defaultResponder: { kind: "everyone" } } });
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return made.body.group.id as string;
  };
  salesRoom = await room([otter.id, heron.id], "Sales desk", "Sales");
  mixedRoom = await room([otter.id, zebra.id], "Sales and money", "Sales");
  const routine = await as("olive", "POST", "/api/routines", { name: "Money check", prompt: "Check the books.", botId: zebra.id, resultsThreadId: null,
    schedule: { type: "interval", everyMinutes: 1440, anchorAt: Date.now() + 86_400_000 } });
  expect(routine.status, JSON.stringify(routine.body)).toBe(201);
  zebraRoutine = routine.body.routine.id;
}, hostTimeout(180_000));

afterAll(async () => {
  await fx?.close();
});

describe("department grants on a Team Cloud", () => {
  it("AC-01: stores a grant under the lowercase address in a file only the server can read", async () => {
    const access: Grant = { departments: [{ name: "Sales", level: "chat" }], bots: [] };
    const saved = await put("Ada@Example.COM", access);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const read = await as("olive", "GET", "/api/department-access");
    expect(read.body).toMatchObject({ available: true, unreadable: false, people: { [ADA.email]: access } });
    expect(Object.keys(read.body.people).filter((entry) => entry !== lowerCase(entry))).toEqual([]);
    if (process.platform !== "win32") expect(statSync(join(team.home, ".seira", "department-access.json")).mode & 0o777).toBe(0o600);
    expect((await as("alex", "GET", "/api/department-access")).body.people[ADA.email]).toEqual(access);
  });

  it("AC-02 and AC-08: lists only the shared bots the grant names, and the member's own Seira", async () => {
    await grantAda();
    expect(await names("ada")).toEqual(["Ops Crane", "Sales Heron", "Sales Otter"]);
    const own = (await bots("ada")).filter((bot) => bot.defaultBot);
    expect(own.map((bot) => bot.defaultBot?.person)).toEqual([ADA.email]);
    expect(own[0]!.yourAccess).toBe("edit");
    await grantAda({ departments: [], bots: [{ id: zebra.id, level: "chat" }] });
    expect(await names("ada")).toEqual(["Finance Zebra"]);
    expect((await bots("ada")).filter((bot) => bot.defaultBot)).toHaveLength(1);
    expect(await names("bob")).toEqual(["Finance Zebra", "Ops Crane", "Sales Heron", "Sales Otter"]);
  });

  it("AC-03: answers 404 for a shared bot outside the grant, its conversations and its routines", async () => {
    await grantAda();
    for (const path of [`/api/threads/${zebra.threadId}/messages`, `/api/threads/${vault.threadId}/messages`]) {
      expect((await as("ada", "GET", path)).status, path).toBe(404);
    }
    expect((await as("ada", "POST", `/api/bots/${zebra.id}/tasks`, { title: "Mine" })).status).toBe(404);
    expect((await as("ada", "POST", `/api/bots/${zebra.id}/messages`, { text: "Hello", threadId: zebra.threadId })).status).toBe(404);
    const listed = (await as("ada", "GET", "/api/routines")).body.routines as Array<{ id: string }>;
    expect(listed.map((routine) => routine.id)).not.toContain(zebraRoutine);
    expect((await as("ada", "POST", `/api/routines/${zebraRoutine}/run`)).status).toBe(404);
    expect((await as("ada", "GET", `/api/threads/${otter.threadId}/messages`)).status).toBe(200);
  });

  it("AC-04: shows the Owner and the Admin every bot and room with or without a grant", async () => {
    const everything = ["Finance Zebra", "Ops Crane", "Sales Heron", "Sales Otter", "Sales Vault"];
    const before = { olive: await names("olive"), alex: await names("alex"), rooms: await rooms("olive") };
    expect(before.olive).toEqual(everything);
    await grantAda();
    for (const who of ["olive", "alex"]) {
      expect(await names(who), who).toEqual(everything);
      expect(await rooms(who), who).toEqual(expect.arrayContaining([salesRoom, mixedRoom]));
    }
    expect({ olive: await names("olive"), alex: await names("alex"), rooms: await rooms("olive") }).toEqual(before);
    for (const admin of [ALEX, OLIVE]) {
      const refused = await put(admin.email, { departments: [{ name: "Sales", level: "chat" }], bots: [] });
      expect(refused.status, admin.email).toBe(400);
    }
    expect((await as("olive", "GET", "/api/department-access")).body.people).not.toHaveProperty(ALEX.email);
  });

  it("AC-05: shows a room only when every bot of it is visible and the room is in the grant", async () => {
    await grantAda();
    const listed = await rooms("ada");
    expect(listed).toContain(salesRoom);
    expect(listed).not.toContain(mixedRoom);
    expect((await as("ada", "POST", `/api/groups/${mixedRoom}/messages`, { text: "Hello" })).status).toBe(404);
    expect(await rooms("bob")).toEqual(expect.arrayContaining([salesRoom, mixedRoom]));
  });

  it("AC-06: caps a bot to view when the grant says view, and refuses a message", async () => {
    await grantAda({ departments: [{ name: "Sales", level: "chat" }], bots: [{ id: crane.id, level: "view" }] });
    const mine = await bots("ada");
    expect(mine.find((bot) => bot.id === crane.id)?.yourAccess).toBe("view");
    expect(mine.find((bot) => bot.id === otter.id)?.yourAccess).toBe("chat");
    const sent = await as("ada", "POST", `/api/bots/${crane.id}/messages`, { text: "Hello", threadId: crane.threadId });
    expect(sent.status, JSON.stringify(sent.body)).toBe(403);
    expect((await as("ada", "GET", `/api/threads/${crane.threadId}/messages`)).status).toBe(200);
  });

  it("AC-11: refuses an @domain entry and changes nothing", async () => {
    const before = (await as("olive", "GET", "/api/department-access")).body;
    const refused = await put("@example.com", { departments: [{ name: "Sales", level: "chat" }], bots: [] });
    expect(refused.status, JSON.stringify(refused.body)).toBe(400);
    expect((await as("olive", "GET", "/api/department-access")).body).toEqual(before);
  });

  it("AC-12: refuses a bot that is not shared with the member and leaves its sharing as it was", async () => {
    const sharing = async () => (await bots("olive")).find((bot) => bot.id === vault.id)?.access;
    const before = await sharing();
    const refused = await put(ADA.email, { departments: [], bots: [{ id: vault.id, level: "chat" }] });
    expect(refused.status, JSON.stringify(refused.body)).toBe(400);
    expect(await sharing()).toEqual(before);
    expect(JSON.stringify(await sharing())).not.toContain(ADA.email);
    expect((await put("new.person@example.com", { departments: [{ name: "Sales", level: "view" }], bots: [] })).status).toBe(200);
  });

  it("AC-15: refuses the team files folder to a member with a grant", async () => {
    await grantAda();
    expect((await as("ada", "GET", "/api/team-files?path=")).status).toBe(403);
    expect((await as("bob", "GET", "/api/team-files?path=")).status).toBe(200);
    expect((await as("olive", "GET", "/api/team-files?path=")).status).toBe(200);
  });

  it("AC-17: sends a member's stream no frame about a bot outside the grant", async () => {
    await grantAda();
    const stream = await listen("ada");
    try {
      expect((await as("olive", "PATCH", `/api/bots/${zebra.id}`, { name: "Finance Ibex" })).status).toBe(200);
      expect((await as("olive", "PATCH", `/api/bots/${otter.id}`, { name: "Sales Marten" })).status).toBe(200);
      expect(await until(() => stream.text().includes("Sales Marten"))).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      for (const hidden of [zebra.id, zebra.threadId, "Finance Ibex", "Finance Zebra", vault.id]) expect(stream.text()).not.toContain(hidden);
    } finally {
      await stream.close();
    }
    expect((await as("olive", "PATCH", `/api/bots/${otter.id}`, { name: "Sales Otter" })).status).toBe(200);
    expect((await as("olive", "PATCH", `/api/bots/${zebra.id}`, { name: "Finance Zebra" })).status).toBe(200);
  });

  it("AC-09: removes the grant when the Admin reports that the member left", async () => {
    expect((await put(CY.email, { departments: [{ name: "Sales", level: "chat" }], bots: [] })).status).toBe(200);
    expect((await as("olive", "GET", "/api/department-access")).body.people).toHaveProperty(CY.email);
    const left = await team.signed("POST", "/api/cloud/team/member-left", { email: CY.email });
    expect(left.status, JSON.stringify(left.body)).toBe(200);
    expect((await as("olive", "GET", "/api/department-access")).body.people).not.toHaveProperty(CY.email);
  });

  it("AC-10: shows each member only their own Seira and refuses a change while the grant file cannot be read", async () => {
    await grantAda();
    writeFileSync(join(team.home, ".seira", "department-access.json"), "{ not json");
    await team.relaunch();
    expect(await names("bob")).toEqual([]);
    expect((await bots("bob")).every((bot) => bot.defaultBot?.person === BOB.email)).toBe(true);
    expect((await as("bob", "GET", `/api/threads/${otter.threadId}/messages`)).status).toBe(404);
    const refused = await put(ADA.email, { departments: [{ name: "Sales", level: "chat" }], bots: [] });
    expect(refused.status, JSON.stringify(refused.body)).toBe(409);
    expect((await as("olive", "GET", "/api/department-access")).body).toMatchObject({ unreadable: true });
    expect(await names("olive")).toContain("Sales Otter");
  }, hostTimeout(60_000));
});
