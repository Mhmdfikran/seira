import { strict as assert } from "node:assert";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { BOT_DOCK, botDockPageHtml, dockBounds, dockHeight, installBotDock, validDockFeed } from "./bot-dock.mjs";

const bot = (id, extra = {}) => ({ id, name: `Bot ${id}`, aria: `Bot ${id}`, avatarUrl: null, color: null, working: false, waiting: false, unread: false, ...extra });
const feed = (bots, extra = {}) => ({ version: 1, on: true, label: "Pinned bots", bots, ...extra });

test("validDockFeed keeps a clean feed and turns off with on: false", () => {
  assert.deepEqual(validDockFeed(feed([bot("a", { unread: true, color: "#112233", avatarUrl: "/api/attachments/x1.png" })])).bots[0],
    { ...bot("a"), unread: true, color: "#112233", avatarUrl: "/api/attachments/x1.png", placeholder: "Bot a", recent: [] });
  assert.deepEqual(validDockFeed({ version: 1, on: false }), { version: 1, on: false, label: "", bots: [] });
});

test("validDockFeed drops a feed with any bad field", () => {
  for (const bad of [
    null, { version: 2, on: true }, feed([bot("a b")]), feed([bot("a"), bot("a")]), feed([bot("a", { name: "" })]),
    feed([bot("a", { avatarUrl: "https://elsewhere.test/a.png" })]), feed([bot("a", { color: "red" })]), feed([bot("a", { working: "yes" })]),
    feed(Array.from({ length: BOT_DOCK.maxBots + 1 }, (_, index) => bot(`b${index}`))), feed([], { label: "" }),
    feed([bot("a", { recent: [{ role: "system", text: "x" }] })]), feed([bot("a", { recent: [{ role: "bot", text: "x".repeat(BOT_DOCK.recentText + 1) }] })]),
    feed([bot("a", { recent: Array.from({ length: BOT_DOCK.recent + 1 }, () => ({ role: "bot", text: "x" })) })]), feed([bot("a")], { chat: { open: "Open chat" } }),
  ]) assert.equal(validDockFeed(bad), null);
});

test("dockBounds sits flush with the right edge and centres its bots", () => {
  const display = { workArea: { x: 0, y: 30, width: 1920, height: 1050 } };
  const tall = dockHeight(3);
  assert.equal(tall, 2 * BOT_DOCK.item + 2 * (BOT_DOCK.end + BOT_DOCK.flare));
  assert.deepEqual(dockBounds(display, 3), { x: 1920 - BOT_DOCK.width, y: 30 + Math.round((1050 - tall) / 2), width: BOT_DOCK.width, height: tall });
  assert.deepEqual(dockBounds(display, 3, "strip"), { x: 1920 - BOT_DOCK.strip, y: 30 + Math.round((1050 - tall) / 2), width: BOT_DOCK.strip, height: tall });
  assert.equal(dockBounds({ workArea: { x: 0, y: 0, width: 800, height: 100 } }, 12).height, 100);
  const open = dockBounds(display, 3, "chat"), width = BOT_DOCK.width + BOT_DOCK.gap + BOT_DOCK.panel;
  assert.deepEqual(open, { x: 1920 - width, y: 30 + Math.round((1050 - BOT_DOCK.panelHeight) / 2), width, height: BOT_DOCK.panelHeight });
});

test("the dock page builds nodes from text and allows only data pictures", () => {
  const html = botDockPageHtml();
  assert.match(html, /img-src data:/);
  assert.doesNotMatch(html, /innerHTML/);
});

function harness({ isWayland = false, x11Available = false, createHelperDock = null } = {}) {
  const handlers = new Map(), listeners = new Map(), windows = [], revealed = [];
  const ipcMain = { handle: (name, fn) => handlers.set(name, fn), on: (name, fn) => listeners.set(name, fn) };
  const screen = Object.assign(new EventEmitter(), { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 800 } }), getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1000, height: 800 } }) });
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options; this.destroyed = false; this.visible = false; this.bounds = { x: options.x, y: options.y, width: options.width, height: options.height }; this.scripts = [];
      const contents = Object.assign(new EventEmitter(), { mainFrame: {}, setWindowOpenHandler() {}, executeJavaScript: async (code) => { this.scripts.push(code); } });
      this.webContents = contents;
      windows.push(this);
    }
    setAlwaysOnTop(on, level) { this.onTop = [on, level]; }
    setVisibleOnAllWorkspaces() {}
    loadURL() { setImmediate(() => this.webContents.emit("did-finish-load")); return Promise.resolve(); }
    isDestroyed() { return this.destroyed; }
    destroy() { this.destroyed = true; this.emit("closed"); }
    isVisible() { return this.visible; }
    showInactive() { this.visible = true; }
    setBounds(bounds) { this.bounds = bounds; }
    setFocusable(on) { this.focusable = on; }
    focus() { this.focused = (this.focused ?? 0) + 1; }
  }
  const pageFrame = { url: "http://127.0.0.1:5000/" };
  const relayed = [];
  const page = Object.assign(new EventEmitter(), { mainFrame: pageFrame, isLoadingMainFrame: () => false, getURL: () => "http://127.0.0.1:5000/", send: (name, value) => relayed.push([name, value]) });
  const mainWindow = Object.assign(new EventEmitter(), { webContents: page, isDestroyed: () => false, getBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }) });
  const dock = installBotDock({ ipcMain, screen, BrowserWindow, nativeImage: {}, fetch: async () => ({ ok: false }), getMainWindow: () => mainWindow, revealChat: (target) => revealed.push(target), isWayland, x11Available, createHelperDock });
  const fromPage = { sender: page, senderFrame: pageFrame };
  return { dock, handlers, listeners, windows, revealed, fromPage, page, relayed };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a feed from the main window shows the dock above other apps, and a click opens that bot", async () => {
  const { listeners, handlers, windows, revealed, fromPage } = harness();
  assert.equal(await handlers.get("bot-dock:supported")(fromPage), true);
  listeners.get("bot-dock:feed")(fromPage, feed([bot("a"), bot("b")]));
  await settle();
  const [win] = windows;
  assert.deepEqual(win.onTop, [true, "screen-saver"]);
  assert.equal(win.options.focusable, false);
  assert.equal(win.visible, true);
  assert.equal(win.bounds.height, dockHeight(2));
  const fromDock = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
  assert.equal(await handlers.get("bot-dock:act")(fromDock, { kind: "toggle", botId: "b" }), true);
  assert.equal(await handlers.get("bot-dock:act")(fromDock, { kind: "toggle", botId: "zzz" }), false);
  assert.equal(await handlers.get("bot-dock:act")(fromDock, "b"), false);
  assert.equal(await handlers.get("bot-dock:act")(fromPage, { kind: "toggle", botId: "a" }), false);
  assert.deepEqual(revealed, [{ botId: "b" }]);
});

const labels = { open: "Open chat", close: "Close", send: "Send", empty: "No messages yet" };

test("with chat labels a click opens the mini chat beside the dock, and a send goes back to the page", async () => {
  const { listeners, handlers, windows, revealed, fromPage, relayed } = harness();
  listeners.get("bot-dock:feed")(fromPage, feed([bot("a", { placeholder: "Message Bot a", recent: [{ role: "user", text: "hi" }, { role: "bot", text: "hello" }] }), bot("b")], { chat: labels }));
  await settle();
  const [win] = windows, fromDock = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
  const act = (action) => handlers.get("bot-dock:act")(fromDock, action);
  assert.equal(await act({ kind: "send", botId: "a", text: "too early" }), false);
  assert.equal(await act({ kind: "toggle", botId: "a" }), true);
  assert.equal(win.bounds.width, BOT_DOCK.width + BOT_DOCK.gap + BOT_DOCK.panel);
  assert.equal(win.focusable, true);
  assert.equal(win.focused, 1);
  const view = JSON.parse(win.scripts.at(-1).slice("render(".length, -1));
  assert.deepEqual(view.chat, { botId: "a", name: "Bot a", placeholder: "Message Bot a", recent: [{ role: "user", text: "hi" }, { role: "bot", text: "hello" }], labels });
  assert.equal("recent" in view.bots[0], false);
  assert.equal(await act({ kind: "send", botId: "a", text: "  ship it  " }), true);
  assert.equal(await act({ kind: "send", botId: "b", text: "wrong bot" }), false);
  assert.equal(await act({ kind: "send", botId: "a", text: "   " }), false);
  assert.equal(await act({ kind: "send", botId: "a", text: "x".repeat(BOT_DOCK.sendMax + 1) }), false);
  assert.deepEqual(relayed, [["bot-dock:send", { botId: "a", text: "ship it" }]]);
  assert.equal(await act({ kind: "open", botId: "a" }), true);
  assert.deepEqual(revealed, [{ botId: "a" }]);
  assert.equal(win.bounds.width, BOT_DOCK.width);
  assert.equal(win.focusable, false);
  assert.equal(await act({ kind: "toggle", botId: "b" }), true);
  listeners.get("bot-dock:feed")(fromPage, feed([bot("a")], { chat: labels }));
  assert.equal(JSON.parse(win.scripts.at(-1).slice("render(".length, -1)).chat, null);
});

test("turning the dock off, or a navigation in the main window, closes it", async () => {
  const { listeners, windows, fromPage, page } = harness();
  listeners.get("bot-dock:feed")(fromPage, feed([bot("a")]));
  await settle();
  listeners.get("bot-dock:feed")(fromPage, { version: 1, on: false });
  assert.equal(windows[0].destroyed, true);
  listeners.get("bot-dock:feed")(fromPage, feed([bot("a")]));
  await settle();
  page.emit("did-start-navigation", { isMainFrame: true, isSameDocument: false });
  assert.equal(windows[1].destroyed, true);
});

test("a feed from another sender is ignored, and Wayland keeps the dock in the window", async () => {
  const { listeners, windows } = harness();
  listeners.get("bot-dock:feed")({ sender: {}, senderFrame: {} }, feed([bot("a")]));
  assert.equal(windows.length, 0);
  const wayland = harness({ isWayland: true });
  assert.equal(await wayland.handlers.get("bot-dock:supported")(wayland.fromPage), false);
  wayland.listeners.get("bot-dock:feed")(wayland.fromPage, feed([bot("a")]));
  assert.equal(wayland.windows.length, 0);
});

test("on Wayland with an X11 display the dock runs in the helper, and only a pinned bot opens from it", async () => {
  const sent = [];
  let hooks = null;
  const createHelperDock = (given) => { hooks = given; return { render: (view) => sent.push(["render", view]), hide: () => sent.push(["hide"]), close: () => sent.push(["close"]), visible: () => true }; };
  const { handlers, listeners, windows, revealed, fromPage } = harness({ isWayland: true, x11Available: true, createHelperDock });
  assert.equal(await handlers.get("bot-dock:supported")(fromPage), true);
  listeners.get("bot-dock:feed")(fromPage, feed([bot("a", { working: true })]));
  assert.equal(windows.length, 0);
  assert.equal(sent[0][0], "render");
  assert.deepEqual(sent[0][1].bots.map((entry) => [entry.id, entry.working, entry.picture]), [["a", true, null]]);
  assert.equal(hooks.onAct({ kind: "toggle", botId: "a" }), true);
  assert.equal(hooks.onAct({ kind: "toggle", botId: "b" }), false);
  assert.equal(hooks.onAct("a"), false);
  assert.deepEqual(revealed, [{ botId: "a" }]);
  listeners.get("bot-dock:feed")(fromPage, { version: 1, on: false });
  assert.deepEqual(sent.at(-1), ["hide"]);
  hooks.onFail();
  assert.equal(await handlers.get("bot-dock:supported")(fromPage), false);
});

test("with auto-hide the dock waits at the edge, shows when the pointer arrives, and hides a moment after it leaves", async () => {
  const { listeners, handlers, windows, fromPage } = harness();
  listeners.get("bot-dock:feed")(fromPage, feed([bot("a"), bot("b")], { chat: labels, autoHide: true }));
  await settle();
  const [win] = windows, fromDock = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
  const act = (action) => handlers.get("bot-dock:act")(fromDock, action);
  assert.equal(win.bounds.width, BOT_DOCK.strip);
  assert.equal(await act({ kind: "reveal" }), true);
  assert.equal(win.bounds.width, BOT_DOCK.width);
  assert.equal(await act({ kind: "leave" }), true);
  await new Promise((resolve) => setTimeout(resolve, BOT_DOCK.hideMs + 50));
  assert.equal(win.bounds.width, BOT_DOCK.strip);
  await act({ kind: "reveal" });
  await act({ kind: "toggle", botId: "a" });
  await act({ kind: "leave" });
  await new Promise((resolve) => setTimeout(resolve, BOT_DOCK.hideMs + 50));
  assert.equal(win.bounds.width, BOT_DOCK.width + BOT_DOCK.gap + BOT_DOCK.panel);
  assert.equal(validDockFeed(feed([bot("a")], { autoHide: "yes" })), null);
});
