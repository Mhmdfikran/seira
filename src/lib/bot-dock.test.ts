import { describe, expect, it } from "vitest";

import { BOT_DOCK_RECENT_TEXT_MAX, BOT_DOCK_SEND_MAX, botDockBots, botDockFeed, botDockRecent, botDockSendFor } from "./bot-dock";

const none = { viewerEmail: null, welcoming: null, order: [] as string[] };
const ids = (bots: Array<{ id: string }>) => bots.map((bot) => bot.id);

describe("botDockBots", () => {
  it("lists only pinned bots", () => {
    const bots = [{ id: "a", pinned: true }, { id: "b" }, { id: "c", pinned: true }];
    expect(ids(botDockBots(bots, none))).toEqual(["a", "c"]);
  });

  it("returns an empty list when no bot is pinned", () => {
    expect(botDockBots([{ id: "a" }, { id: "b" }], none)).toEqual([]);
    expect(botDockBots([], none)).toEqual([]);
  });

  it("drops hidden bots, the welcoming bot and someone else's default bot", () => {
    const bots = [
      { id: "hidden", pinned: true, hidden: true },
      { id: "sidebar-hidden", pinned: true, sidebarHidden: true },
      { id: "welcoming", pinned: true },
      { id: "theirs", pinned: true, defaultBot: { person: "sam@example.com" } },
      { id: "mine", pinned: true, defaultBot: { person: "me@example.com" } },
      { id: "plain", pinned: true },
    ];
    expect(ids(botDockBots(bots, { viewerEmail: "me@example.com", welcoming: "welcoming", order: [] }))).toEqual(["mine", "plain"]);
  });

  it("keeps a pinned main Chief of Staff", () => {
    const bots = [{ id: "chief", chiefOfStaff: true, pinned: true }, { id: "plain", pinned: true }];
    expect(ids(botDockBots(bots, none))).toEqual(["chief", "plain"]);
  });

  it("applies the saved order and keeps unsaved bots after it", () => {
    const bots = [{ id: "a", pinned: true }, { id: "b", pinned: true }, { id: "c", pinned: true }, { id: "d", pinned: true }];
    expect(ids(botDockBots(bots, { ...none, order: ["c", "a"] }))).toEqual(["c", "a", "b", "d"]);
  });

  it("does not reorder the input", () => {
    const bots = [{ id: "a", pinned: true }, { id: "b", pinned: true }];
    botDockBots(bots, { ...none, order: ["b", "a"] });
    expect(ids(bots)).toEqual(["a", "b"]);
  });
});

describe("botDockFeed", () => {
  const labels = { dock: "Pinned bots", waiting: "Waiting", working: "Working", unread: "Unread" };
  const base = { avatarUrl: null, color: null, working: false, waiting: false, unread: false, placeholder: "", recent: [] };

  it("names each bot with its state for screen readers", () => {
    const feed = botDockFeed([{ ...base, id: "a", name: "Rhea", working: true, unread: true }, { ...base, id: "b", name: "Milo", waiting: true, working: true }], labels);
    expect(feed).toMatchObject({ version: 1, on: true, label: "Pinned bots" });
    expect(feed.bots.map((bot) => bot.aria)).toEqual(["Rhea · Working · Unread", "Milo · Waiting"]);
  });

  it("sends only pictures from this server's attachments and plain colours", () => {
    const [bot] = botDockFeed([{ ...base, id: "a", name: "Rhea", avatarUrl: "https://elsewhere.test/a.png", color: "red" }], labels).bots;
    expect(bot.avatarUrl).toBeNull();
    expect(bot.color).toBeNull();
    const [kept] = botDockFeed([{ ...base, id: "a", name: "Rhea", avatarUrl: "/api/attachments/x1.webp", color: "#112233" }], labels).bots;
    expect(kept).toMatchObject({ avatarUrl: "/api/attachments/x1.webp", color: "#112233" });
  });

  it("drops bots with an unsafe id and keeps at most twelve", () => {
    const many = Array.from({ length: 14 }, (_, index) => ({ ...base, id: `b${index}`, name: `Bot ${index}` }));
    expect(botDockFeed([{ ...base, id: "a/b", name: "X" }, ...many], labels).bots.map((bot) => bot.id)).toEqual(many.slice(0, 12).map((bot) => bot.id));
  });

  it("adds the mini-chat labels only when given, and falls back to the name for the message box", () => {
    const chat = { open: "Open chat", close: "Close", send: "Send", empty: "No messages yet" };
    expect(botDockFeed([{ ...base, id: "a", name: "Rhea" }], labels)).not.toHaveProperty("chat");
    const feed = botDockFeed([{ ...base, id: "a", name: "Rhea", recent: [{ role: "bot", text: "hi" }] }], labels, chat);
    expect(feed.chat).toEqual(chat);
    expect(feed.bots[0]).toMatchObject({ placeholder: "Rhea", recent: [{ role: "bot", text: "hi" }] });
    expect(feed).not.toHaveProperty("autoHide");
    expect(botDockFeed([{ ...base, id: "a", name: "Rhea" }], labels, chat, true).autoHide).toBe(true);
  });
});

describe("botDockRecent", () => {
  it("keeps the last five text messages, oldest first, and clips long ones", () => {
    const messages = [
      ...Array.from({ length: 6 }, (_, index) => ({ role: index % 2 ? "bot" : "user", kind: "text", text: `m${index}` })),
      { role: "bot", kind: "activity", text: "tool" }, { role: "bot", kind: "text", text: "   " }, { role: "bot", kind: "text", text: "x".repeat(BOT_DOCK_RECENT_TEXT_MAX + 50) },
    ];
    const recent = botDockRecent(messages);
    expect(recent.map((entry) => entry.text.slice(0, 2))).toEqual(["m2", "m3", "m4", "m5", "xx"]);
    expect(recent.at(-1)?.text).toHaveLength(BOT_DOCK_RECENT_TEXT_MAX);
    expect(recent[0].role).toBe("user");
  });
});

describe("botDockSendFor", () => {
  it("accepts a trimmed text for a pinned bot and nothing else", () => {
    expect(botDockSendFor({ botId: "a", text: "  hi  " }, ["a"])).toEqual({ botId: "a", text: "hi" });
    for (const bad of [null, "hi", { botId: "b", text: "hi" }, { botId: "a", text: "  " }, { botId: "a", text: 3 }, { botId: "a", text: "x".repeat(BOT_DOCK_SEND_MAX + 1) }]) {
      expect(botDockSendFor(bad, ["a"])).toBeNull();
    }
  });
});
