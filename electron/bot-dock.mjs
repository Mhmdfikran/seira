import { fileURLToPath } from "node:url";

// The pinned-bot dock above other apps: a slim always-on-top window on the screen's right edge. The main window's page
// sends the pinned bots; a click raises the main window on that bot's chat.

export const BOT_DOCK = Object.freeze({ width: 60, item: 48, pad: 8, maxBots: 12, idMax: 80, nameMax: 80, labelMax: 160 });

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
  const bots = [], seen = new Set();
  for (const raw of value.bots) {
    if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !ID.test(raw.id) || seen.has(raw.id)) return null;
    const name = text(raw.name, BOT_DOCK.nameMax), aria = text(raw.aria, BOT_DOCK.labelMax);
    if (name === null || aria === null) return null;
    if (raw.avatarUrl != null && (typeof raw.avatarUrl !== "string" || !AVATAR.test(raw.avatarUrl))) return null;
    if (raw.color != null && (typeof raw.color !== "string" || !HEX.test(raw.color))) return null;
    if (![raw.working, raw.waiting, raw.unread].every((flag) => typeof flag === "boolean")) return null;
    seen.add(raw.id);
    bots.push({ id: raw.id, name, aria, avatarUrl: raw.avatarUrl ?? null, color: raw.color ?? null, working: raw.working, waiting: raw.waiting, unread: raw.unread });
  }
  return { version: 1, on: true, label, bots };
}

/** Flush with the right edge of the work area, centred top to bottom, as tall as its bots. */
export function dockBounds(display, count) {
  const area = display.workArea;
  const height = Math.min(area.height, BOT_DOCK.pad * 2 + Math.max(1, count) * BOT_DOCK.item);
  return {
    x: Math.round(area.x + area.width - BOT_DOCK.width),
    y: Math.round(area.y + (area.height - height) / 2),
    width: BOT_DOCK.width,
    height: Math.round(height),
  };
}

export const BOT_DOCK_PAGE_CSP = "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

const STYLE = `
:root{color-scheme:dark}
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font:12px/16px -apple-system,BlinkMacSystemFont,system-ui,sans-serif;-webkit-user-select:none;user-select:none}
#dock{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;gap:0;padding:8px 0;background:#121316;border-radius:16px 0 0 16px;box-shadow:inset 1px 0 0 rgba(255,255,255,.08),inset 0 1px 0 rgba(255,255,255,.05),inset 0 -1px 0 rgba(255,255,255,.05);overflow-y:auto;scrollbar-width:none}
#dock::-webkit-scrollbar{display:none}
button{position:relative;flex:none;width:44px;height:44px;margin:2px 0;padding:0;border:0;border-radius:12px;background:transparent;display:grid;place-items:center;cursor:pointer;transition:background 120ms}
button:hover{background:rgba(255,255,255,.08)}
button:focus-visible{outline:2px solid #4f8dff;outline-offset:1px}
.face{width:36px;height:36px;border-radius:10px;overflow:hidden;display:grid;place-items:center;font-weight:600;font-size:15px;color:#fff;background:#2a2c31}
.face img{width:100%;height:100%;object-fit:cover}
.dot{position:absolute;width:10px;height:10px;border-radius:50%;box-shadow:0 0 0 2px #121316}
.un{top:3px;right:3px;background:#ff2a57}
.wk{bottom:3px;right:3px;background:#3ccf8e}
.wt{bottom:3px;right:3px;background:#f5a524}
@media (prefers-reduced-motion:reduce){button{transition:none}}
`;

const SCRIPT = `
const root = document.getElementById("dock");
function render(data) {
  root.setAttribute("aria-label", data.label);
  root.replaceChildren(...data.bots.map((bot) => {
    const button = document.createElement("button");
    button.type = "button";
    button.title = bot.name;
    button.setAttribute("aria-label", bot.aria);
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
    button.addEventListener("click", () => { window.dock.open(bot.id); });
    return button;
  }));
}
`;

export function botDockPageHtml() {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${BOT_DOCK_PAGE_CSP}"><style>${STYLE}</style></head><body><nav id="dock"></nav><script>${SCRIPT}</script></body></html>`;
}

/**
 * Takes the pinned bots the main window's page sends on `bot-dock:feed` and shows them above other apps.
 * `revealChat({ botId })`: raises the main window on that bot. On Wayland an app has no window position and no
 * always-on-top, so `bot-dock:supported` answers false there and the page keeps the dock inside its window.
 */
export function installBotDock({ ipcMain, screen, BrowserWindow, nativeImage, fetch, getMainWindow, revealChat, platform = process.platform, isWayland = false, setTimer = setTimeout, preload = fileURLToPath(new URL("./bot-dock-preload.cjs", import.meta.url)) }) {
  let win = null, loaded = false, feed = null, pageOrigin = null, tracking = null;
  const watched = new WeakSet(), avatars = new Map(), loading = new Set();
  const live = (target) => Boolean(target) && !target.isDestroyed();
  const page = () => { const main = getMainWindow(); return live(main) ? main : null; };

  const fromMainFrame = (event) => {
    const contents = page()?.webContents, frame = event.senderFrame;
    return Boolean(contents && frame && event.sender === contents && frame === contents.mainFrame);
  };
  const askingOrigin = (event) => {
    if (!fromMainFrame(event)) return null;
    const contents = event.sender, origin = originOf(event.senderFrame.url);
    return origin && !contents.isLoadingMainFrame() && originOf(contents.getURL()) === origin ? origin : null;
  };
  const fromDock = (event) => live(win) && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame;

  function display() {
    const main = page();
    return main ? screen.getDisplayMatching(main.getBounds()) : screen.getPrimaryDisplay();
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

  function create() {
    const target = new BrowserWindow({
      ...(platform === "darwin" ? { type: "panel" } : {}),
      ...dockBounds(display(), feed.bots.length),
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
    target.webContents.on("did-finish-load", () => { if (win === target) { loaded = true; draw(); } });
    target.webContents.on("render-process-gone", () => { if (win === target) close(); });
    target.on("closed", () => { if (win === target) { win = null; loaded = false; untrack(); } });
    tracking = () => place();
    for (const name of SCREEN_EVENTS) screen.on(name, tracking);
    target.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(botDockPageHtml())}`).catch(() => {});
    return target;
  }

  function place() {
    if (live(win) && feed) win.setBounds(dockBounds(display(), feed.bots.length));
  }

  function draw() {
    if (!feed?.on || feed.bots.length === 0) { close(); return; }
    if (!live(win)) { win = create(); loaded = false; }
    if (!loaded) return;
    place();
    const bots = feed.bots.map((bot) => ({ ...bot, picture: avatarFor(bot.avatarUrl) }));
    win.webContents.executeJavaScript(`render(${JSON.stringify({ label: feed.label, bots })})`).catch(() => {});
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
    win = null; loaded = false;
    untrack();
    if (live(target)) target.destroy();
  }

  function forget() {
    feed = null;
    close();
  }

  function watch(contents) {
    if (watched.has(contents)) return;
    watched.add(contents);
    const main = page();
    main?.on?.("move", place);
    main?.once?.("closed", forget);
    contents.on("did-start-navigation", (details) => { if (details?.isMainFrame && !details.isSameDocument) forget(); });
    contents.on("render-process-gone", forget);
  }

  ipcMain.handle("bot-dock:supported", (event) => fromMainFrame(event) && !isWayland);
  ipcMain.on("bot-dock:feed", (event, raw) => {
    if (isWayland) return;
    const origin = askingOrigin(event);
    if (!origin) return;
    const clean = validDockFeed(raw);
    if (!clean) return;
    if (origin !== pageOrigin) { pageOrigin = origin; avatars.clear(); loading.clear(); }
    watch(event.sender);
    feed = clean;
    draw();
  });
  ipcMain.handle("bot-dock:open", (event, botId) => {
    if (!fromDock(event) || typeof botId !== "string" || !feed?.bots.some((bot) => bot.id === botId)) return false;
    revealChat({ botId });
    return true;
  });

  return {
    visible: () => live(win) && win.isVisible(),
    destroy: forget,
  };
}
