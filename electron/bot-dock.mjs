import { fileURLToPath } from "node:url";

// The pinned-bot dock above other apps: a slim always-on-top window on the screen's right edge. The main window's page
// sends the pinned bots; a click opens a mini chat beside the dock, and "Open chat" raises the main window on that bot.

export const BOT_DOCK = Object.freeze({
  width: 78, item: 58, end: 34, flare: 60, strip: 10, gap: 26, panel: 400, panelHeight: 560, neck: 46,
  maxBots: 12, idMax: 80, nameMax: 80, labelMax: 160, recent: 5, recentText: 600, sendMax: 4000, hideMs: 700,
});

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const AVATAR = /^\/api\/attachments\/[A-Za-z0-9_-]+\.(?:png|jpe?g|gif|webp)$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
const AVATAR_PX = 72, AVATAR_CACHE = 32, AVATAR_WAIT_MS = 1_500;
const ON_TOP_AGAIN_MS = 300;
const SCREEN_EVENTS = Object.freeze(["display-metrics-changed", "display-added", "display-removed"]);

const text = (value, max) => (typeof value === "string" && value.trim() && value.length <= max ? value.trim() : null);
const originOf = (url) => { try { return new URL(url).origin; } catch { return null; } };

/** The page's feed, checked field by field; anything off drops the whole feed. `on: false` takes the dock away. */
export function validDockFeed(value) {
  if (!value || typeof value !== "object" || value.version !== 1 || typeof value.on !== "boolean") return null;
  if (!value.on) return { version: 1, on: false, label: "", bots: [] };
  const label = text(value.label, BOT_DOCK.labelMax);
  if (label === null || !Array.isArray(value.bots) || value.bots.length > BOT_DOCK.maxBots) return null;
  const chat = chatLabels(value.chat);
  if (value.chat !== undefined && chat === null) return null;
  const bots = [], seen = new Set();
  for (const raw of value.bots) {
    if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !ID.test(raw.id) || seen.has(raw.id)) return null;
    const name = text(raw.name, BOT_DOCK.nameMax), aria = text(raw.aria, BOT_DOCK.labelMax);
    if (name === null || aria === null) return null;
    if (raw.avatarUrl != null && (typeof raw.avatarUrl !== "string" || !AVATAR.test(raw.avatarUrl))) return null;
    if (raw.color != null && (typeof raw.color !== "string" || !HEX.test(raw.color))) return null;
    if (![raw.working, raw.waiting, raw.unread].every((flag) => typeof flag === "boolean")) return null;
    const placeholder = raw.placeholder === undefined ? name : text(raw.placeholder, BOT_DOCK.labelMax);
    const recent = recentOf(raw.recent);
    if (placeholder === null || recent === null) return null;
    seen.add(raw.id);
    bots.push({ id: raw.id, name, aria, avatarUrl: raw.avatarUrl ?? null, color: raw.color ?? null, working: raw.working, waiting: raw.waiting, unread: raw.unread, placeholder, recent });
  }
  if (value.autoHide !== undefined && typeof value.autoHide !== "boolean") return null;
  return { version: 1, on: true, label, bots, chat, autoHide: value.autoHide === true };
}

function chatLabels(value) {
  if (!value || typeof value !== "object") return null;
  const labels = {};
  for (const key of ["open", "close", "send", "empty"]) {
    labels[key] = text(value[key], BOT_DOCK.labelMax);
    if (labels[key] === null) return null;
  }
  return labels;
}

function recentOf(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > BOT_DOCK.recent) return null;
  const recent = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object" || (entry.role !== "bot" && entry.role !== "user")) return null;
    if (typeof entry.text !== "string" || !entry.text.trim() || entry.text.length > BOT_DOCK.recentText) return null;
    recent.push({ role: entry.role, text: entry.text });
  }
  return recent;
}

/** The dock's height: its bots, and at each end the curve that leaves the screen edge. */
export function dockHeight(count) {
  return (Math.max(1, count) - 1) * BOT_DOCK.item + 2 * (BOT_DOCK.end + BOT_DOCK.flare);
}

/** Flush with the right edge of the work area and centred top to bottom. `mode`: "dock"; "chat", which grows to the
 * left by the panel and at least to the panel's height; or "strip", the thin edge left while the dock hides. */
export function dockBounds(display, count, mode = "dock") {
  const area = display.workArea, dock = dockHeight(count);
  const height = Math.min(area.height, mode === "chat" ? Math.max(dock, BOT_DOCK.panelHeight) : dock);
  const wide = mode === "chat" ? BOT_DOCK.width + BOT_DOCK.gap + BOT_DOCK.panel : mode === "strip" ? BOT_DOCK.strip : BOT_DOCK.width;
  const width = Math.min(area.width, wide);
  return {
    x: Math.round(area.x + area.width - width),
    y: Math.round(area.y + (area.height - height) / 2),
    width: Math.round(width),
    height: Math.round(height),
  };
}

export const BOT_DOCK_PAGE_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

const STYLE = `
:root{color-scheme:dark}
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font:14px/21px -apple-system,BlinkMacSystemFont,system-ui,sans-serif;color:#ececee}
#shape{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
#shape path{fill:#0e0f11}
#shape .handle{fill:rgba(255,255,255,.35)}
#dock{position:absolute;top:0;right:0;bottom:0;-webkit-user-select:none;user-select:none}
#dock button{position:absolute;padding:0;border:0;border-radius:16px;background:transparent;display:grid;place-items:center;cursor:pointer;transition:background 140ms,transform 180ms}
#dock button:hover{transform:scale(1.06)}
#dock button[aria-pressed=true]{background:rgba(255,255,255,.08)}
button:focus-visible,textarea:focus-visible{outline:2px solid #4f8dff;outline-offset:1px}
.face{width:100%;height:100%;display:grid;place-items:center}
.face img{width:100%;height:100%;object-fit:contain}
.letter{width:76%;height:76%;border-radius:50%;display:grid;place-items:center;font-weight:600;font-size:17px;color:#fff;background:#3a3c42}
.dot{position:absolute;width:11px;height:11px;border-radius:50%;box-shadow:0 0 0 3px #0e0f11}
.un{top:3px;right:3px;background:#ff3b5c}
.wk{bottom:3px;right:3px;background:#3ccf8e}
.wt{bottom:3px;right:3px;background:#f5a524}
#panel{position:absolute;left:0;top:0;bottom:0;display:flex;flex-direction:column;animation:in 220ms cubic-bezier(.2,.9,.3,1.15)}
#panel[hidden]{display:none}
header{display:flex;align-items:center;gap:12px;padding:18px 14px 10px 20px}
#pface{width:38px;height:38px;flex:none}
#pname{flex:1;min-width:0;font-weight:600;font-size:16px;line-height:22px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.icon{width:36px;height:36px;border:0;border-radius:12px;background:transparent;color:#a3a3aa;display:grid;place-items:center;cursor:pointer}
.icon:hover{background:rgba(255,255,255,.07);color:#ececee}
#plist{flex:1;min-height:0;margin:0;padding:8px 18px 14px;list-style:none;overflow-y:auto;display:flex;flex-direction:column;gap:10px;scrollbar-width:none}
#plist::-webkit-scrollbar{display:none}
#plist li{max-width:84%;padding:11px 16px;border-radius:20px;white-space:pre-wrap;overflow-wrap:anywhere;background:#232326;line-height:22px}
#plist li.user{align-self:flex-end;background:#2c2c30;max-width:78%}
#plist li.empty{margin:auto;align-self:center;background:none;color:#8d8d94;text-align:center}
#pform{display:flex;align-items:flex-end;gap:8px;margin:4px 14px 16px;padding:6px 6px 6px 18px;background:#18181b;border-radius:24px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.16)}
#pin{flex:1;min-width:0;resize:none;border:0;background:transparent;color:inherit;font:inherit;font-size:15px;line-height:22px;padding:6px 0;max-height:110px;outline:none}
#pin::placeholder{color:#7a7a80}
#psend{width:36px;height:36px;border:0;border-radius:50%;background:#4a4a50;color:#9a9aa0;display:grid;place-items:center;cursor:pointer;transition:background 160ms,color 160ms}
#psend.ready{background:#f2f2f4;color:#0e0f11}
@keyframes in{from{opacity:0;transform:translateX(14px) scale(.97)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){#panel{animation:none}#dock button{transition:none}}
`;

const SCRIPT = `
const svgNs = "http://www.w3.org/2000/svg";
const shape = document.getElementById("shape"), root = document.getElementById("dock"), panel = document.getElementById("panel");
const list = document.getElementById("plist"), input = document.getElementById("pin"), nameEl = document.getElementById("pname"), face = document.getElementById("pface");
const openButton = document.getElementById("popen"), closeButton = document.getElementById("pclose"), sendButton = document.getElementById("psend");
let current = null, mode = "dock", inside = false;
const act = (action) => window.dock.act(action);
function faceOf(bot) {
  const box = document.createElement("span");
  box.className = "face";
  if (bot.picture) { const img = document.createElement("img"); img.alt = ""; img.src = bot.picture; box.append(img); }
  else { const letter = document.createElement("span"); letter.className = "letter"; letter.textContent = Array.from(bot.name)[0] || "?"; if (bot.color) letter.style.background = bot.color; box.append(letter); }
  return box;
}
function centers(count, height) {
  const top = height / 2 - ((count - 1) * G.item) / 2;
  return Array.from({ length: count }, (_, index) => top + index * G.item);
}
function addPath(d, cls) {
  const path = document.createElementNS(svgNs, "path");
  path.setAttribute("d", d);
  if (cls) path.setAttribute("class", cls);
  shape.append(path);
}
function drawShape(ys, active) {
  shape.replaceChildren();
  const w = innerWidth, h = innerHeight;
  if (mode === "strip") { addPath("M " + (w - 6) + " " + (h / 2 - 36) + " h 4 v 72 h -4 Z", "handle"); return; }
  const x = w - G.width, top = ys[0] - G.end, bottom = ys[ys.length - 1] + G.end, f = G.flare;
  // The dock leaves the screen edge along a long S curve at each end, and in the chat a neck with round ends joins it
  // to the panel, so the two read as one shape.
  addPath("M " + w + " " + (top - f) + " C " + w + " " + (top - f * 0.35) + " " + x + " " + (top - f * 0.45) + " " + x + " " + (top + 6)
    + " L " + x + " " + (bottom - 6) + " C " + x + " " + (bottom + f * 0.45) + " " + w + " " + (bottom + f * 0.35) + " " + w + " " + (bottom + f) + " Z");
  if (mode !== "chat" || active < 0) return;
  const r = 28, p = G.panel;
  addPath("M " + r + " 0 H " + (p - r) + " Q " + p + " 0 " + p + " " + r + " V " + (h - r) + " Q " + p + " " + h + " " + (p - r) + " " + h
    + " H " + r + " Q 0 " + h + " 0 " + (h - r) + " V " + r + " Q 0 0 " + r + " 0 Z");
  const x1 = p - 1, x2 = x + 1, rr = (x2 - x1) / 2, cy = ys[active], a = cy - G.neck / 2 - rr, b = cy + G.neck / 2 + rr;
  addPath("M " + x1 + " " + a + " A " + rr + " " + rr + " 0 0 0 " + x2 + " " + a + " L " + x2 + " " + b + " A " + rr + " " + rr + " 0 0 0 " + x1 + " " + b + " Z");
}
let last = null;
addEventListener("resize", () => { if (last) render(last); });
function render(data) {
  last = data;
  mode = data.mode;
  root.setAttribute("aria-label", data.label);
  root.style.width = G.width + "px";
  root.hidden = mode === "strip";
  const ys = centers(data.bots.length, innerHeight);
  const active = data.chat ? data.bots.findIndex((bot) => bot.id === data.chat.botId) : -1;
  drawShape(ys, active);
  root.replaceChildren(...data.bots.map((bot, index) => {
    const on = index === active, size = on ? 58 : 50;
    const button = document.createElement("button");
    button.type = "button";
    button.title = bot.name;
    button.setAttribute("aria-label", bot.aria);
    if (data.chat) button.setAttribute("aria-pressed", String(on));
    Object.assign(button.style, { width: size + "px", height: size + "px", left: (G.width - size) / 2 + "px", top: ys[index] - size / 2 + "px" });
    button.append(faceOf(bot));
    for (const [shown, cls] of [[bot.unread, "un"], [bot.waiting, "wt"], [!bot.waiting && bot.working, "wk"]]) {
      if (!shown) continue;
      const dot = document.createElement("span");
      dot.className = "dot " + cls;
      button.append(dot);
    }
    button.addEventListener("click", () => { act({ kind: "toggle", botId: bot.id }); });
    return button;
  }));
  const chat = data.chat;
  panel.hidden = !chat;
  panel.style.width = G.panel + "px";
  if (!chat) { current = null; return; }
  if (current !== chat.botId) { input.value = ""; current = chat.botId; ready(); setTimeout(() => input.focus(), 0); }
  const bot = data.bots[active];
  face.replaceChildren(faceOf(bot));
  nameEl.textContent = chat.name;
  openButton.title = chat.labels.open;
  openButton.setAttribute("aria-label", chat.labels.open);
  closeButton.title = chat.labels.close;
  closeButton.setAttribute("aria-label", chat.labels.close);
  sendButton.title = chat.labels.send;
  sendButton.setAttribute("aria-label", chat.labels.send);
  input.placeholder = chat.placeholder;
  input.setAttribute("aria-label", chat.placeholder);
  const stick = list.scrollHeight - list.scrollTop - list.clientHeight < 24;
  list.replaceChildren(...(chat.recent.length ? chat.recent.map((entry) => {
    const item = document.createElement("li");
    item.className = entry.role;
    item.textContent = entry.text;
    return item;
  }) : [Object.assign(document.createElement("li"), { className: "empty", textContent: chat.labels.empty })]));
  if (stick || list.dataset.bot !== chat.botId) list.scrollTop = list.scrollHeight;
  list.dataset.bot = chat.botId;
}
function ready() { sendButton.classList.toggle("ready", input.value.trim().length > 0); }
function send() {
  const text = input.value.trim();
  if (!text || !current) return;
  const botId = current;
  act({ kind: "send", botId, text }).then((ok) => { if (ok && current === botId && input.value.trim() === text) { input.value = ""; ready(); } });
}
input.addEventListener("input", ready);
input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); send(); }
  else if (event.key === "Escape") { event.preventDefault(); act({ kind: "close" }); }
});
sendButton.addEventListener("click", send);
openButton.addEventListener("click", () => { if (current) act({ kind: "open", botId: current }); });
closeButton.addEventListener("click", () => { act({ kind: "close" }); });
document.documentElement.addEventListener("mouseenter", () => { inside = true; act({ kind: "reveal" }); });
document.documentElement.addEventListener("mousemove", () => { if (!inside) { inside = true; act({ kind: "reveal" }); } });
document.documentElement.addEventListener("mouseleave", () => { inside = false; act({ kind: "leave" }); });
`;

const ICON = (body) => `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export function botDockPageHtml() {
  const geometry = { width: BOT_DOCK.width, item: BOT_DOCK.item, end: BOT_DOCK.end, flare: BOT_DOCK.flare, panel: BOT_DOCK.panel, neck: BOT_DOCK.neck };
  const panel = `<section id="panel" hidden><header><span id="pface"></span><span id="pname"></span>`
    + `<button type="button" class="icon" id="popen">${ICON('<path d="M14 4h6v6"/><path d="M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>')}</button>`
    + `<button type="button" class="icon" id="pclose">${ICON('<path d="M6 6l12 12M18 6L6 18"/>')}</button></header>`
    + `<ol id="plist" aria-live="polite"></ol>`
    + `<div id="pform"><textarea id="pin" rows="1" maxlength="${BOT_DOCK.sendMax}"></textarea>`
    + `<button type="button" id="psend">${ICON('<path d="M12 19V5M5 12l7-7 7 7"/>')}</button></div></section>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${BOT_DOCK_PAGE_CSP}"><style>${STYLE}</style></head>`
    + `<body><svg id="shape" aria-hidden="true"></svg>${panel}<nav id="dock"></nav><script>const G = ${JSON.stringify(geometry)};${SCRIPT}</script></body></html>`;
}

/**
 * The dock window itself: frameless, transparent, never focused, above other apps. `display()`: where it goes.
 * `render({ label, bots })` draws bots that already carry their `picture`; `hide()` closes it until the next render.
 * The same window runs in the main process, or in the X11 helper on Wayland (`runGlanceVisorHost`).
 */
export function createBotDockWindow({ BrowserWindow, screen, platform = process.platform, display = () => screen.getPrimaryDisplay(), setTimer = setTimeout, preload = fileURLToPath(new URL("./bot-dock-preload.cjs", import.meta.url)) }) {
  let win = null, loaded = false, view = null, tracking = null, focusedChat = null;
  const live = (target) => Boolean(target) && !target.isDestroyed();

  function create() {
    const target = new BrowserWindow({
      ...(platform === "darwin" ? { type: "panel" } : {}),
      ...dockBounds(display(), view.bots.length, view.mode),
      frame: false,
      transparent: true,
      backgroundColor: "#00000000",
      focusable: false,
      skipTaskbar: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      show: false,
      acceptFirstMouse: true,
      hiddenInMissionControl: true,
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false, preload },
    });
    target.excludedFromShownWindowsMenu = true;
    target.setAlwaysOnTop(true, "screen-saver");
    target.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    target.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    target.webContents.on("will-navigate", (event) => event.preventDefault());
    target.webContents.on("did-finish-load", () => { if (win === target) { loaded = true; paint(); } });
    target.webContents.on("render-process-gone", () => { if (win === target) close(); });
    target.on("closed", () => { if (win === target) { win = null; loaded = false; untrack(); } });
    tracking = () => place();
    for (const name of SCREEN_EVENTS) screen.on(name, tracking);
    target.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(botDockPageHtml())}`).catch(() => {});
    return target;
  }

  function place() {
    if (live(win) && view) win.setBounds(dockBounds(display(), view.bots.length, view.mode));
  }

  function paint() {
    if (!live(win) || !loaded || !view) return;
    place();
    // The dock never takes focus; the mini chat does, so its message box can take typing.
    const chatId = view.chat?.botId ?? null;
    if (chatId !== focusedChat) {
      win.setFocusable(Boolean(chatId));
      if (chatId) win.focus();
      focusedChat = chatId;
    }
    win.webContents.executeJavaScript(`render(${JSON.stringify(view)})`).catch(() => {});
    if (!win.isVisible()) {
      win.showInactive();
      // Electron/X11: a window that is not mapped yet drops the always-on-top flag, so it is set again once it is.
      const shown = win;
      setTimer(() => { if (live(shown)) shown.setAlwaysOnTop(true, "screen-saver"); }, ON_TOP_AGAIN_MS);
    }
  }

  function untrack() {
    if (tracking) for (const name of SCREEN_EVENTS) screen.removeListener(name, tracking);
    tracking = null;
  }

  function close() {
    const target = win;
    win = null; loaded = false; view = null; focusedChat = null;
    untrack();
    if (live(target)) target.destroy();
  }

  return {
    render(next) {
      if (!next || !Array.isArray(next.bots) || next.bots.length === 0) { close(); return; }
      view = next;
      if (!live(win)) { win = create(); loaded = false; }
      paint();
    },
    place,
    hide: close,
    close,
    setSize: () => false,
    contents: () => (live(win) ? win.webContents : null),
    visible: () => live(win) && win.isVisible(),
  };
}

/**
 * Takes the pinned bots the main window's page sends on `bot-dock:feed` and shows them above other apps.
 * `revealChat({ botId })`: raises the main window on that bot. Wayland gives an app no window position and no
 * always-on-top, so there the dock runs in the X11 helper that `createHelperDock(hooks)` starts, like Glance does.
 * Without an X11 display, `bot-dock:supported` answers false and the page keeps the dock inside its window.
 */
export function installBotDock({ ipcMain, screen, BrowserWindow, nativeImage, fetch, getMainWindow, revealChat, platform = process.platform, isWayland = false, x11Available = false, createHelperDock = null, setTimer = setTimeout, clearTimer = clearTimeout, createWindow = createBotDockWindow }) {
  let dock = null, helper = false, helperFailed = false, feed = null, pageOrigin = null, openBot = null, revealed = false, hideTimer = null;
  const watched = new WeakSet(), avatars = new Map(), loading = new Set();
  const live = (target) => Boolean(target) && !target.isDestroyed();
  const page = () => { const main = getMainWindow(); return live(main) ? main : null; };
  const helperUsable = () => isWayland && x11Available && Boolean(createHelperDock) && !helperFailed;
  const supported = () => !isWayland || helperUsable();

  const fromMainFrame = (event) => {
    const contents = page()?.webContents, frame = event.senderFrame;
    return Boolean(contents && frame && event.sender === contents && frame === contents.mainFrame);
  };
  const askingOrigin = (event) => {
    if (!fromMainFrame(event)) return null;
    const contents = event.sender, origin = originOf(event.senderFrame.url);
    return origin && !contents.isLoadingMainFrame() && originOf(contents.getURL()) === origin ? origin : null;
  };
  const fromDock = (event) => {
    const contents = !helper ? dock?.contents() : null;
    return Boolean(contents && event.sender === contents && event.senderFrame === contents.mainFrame);
  };

  function display() {
    const main = page();
    return main ? screen.getDisplayMatching(main.getBounds()) : screen.getPrimaryDisplay();
  }

  const pinned = (botId) => (typeof botId === "string" && feed?.bots.find((bot) => bot.id === botId)) || null;

  /** One action from the dock page: toggle or close the mini chat, open the bot in the main window, or send a text. */
  function stopHide() { if (hideTimer) clearTimer(hideTimer); hideTimer = null; }

  /** With auto-hide on, the dock slides back to the thin edge a moment after the pointer leaves it. */
  function hideSoon() {
    stopHide();
    if (!feed?.autoHide || openBot) return;
    hideTimer = setTimer(() => { hideTimer = null; if (!openBot && revealed) { revealed = false; draw(); } }, BOT_DOCK.hideMs);
    hideTimer?.unref?.();
  }

  function act(raw) {
    if (!raw || typeof raw !== "object") return false;
    if (raw.kind === "reveal") { stopHide(); if (!revealed) { revealed = true; draw(); } return true; }
    if (raw.kind === "leave") { hideSoon(); return true; }
    if (raw.kind === "close") { openBot = null; draw(); hideSoon(); return true; }
    const bot = pinned(raw.botId);
    if (!bot) return false;
    if (raw.kind === "toggle" && feed.chat) { openBot = openBot === bot.id ? null : bot.id; draw(); return true; }
    if (raw.kind === "toggle" || raw.kind === "open") { openBot = null; draw(); revealChat({ botId: bot.id }); return true; }
    if (raw.kind !== "send" || openBot !== bot.id || typeof raw.text !== "string") return false;
    const message = raw.text.trim(), contents = page()?.webContents;
    if (!message || message.length > BOT_DOCK.sendMax || !contents || originOf(contents.getURL()) !== pageOrigin) return false;
    contents.send("bot-dock:send", { botId: bot.id, text: message });
    return true;
  }

  function avatarFor(url) {
    if (!url || !pageOrigin) return null;
    let href;
    try { href = new URL(url, pageOrigin).href; } catch { return null; }
    if (avatars.has(href)) return avatars.get(href);
    if (!loading.has(href)) {
      loading.add(href);
      const origin = pageOrigin;
      void (async () => {
        let picture = null;
        try {
          const answer = await fetch(href, { signal: AbortSignal.timeout(AVATAR_WAIT_MS) });
          const image = answer.ok ? nativeImage.createFromBuffer(Buffer.from(await answer.arrayBuffer())) : null;
          if (image && !image.isEmpty()) picture = image.resize({ width: AVATAR_PX, height: AVATAR_PX, quality: "best" }).toDataURL();
        } catch { picture = null; }
        loading.delete(href);
        if (origin !== pageOrigin) return;
        avatars.set(href, picture);
        while (avatars.size > AVATAR_CACHE) avatars.delete(avatars.keys().next().value);
        if (picture) draw();
      })();
    }
    return null;
  }

  function ensureDock() {
    if (dock) return dock;
    if (isWayland) {
      helper = true;
      dock = createHelperDock({
        onAct: (action) => act(action),
        onFail: () => { helperFailed = true; dock = null; helper = false; },
      });
    } else {
      helper = false;
      dock = createWindow({ BrowserWindow, screen, platform, display, setTimer });
    }
    return dock;
  }

  function draw() {
    if (!feed?.on || feed.bots.length === 0) { dock?.hide(); return; }
    if (!supported()) return;
    const bots = feed.bots.map(({ recent: _recent, placeholder: _placeholder, ...bot }) => ({ ...bot, picture: avatarFor(bot.avatarUrl) }));
    const open = feed.chat && pinned(openBot);
    const chat = open ? { botId: open.id, name: open.name, placeholder: open.placeholder, recent: open.recent, labels: feed.chat } : null;
    const mode = chat ? "chat" : feed.autoHide && !revealed ? "strip" : "dock";
    ensureDock()?.render({ label: feed.label, bots, chat, mode });
  }

  function forget() {
    feed = null; openBot = null; revealed = false; stopHide();
    dock?.hide();
  }

  function watch(contents) {
    if (watched.has(contents)) return;
    watched.add(contents);
    const main = page();
    main?.on?.("move", () => dock?.place?.());
    main?.once?.("closed", forget);
    contents.on("did-start-navigation", (details) => { if (details?.isMainFrame && !details.isSameDocument) forget(); });
    contents.on("render-process-gone", forget);
  }

  ipcMain.handle("bot-dock:supported", (event) => fromMainFrame(event) && supported());
  ipcMain.on("bot-dock:feed", (event, raw) => {
    const origin = askingOrigin(event);
    if (!origin) return;
    const clean = validDockFeed(raw);
    if (!clean) return;
    if (origin !== pageOrigin) { pageOrigin = origin; avatars.clear(); loading.clear(); }
    watch(event.sender);
    feed = clean;
    if (!pinned(openBot) || !feed.chat) openBot = null;
    draw();
  });
  ipcMain.handle("bot-dock:act", (event, action) => fromDock(event) && act(action));

  return {
    visible: () => dock?.visible() === true,
    destroy() {
      feed = null; openBot = null; stopHide();
      dock?.close();
      dock = null;
    },
  };
}
