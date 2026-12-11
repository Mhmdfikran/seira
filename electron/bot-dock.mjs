import { fileURLToPath } from "node:url";

// The pinned-bot dock above other apps: a slim always-on-top window on the screen's right edge. The main window's page
// sends the pinned bots; a click opens a mini chat beside the dock, and "Open chat" raises the main window on that bot.

export const BOT_DOCK = Object.freeze({ width: 60, item: 48, pad: 8, maxBots: 12, idMax: 80, nameMax: 80, labelMax: 160, panel: 340, gap: 8, panelHeight: 460, recent: 5, recentText: 600, sendMax: 4000 });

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
  return { version: 1, on: true, label, bots, chat };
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

/** Flush with the right edge of the work area, centred top to bottom, as tall as its bots. With the mini chat open it
 * grows to the left by the panel and at least to the panel's height. */
export function dockBounds(display, count, chat = false) {
  const area = display.workArea;
  const strip = BOT_DOCK.pad * 2 + Math.max(1, count) * BOT_DOCK.item;
  const height = Math.min(area.height, chat ? Math.max(strip, BOT_DOCK.panelHeight) : strip);
  const width = Math.min(area.width, chat ? BOT_DOCK.width + BOT_DOCK.gap + BOT_DOCK.panel : BOT_DOCK.width);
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
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font:13px/18px -apple-system,BlinkMacSystemFont,system-ui,sans-serif;color:#e8e9ec}
#wrap{display:flex;align-items:center;justify-content:flex-end;gap:8px;height:100%}
#dock{flex:none;width:60px;max-height:100%;display:flex;flex-direction:column;align-items:center;padding:8px 0;background:#121316;border-radius:16px 0 0 16px;box-shadow:inset 1px 0 0 rgba(255,255,255,.08),inset 0 1px 0 rgba(255,255,255,.05),inset 0 -1px 0 rgba(255,255,255,.05);overflow-y:auto;scrollbar-width:none;-webkit-user-select:none;user-select:none}
#dock::-webkit-scrollbar{display:none}
#dock button{position:relative;flex:none;width:44px;height:44px;margin:2px 0;padding:0;border:0;border-radius:12px;background:transparent;display:grid;place-items:center;cursor:pointer;transition:background 120ms}
#dock button:hover,#dock button[aria-pressed=true]{background:rgba(255,255,255,.1)}
button:focus-visible,textarea:focus-visible{outline:2px solid #4f8dff;outline-offset:1px}
.face{width:36px;height:36px;border-radius:10px;overflow:hidden;display:grid;place-items:center;font-weight:600;font-size:15px;color:#fff;background:#2a2c31}
.face img{width:100%;height:100%;object-fit:cover}
.dot{position:absolute;width:10px;height:10px;border-radius:50%;box-shadow:0 0 0 2px #121316}
.un{top:3px;right:3px;background:#ff2a57}
.wk{bottom:3px;right:3px;background:#3ccf8e}
.wt{bottom:3px;right:3px;background:#f5a524}
#panel{flex:1;min-width:0;height:100%;display:flex;flex-direction:column;background:#17181c;border-radius:16px;box-shadow:inset 0 0 0 1px rgba(255,255,255,.08)}
#panel[hidden]{display:none}
header{display:flex;align-items:center;gap:8px;padding:10px 10px 10px 14px;border-bottom:1px solid rgba(255,255,255,.06)}
#pname{flex:1;min-width:0;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
header button,#psend{border:0;border-radius:8px;background:rgba(255,255,255,.08);color:inherit;font:inherit;cursor:pointer;padding:4px 10px}
header button:hover,#psend:hover{background:rgba(255,255,255,.14)}
#pclose{width:28px;padding:4px 0;font-size:16px;line-height:18px}
#plist{flex:1;min-height:0;margin:0;padding:12px;list-style:none;overflow-y:auto;display:flex;flex-direction:column;gap:8px}
#plist li{max-width:85%;padding:7px 10px;border-radius:12px;white-space:pre-wrap;overflow-wrap:anywhere;background:#24262b}
#plist li.user{align-self:flex-end;background:#2b4c8f}
#plist li.empty{align-self:center;background:none;color:#8b8e96}
#pform{display:flex;gap:8px;align-items:flex-end;padding:10px;border-top:1px solid rgba(255,255,255,.06)}
#pin{flex:1;min-width:0;resize:none;border:0;border-radius:10px;background:#0f1013;color:inherit;font:inherit;padding:8px 10px;max-height:96px}
#psend{background:#3a6ff7;padding:8px 12px}
#psend:hover{background:#4f7ff8}
@media (prefers-reduced-motion:reduce){#dock button{transition:none}}
`;

const SCRIPT = `
const root = document.getElementById("dock"), panel = document.getElementById("panel"), list = document.getElementById("plist");
const input = document.getElementById("pin"), nameEl = document.getElementById("pname");
const openButton = document.getElementById("popen"), closeButton = document.getElementById("pclose"), sendButton = document.getElementById("psend");
let current = null;
const act = (action) => window.dock.act(action);
function render(data) {
  root.setAttribute("aria-label", data.label);
  root.replaceChildren(...data.bots.map((bot) => {
    const button = document.createElement("button");
    button.type = "button";
    button.title = bot.name;
    button.setAttribute("aria-label", bot.aria);
    if (data.chat) button.setAttribute("aria-pressed", String(data.chat.botId === bot.id));
    const face = document.createElement("span");
    face.className = "face";
    if (bot.picture) { const img = document.createElement("img"); img.alt = ""; img.src = bot.picture; face.append(img); }
    else { face.textContent = Array.from(bot.name)[0] || "?"; if (bot.color) face.style.background = bot.color; }
    button.append(face);
    for (const [on, cls] of [[bot.unread, "un"], [bot.waiting, "wt"], [!bot.waiting && bot.working, "wk"]]) {
      if (!on) continue;
      const dot = document.createElement("span");
      dot.className = "dot " + cls;
      button.append(dot);
    }
    button.addEventListener("click", () => { act({ kind: "toggle", botId: bot.id }); });
    return button;
  }));
  const chat = data.chat;
  panel.hidden = !chat;
  if (!chat) { current = null; return; }
  if (current !== chat.botId) { input.value = ""; current = chat.botId; setTimeout(() => input.focus(), 0); }
  nameEl.textContent = chat.name;
  openButton.textContent = chat.labels.open;
  closeButton.title = chat.labels.close;
  closeButton.setAttribute("aria-label", chat.labels.close);
  sendButton.textContent = chat.labels.send;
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
function send() {
  const text = input.value.trim();
  if (!text || !current) return;
  const botId = current;
  act({ kind: "send", botId, text }).then((ok) => { if (ok && current === botId && input.value.trim() === text) input.value = ""; });
}
input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); send(); }
  else if (event.key === "Escape") { event.preventDefault(); act({ kind: "close" }); }
});
sendButton.addEventListener("click", send);
openButton.addEventListener("click", () => { if (current) act({ kind: "open", botId: current }); });
closeButton.addEventListener("click", () => { act({ kind: "close" }); });
`;

export function botDockPageHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${BOT_DOCK_PAGE_CSP}"><style>${STYLE}</style></head><body><div id="wrap"><section id="panel" hidden><header><span id="pname"></span><button type="button" id="popen"></button><button type="button" id="pclose">×</button></header><ol id="plist" aria-live="polite"></ol><div id="pform"><textarea id="pin" rows="1" maxlength="${BOT_DOCK.sendMax}"></textarea><button type="button" id="psend"></button></div></section><nav id="dock"></nav></div><script>${SCRIPT}</script></body></html>`;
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
      ...dockBounds(display(), view.bots.length, Boolean(view.chat)),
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
    if (live(win) && view) win.setBounds(dockBounds(display(), view.bots.length, Boolean(view.chat)));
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
export function installBotDock({ ipcMain, screen, BrowserWindow, nativeImage, fetch, getMainWindow, revealChat, platform = process.platform, isWayland = false, x11Available = false, createHelperDock = null, setTimer = setTimeout, createWindow = createBotDockWindow }) {
  let dock = null, helper = false, helperFailed = false, feed = null, pageOrigin = null, openBot = null;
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
  function act(raw) {
    if (!raw || typeof raw !== "object") return false;
    if (raw.kind === "close") { openBot = null; draw(); return true; }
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
    const href = new URL(url, pageOrigin).href;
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
    ensureDock()?.render({ label: feed.label, bots, chat });
  }

  function forget() {
    feed = null; openBot = null;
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
      feed = null; openBot = null;
      dock?.close();
      dock = null;
    },
  };
}
