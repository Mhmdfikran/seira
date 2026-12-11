import { memo, useEffect, useMemo, useRef, useState } from "react";

import { cn } from "@/lib/cn";
import { BOT_DOCK_WIDTH_CLASS, botDockBots, botDockFeed, botDockRecent, botDockSendFor } from "@/lib/bot-dock";
import { botShowsUnread } from "@/lib/bot-unread";
import { useViewerEmail, useWelcomingBot } from "@/lib/default-bot";
import { t } from "@/lib/i18n";
import { SEIRA_COLORS, stateForBot } from "@/lib/mascot";
import { useBotDockAutoHide, useBotDockPlace, usePinnedCircleOrder } from "@/lib/sidebar-preferences";
import { randomUuid } from "@/lib/random-uuid";
import { useShowThreads } from "@/lib/thread-preferences";
import { openBotRow, visibleMessages, type Bot } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";

import { BotAvatar } from "./Avatar";
import { sidebarBotStatus } from "./SidebarBotActivity";
import { avatarCropRadius, botAvatarProfile } from "../../shared/bot-avatar";

const DOT = "absolute size-3 rounded-full ring-2 ring-panel";

const DockBot = memo(function DockBot({ bot }: { bot: Bot }) {
  const dispatch = useStoreDispatch();
  const showThreads = useShowThreads();
  const pendingQueued = useStoreSelector((state) => state.pendingQueued);
  const selected = useStoreSelector((state) => state.activeView === "chat" && state.selectedId === bot.id);
  const { waiting, working } = sidebarBotStatus(bot, pendingQueued);
  const unread = botShowsUnread(bot);
  const messages = useMemo(() => visibleMessages({ messages: bot.messages, activeLeafId: bot.activeLeafId }), [bot.messages, bot.activeLeafId]);
  const status = waiting ? t("sidebar.preview.waiting") : working ? t("chat.activity.working") : "";
  const label = [bot.name, status, unread ? t("task.unread") : ""].filter(Boolean).join(" · ");
  return (
    <li className="flex">
      <button
        type="button"
        data-bot-dock-item={bot.id}
        aria-label={label}
        aria-current={selected ? "page" : undefined}
        title={bot.name}
        onClick={() => openBotRow(dispatch, bot, showThreads)}
        className={cn(
          "relative flex size-10 items-center justify-center rounded-lg transition-colors duration-[120ms] hover:bg-ink/[0.06] active:bg-ink/[0.08] motion-reduce:transition-none touch:size-11",
          "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus",
          selected && "bg-raised",
        )}
      >
        <span className="flex size-9 items-center justify-center overflow-hidden" style={{ borderRadius: avatarCropRadius(botAvatarProfile(bot).avatarCrop) }}>
          <BotAvatar bot={bot} state={stateForBot({ ...bot, messages })} size={36} animated={false} />
        </span>
        {unread && <span data-testid="unread-dot" aria-hidden="true" className={cn(DOT, "-top-0.5 -end-0.5 bg-accent")} />}
        {working && <span data-testid="working-dot" aria-hidden="true" className={cn(DOT, "-bottom-0.5 -end-0.5 bg-success")} />}
        {waiting && <span data-testid="waiting-dot" aria-hidden="true" className={cn(DOT, "-bottom-0.5 -end-0.5 bg-warning")} />}
      </button>
    </li>
  );
});

export function useBotDockBots(bots: Bot[], enabled: boolean): Bot[] {
  const viewerEmail = useViewerEmail();
  const welcoming = useWelcomingBot();
  const order = usePinnedCircleOrder();
  return useMemo(() => (enabled ? botDockBots(bots, { viewerEmail, welcoming, order }) : []), [enabled, bots, viewerEmail, welcoming, order]);
}

export function BotDock({ bots }: { bots: Bot[] }) {
  if (bots.length === 0) return null;
  return (
    <aside aria-label={t("botDock.aria")} data-bot-dock className={cn("flex h-full shrink-0 flex-col items-center overflow-y-auto border-s-[0.5px] border-edge bg-panel py-2", BOT_DOCK_WIDTH_CLASS)}>
      <ul className="flex min-h-0 flex-col items-center gap-1">
        {bots.map((bot) => <DockBot key={bot.id} bot={bot} />)}
      </ul>
    </aside>
  );
}

/** True where the desktop app can keep the dock above other apps. False in a browser, on Wayland, and on an older app. */
export function useBotDockAboveApps(): boolean {
  const bridge = typeof window === "undefined" ? undefined : window.ogb?.botDock;
  const [supported, setSupported] = useState(false);
  useEffect(() => {
    if (!bridge) return;
    let live = true;
    bridge.supported().then((answer) => { if (live) setSupported(answer === true); }, () => {});
    return () => { live = false; };
  }, [bridge]);
  return supported;
}

/** The dock goes above other apps when the app can do it and the person did not choose "In the window". */
export function useBotDockFloats(): boolean {
  return useBotDockAboveApps() && useBotDockPlace() === "screen";
}

export const BOT_DOCK_SEND_DELAY_MS = 250;

/** Sends the pinned bots to the desktop app, which draws them at the screen edge; `enabled: false` takes the dock away. */
export function useFloatingBotDock(bots: Bot[], enabled: boolean): void {
  const bridge = typeof window === "undefined" ? undefined : window.ogb?.botDock;
  const pinned = useBotDockBots(bots, enabled);
  const pendingQueued = useStoreSelector((state) => state.pendingQueued);
  const autoHide = useBotDockAutoHide();
  const sent = useRef("");
  const json = useMemo(() => {
    if (!enabled) return JSON.stringify({ version: 1, on: false, label: "", bots: [] });
    return JSON.stringify(botDockFeed(pinned.map((bot) => {
      const { waiting, working } = sidebarBotStatus(bot, pendingQueued);
      return {
        id: bot.id, name: bot.name, avatarUrl: bot.avatarUrl ?? null, color: SEIRA_COLORS[bot.color as keyof typeof SEIRA_COLORS] ?? null, working, waiting, unread: botShowsUnread(bot),
        placeholder: t("composer.placeholder.bot", { name: bot.name }), recent: botDockRecent(visibleMessages({ messages: bot.messages ?? [], activeLeafId: bot.activeLeafId })),
      };
    }), { dock: t("botDock.aria"), waiting: t("sidebar.preview.waiting"), working: t("chat.activity.working"), unread: t("task.unread") },
    { open: t("glance.openChat"), close: t("common.close"), send: t("chat.send"), empty: t("sidebar.preview.noMessages") }, autoHide));
  }, [enabled, pinned, pendingQueued, autoHide]);
  useEffect(() => {
    if (!bridge || json === sent.current || (!enabled && !sent.current)) return;
    const timer = setTimeout(() => { sent.current = json; bridge.feed(JSON.parse(json)); }, BOT_DOCK_SEND_DELAY_MS);
    return () => clearTimeout(timer);
  }, [bridge, json, enabled]);
  const dispatch = useStoreDispatch();
  const latest = useRef(pinned);
  latest.current = pinned;
  useEffect(() => {
    if (!bridge?.onSend || !enabled) return;
    return bridge.onSend((raw) => {
      const send = botDockSendFor(raw, latest.current.map((bot) => bot.id));
      const bot = send && latest.current.find((entry) => entry.id === send.botId);
      if (send && bot) dispatch({ type: "send", botId: bot.id, text: send.text, threadId: bot.threadId, sendId: randomUuid() });
    });
  }, [bridge, enabled, dispatch]);
}
