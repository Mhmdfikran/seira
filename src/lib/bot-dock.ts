import { rankPinnedCircles } from "@/lib/pinned-circle-order";
import { partitionSidebarBots, type SidebarBot } from "@/lib/sidebar-layout";

export function botDockBots<T extends SidebarBot>(
  bots: T[],
  options: { viewerEmail: string | null | undefined; welcoming: string | null; order: readonly string[] },
): T[] {
  const { pinnedBots } = partitionSidebarBots(bots, { universalPins: true, viewerEmail: options.viewerEmail, welcoming: options.welcoming });
  return rankPinnedCircles(pinnedBots, options.order);
}

/** The strip is 3.5rem wide. Classes stay whole strings so Tailwind finds them; the bell steps in by the same width. */
export const BOT_DOCK_WIDTH_CLASS = "w-14";
export const BOT_DOCK_BELL_INSET_CLASS = "end-14";

/** What the page sends the desktop app for the dock above other apps. Main checks every field again. */
export interface BotDockFeedBot {
  id: string;
  name: string;
  aria: string;
  avatarUrl: string | null;
  color: string | null;
  working: boolean;
  waiting: boolean;
  unread: boolean;
  /** The mini chat: what the message box shows, and the last text messages of the open thread, oldest first. */
  placeholder: string;
  recent: BotDockRecent[];
}

export interface BotDockRecent {
  role: "bot" | "user";
  text: string;
}

export interface BotDockChatLabels {
  open: string;
  close: string;
  send: string;
  empty: string;
}

export interface BotDockFeed {
  version: 1;
  on: boolean;
  label: string;
  bots: BotDockFeedBot[];
  chat?: BotDockChatLabels;
  /** The dock slides off the screen edge until the pointer reaches it. */
  autoHide?: boolean;
}

/** A send typed in the mini chat, which main passes back to the page. */
export interface BotDockSend {
  botId: string;
  text: string;
}

export const BOT_DOCK_FEED_LIMIT = 12;
export const BOT_DOCK_RECENT_LIMIT = 5;
export const BOT_DOCK_RECENT_TEXT_MAX = 600;
export const BOT_DOCK_SEND_MAX = 4000;
const AVATAR = /^\/api\/attachments\/[A-Za-z0-9_-]+\.(?:png|jpe?g|gif|webp)$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const clip = (value: string, max: number) => (value.length > max ? value.slice(0, max) : value);

/** The last text messages of a thread, for the mini chat. Cards, tools and empty turns are left out. */
export function botDockRecent(messages: readonly { role: string; kind: string; text?: string }[]): BotDockRecent[] {
  const recent: BotDockRecent[] = [];
  for (let index = messages.length - 1; index >= 0 && recent.length < BOT_DOCK_RECENT_LIMIT; index--) {
    const message = messages[index];
    const text = message.kind === "text" ? message.text?.trim() : "";
    if (!text || (message.role !== "bot" && message.role !== "user")) continue;
    recent.unshift({ role: message.role, text: clip(text, BOT_DOCK_RECENT_TEXT_MAX) });
  }
  return recent;
}

/** True for a mini-chat send the page should act on: a pinned bot and a text within the limit. */
export function botDockSendFor(value: unknown, pinned: readonly string[]): BotDockSend | null {
  if (!value || typeof value !== "object") return null;
  const { botId, text } = value as Record<string, unknown>;
  if (typeof botId !== "string" || !pinned.includes(botId) || typeof text !== "string") return null;
  const clean = text.trim();
  return clean && clean.length <= BOT_DOCK_SEND_MAX ? { botId, text: clean } : null;
}

export function botDockFeed(bots: readonly Omit<BotDockFeedBot, "aria">[], labels: { dock: string; waiting: string; working: string; unread: string }, chat?: BotDockChatLabels, autoHide = false): BotDockFeed {
  return {
    version: 1,
    on: true,
    label: labels.dock,
    ...(chat ? { chat } : {}),
    ...(autoHide ? { autoHide: true } : {}),
    bots: bots.filter((bot) => ID.test(bot.id) && bot.name.trim()).slice(0, BOT_DOCK_FEED_LIMIT).map((bot) => ({
      id: bot.id,
      name: clip(bot.name.trim(), 80),
      aria: clip([bot.name.trim(), bot.waiting ? labels.waiting : bot.working ? labels.working : "", bot.unread ? labels.unread : ""].filter(Boolean).join(" · "), 160),
      avatarUrl: bot.avatarUrl && AVATAR.test(bot.avatarUrl) ? bot.avatarUrl : null,
      color: bot.color && HEX.test(bot.color) ? bot.color : null,
      working: bot.working,
      waiting: bot.waiting,
      unread: bot.unread,
      placeholder: clip(bot.placeholder.trim(), 160) || clip(bot.name.trim(), 80),
      recent: bot.recent.slice(-BOT_DOCK_RECENT_LIMIT).map((entry) => ({ role: entry.role, text: clip(entry.text, BOT_DOCK_RECENT_TEXT_MAX) })),
    })),
  };
}
