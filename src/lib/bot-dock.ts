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
}

export interface BotDockFeed {
  version: 1;
  on: boolean;
  label: string;
  bots: BotDockFeedBot[];
}

export const BOT_DOCK_FEED_LIMIT = 12;
const AVATAR = /^\/api\/attachments\/[A-Za-z0-9_-]+\.(?:png|jpe?g|gif|webp)$/;
const HEX = /^#[0-9a-fA-F]{6}$/;
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const clip = (value: string, max: number) => (value.length > max ? value.slice(0, max) : value);

export function botDockFeed(bots: readonly Omit<BotDockFeedBot, "aria">[], labels: { dock: string; waiting: string; working: string; unread: string }): BotDockFeed {
  return {
    version: 1,
    on: true,
    label: labels.dock,
    bots: bots.filter((bot) => ID.test(bot.id) && bot.name.trim()).slice(0, BOT_DOCK_FEED_LIMIT).map((bot) => ({
      id: bot.id,
      name: clip(bot.name.trim(), 80),
      aria: clip([bot.name.trim(), bot.waiting ? labels.waiting : bot.working ? labels.working : "", bot.unread ? labels.unread : ""].filter(Boolean).join(" · "), 160),
      avatarUrl: bot.avatarUrl && AVATAR.test(bot.avatarUrl) ? bot.avatarUrl : null,
      color: bot.color && HEX.test(bot.color) ? bot.color : null,
      working: bot.working,
      waiting: bot.waiting,
      unread: bot.unread,
    })),
  };
}
