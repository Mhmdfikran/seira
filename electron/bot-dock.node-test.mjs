import { strict as assert } from "node:assert";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { BOT_DOCK, botDockPageHtml, dockBounds, installBotDock, validDockFeed } from "./bot-dock.mjs";

const bot = (id, extra = {}) => ({ id, name: `Bot ${id}`, aria: `Bot ${id}`, avatarUrl: null, color: null, working: false, waiting: false, unread: false, ...extra });
const feed = (bots, extra = {}) => ({ version: 1, on: true, label: "Pinned bots", bots, ...extra });

test("validDockFeed keeps a clean feed and turns off with on: false", () => {
  assert.deepEqual(validDockFeed(feed([bot("a", { unread: true, color: "#112233", avatarUrl: "/api/attachments/x1.png" })])).bots[0],
    { ...bot("a"), unread: true, color: "#112233", avatarUrl: "/api/attachments/x1.png" });
  assert.deepEqual(validDockFeed({ version: 1, on: false }), { version: 1, on: false, label: "", bots: [] });
});

test("validDockFeed drops a feed with any bad field", () => {
  for (const bad of [
    null, { version: 2, on: true }, feed([bot("a b")]), feed([bot("a"), bot("a")]), feed([bot("a", { name: "" })]),
    feed([bot("a", { avatarUrl: "https://elsewhere.test/a.png" })]), feed([bot("a", { color: "red" })]), feed([bot("a", { working: "yes" })]),
    feed(Array.from({ length: BOT_DOCK.maxBots + 1 }, (_, index) => bot(`b${index}`))), feed([], { label: "" }),
  ]) assert.equal(validDockFeed(bad), null);
});

test("dockBounds sits flush with the right edge and centres its bots", () => {
  const display = { workArea: { x: 0, y: 30, width: 1920, height: 1050 } };
  assert.deepEqual(dockBounds(display, 3), { x: 1920 - BOT_DOCK.width, y: 30 + Math.round((1050 - 160) / 2), width: BOT_DOCK.width, height: 160 });
  assert.equal(dockBounds({ workArea: { x: 0, y: 0, width: 800, height: 100 } }, 12).height, 100);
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
  }
  const pageFrame = { url: "http://127.0.0.1:5000/" };
  const page = Object.assign(new EventEmitter(), { mainFrame: pageFrame, isLoadingMainFrame: () => false, getURL: () => "http://127.0.0.1:5000/" });
  const mainWindow = Object.assign(new EventEmitter(), { webContents: page, isDestroyed: () => false, getBounds: () => ({ x: 0, y: 0, width: 800, height: 600 }) });
  const dock = installBotDock({ ipcMain, screen, BrowserWindow, nativeImage: {}, fetch: async () => ({ ok: false }), getMainWindow: () => mainWindow, revealChat: (target) => revealed.push(target), isWayland, x11Available, createHelperDock });
  const fromPage = { sender: page, senderFrame: pageFrame };
  return { dock, handlers, listeners, windows, revealed, fromPage, page };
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
  assert.equal(win.bounds.height, BOT_DOCK.pad * 2 + 2 * BOT_DOCK.item);
  const fromDock = { sender: win.webContents, senderFrame: win.webContents.mainFrame };
  assert.equal(await handlers.get("bot-dock:open")(fromDock, "b"), true);
  assert.equal(await handlers.get("bot-dock:open")(fromDock, "zzz"), false);
  assert.equal(await handlers.get("bot-dock:open")(fromPage, "a"), false);
  assert.deepEqual(revealed, [{ botId: "b" }]);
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
  assert.equal(hooks.onAct("a"), true);
  assert.equal(hooks.onAct("b"), false);
  assert.equal(hooks.onAct({ botId: "a" }), false);
  assert.deepEqual(revealed, [{ botId: "a" }]);
  listeners.get("bot-dock:feed")(fromPage, { version: 1, on: false });
  assert.deepEqual(sent.at(-1), ["hide"]);
  hooks.onFail();
  assert.equal(await handlers.get("bot-dock:supported")(fromPage), false);
});
