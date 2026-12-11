// @vitest-environment happy-dom
import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/analytics", () => ({ track: vi.fn() }));

const stored = new Map<string, string>();
vi.stubGlobal("localStorage", { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => void stored.set(key, String(value)),
  removeItem: (key: string) => void stored.delete(key) });
let aboveApps = false;
vi.stubGlobal("ogb", { botDock: { supported: () => Promise.resolve(aboveApps), feed: vi.fn() } });
const { BotDockRow } = await import("./AppSettingsRows");
const { BOT_DOCK_AUTO_HIDE_KEY, BOT_DOCK_KEY, BOT_DOCK_PLACE_KEY, setBotDock, setBotDockPlace } = await import("@/lib/sidebar-preferences");
const { setLocale, t } = await import("@/lib/i18n");

let host: HTMLDivElement;
let root: Root;
const toggle = () => host.querySelector<HTMLButtonElement>('button[role="switch"]')!;

beforeEach(() => {
  setLocale("en");
  stored.clear();
  setBotDock(false);
  setBotDockPlace("screen");
  stored.clear();
  aboveApps = false;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(BotDockRow)));
});
afterEach(() => {
  flushSync(() => root.unmount());
  host.remove();
});

describe("the pinned bots on the right setting", () => {
  it("is off until the person turns it on, and says what the strip needs", () => {
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(toggle().getAttribute("aria-label")).toBe(t("settings.botDock.title"));
    expect(host.textContent).toContain(t("settings.botDock.short"));
    expect(t("settings.botDock.short")).toMatch(/pin a bot/i);
    expect(stored.has(BOT_DOCK_KEY)).toBe(false);
  });

  it("writes the choice on this device and turns it off again", () => {
    flushSync(() => toggle().click());
    expect(toggle().getAttribute("aria-checked")).toBe("true");
    expect(stored.get(BOT_DOCK_KEY)).toBe("true");
    flushSync(() => toggle().click());
    expect(toggle().getAttribute("aria-checked")).toBe("false");
    expect(stored.get(BOT_DOCK_KEY)).toBe("false");
  });

  it("offers above other apps or in the window once it is on, where the app can keep it on top", async () => {
    flushSync(() => root.unmount());
    aboveApps = true;
    setBotDock(true);
    root = createRoot(host);
    flushSync(() => root.render(createElement(BotDockRow)));
    await vi.waitFor(() => expect(host.querySelector("select")).not.toBeNull());
    const select = host.querySelector("select")!;
    expect(select.value).toBe("screen");
    expect(select.getAttribute("aria-label")).toBe(t("settings.botDock.place.title"));
    const hide = () => host.querySelector<HTMLElement>(`[aria-label="${t("settings.botDock.autoHide.title")}"]`);
    expect(hide()?.getAttribute("aria-checked")).toBe("false");
    flushSync(() => hide()!.click());
    expect(stored.get(BOT_DOCK_AUTO_HIDE_KEY)).toBe("1");
    select.value = "window";
    flushSync(() => select.dispatchEvent(new Event("change", { bubbles: true })));
    expect(stored.get(BOT_DOCK_PLACE_KEY)).toBe("window");
    expect(hide()).toBeNull();
  });

  it("shows no place choice in a browser or on Wayland", async () => {
    flushSync(() => toggle().click());
    await Promise.resolve();
    expect(host.querySelector("select")).toBeNull();
  });
});
