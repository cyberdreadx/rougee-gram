import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { restoreNostrKey } from "@/lib/nostrVault";
import { useNsfwSync } from "@/hooks/useNsfwHider";
import { startPrefsBackup } from "@/lib/prefsBackup";
import { useTranslation } from "react-i18next";
import { NavLink, useNavigate, useLocation } from "react-router-dom";
import { Home, Compass, Search, PlusSquare, CirclePlus, Settings, LogOut, Film, Heart, Send } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useAuth } from "@/store/auth";
import { CreatePostProvider, useCreatePost } from "./CreatePostContext";
import Logo from "./Logo";
import ReelViewerHost from "./ReelViewerHost";
import SwipeBack from "./SwipeBack";
import UploadBar from "./UploadBar";
import { whenPostsIdle } from "@/lib/postQueue";
import { useBskyNotifications } from "@/hooks/useBskyNotifications";
import Avatar from "./Avatar";
import WhoToFollow from "./WhoToFollow";
import { cn } from "@/lib/utils";
import { shortAddress } from "@/lib/format";
import { useMyProfile } from "@/hooks/useProfile";
import { useUnreadCount } from "@/hooks/useMessenger";
import { useFollowUnread } from "@/hooks/useSocial";
import { useNostrNotifications } from "@/hooks/useNostrFeed";
import { useMentions, useMentionAlerts } from "@/hooks/useMentions";
import { useToast } from "@/components/Toast";
import { startNostrNotifications } from "@/lib/nostrNotifications";
import { useDmsEnabled } from "@/hooks/useDmsEnabled";
import { showNewPosts, useNewPostsCount } from "@/lib/newPosts";
import AccountSwitcherHost from "@/components/AccountSwitcher";
import StoryStudioHost from "@/components/StoryStudioHost";
import SendToHost from "@/components/SendTo";
import { SaveSheetHost } from "@/components/SaveButton";
import { openAccountSwitcher } from "@/lib/accountSwitcher";
import { hasNativeTabBar, NativeTabBar, type NativeTab, type NativeTabBarState } from "@/lib/nativeTabBar";
import { resolveMediaUrl, displayWidth } from "@/lib/media";

export default function Layout({ children }: { children: ReactNode }) {
  const { address, publicKey, wallet, isExtensionWallet } = useAuth();
  // "@you" alert while the app is open (tags + caption mentions).
  const { toast } = useToast();
  useNsfwSync(address, !!publicKey);
  const onNewMentions = useCallback(
    (n: number) =>
      toast(n > 1 ? `You were tagged or mentioned in ${n} posts — see Activity` : "Someone tagged or mentioned you — see Activity"),
    [toast],
  );
  useMentionAlerts(onNewMentions);
  // Start listening for likes/reposts/replies to the viewer's Nostr posts.
  useEffect(() => {
    startNostrNotifications(address || "anon");
  }, [address]);
  // New device / cleared storage: bring back this account's Nostr key from the
  // encrypted backup in its profile, then reload so everything uses it.
  useEffect(() => {
    if (!address || !publicKey || !wallet) return;
    restoreNostrKey(address, { wallet, isExtensionWallet }, publicKey)
      .then((restored) => {
        if (restored) void whenPostsIdle().then(() => window.location.reload());
        // Message accepts/blocks and hidden accounts, backed up to Nostr.
        else startPrefsBackup(address);
      })
      .catch(() => {});
  }, [address, publicKey, wallet, isExtensionWallet]);
  const fullBleed = useLocation().pathname === "/reels";
  const mainRef = useRef<HTMLElement>(null);
  return (
    <CreatePostProvider>
      <AccountSwitcherHost />
      <StoryStudioHost />
      <SendToHost />
      <SaveSheetHost />
      <div className="min-h-screen bg-ink">
        <div className="mx-auto flex max-w-6xl">
          <DesktopSidebar />
          <main
            ref={mainRef}
            className={cn(
              "min-h-screen min-w-0 flex-1 md:border-x md:border-white/[0.06] md:pb-8",
              !fullBleed && "pb-[calc(var(--bottom-nav-h)+1rem)]",
            )}
          >
            {/* Reels are full-bleed on mobile: no header over the video. */}
            {!fullBleed && <MobileTopBar />}
            {/* Not keyed by route: that would remount every screen (Home
                included) on each navigation. App fades the routed screen in. */}
            <div className="mx-auto w-full max-w-[620px] px-0 sm:px-4">
              {children}
            </div>
          </main>
          <RightRail />
        </div>
        <MobileBottomNav />
        <ReelViewerHost />
        <UploadBar />
        <SwipeBack target={mainRef} />
      </div>
    </CreatePostProvider>
  );
}

const navItems = [
  { to: "/", labelKey: "nav.home", icon: Home, end: true },
  { to: "/explore", labelKey: "nav.explore", icon: Compass, end: false },
  { to: "/reels", labelKey: "nav.reels", icon: Film, end: false },
];

/** New Discover posts waiting (badge on Home) + what tapping Home does. */
function useHomeTab() {
  const newPosts = useNewPostsCount();
  const { pathname } = useLocation();
  // Already on Home: one tap slides to the top; a double-tap also loads the
  // waiting new posts.
  const lastTap = useRef(0);
  const onHomeTap = () => {
    if (pathname !== "/") return;
    const now = Date.now();
    if (now - lastTap.current < 400) {
      lastTap.current = 0;
      showNewPosts();
    } else {
      lastTap.current = now;
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  };
  return { newPosts, onHomeTap };
}

function DesktopSidebar() {
  const { newPosts, onHomeTap } = useHomeTab();
  const { t } = useTranslation();
  const dmsEnabled = useDmsEnabled();
  const { address } = useAuth();
  const { open } = useCreatePost();
  const profile = useMyProfile();
  const unread = useUnreadCount();
  const { unread: notifUnread } = useNostrNotifications();
  const { unread: mentionUnread } = useMentions();
  const { unread: bskyUnread } = useBskyNotifications();
  const followUnread = useFollowUnread();

  return (
    <aside className="sticky top-0 hidden h-screen w-[240px] shrink-0 flex-col gap-1 p-4 md:flex">
      <div className="mb-4 px-2 pt-2">
        <Logo size={32} withWordmark />
      </div>
      {navItems.map((item) => (
        <SideLink
          key={item.to}
          to={item.to}
          icon={item.icon}
          end={item.end}
          label={t(item.labelKey)}
          badge={item.to === "/" ? newPosts : undefined}
          onClick={item.to === "/" ? onHomeTap : undefined}
        />
      ))}
      <button
        onClick={() => open()}
        data-tip="create"
        className="mt-1 flex items-center gap-4 rounded-full px-3.5 py-2.5 text-[15px] font-medium text-white transition-colors hover:bg-white/5"
      >
        <PlusSquare className="h-6 w-6" />
        {t("nav.create")}
      </button>
      <SideLink to="/activity" label={t("nav.activity")} icon={Heart} end={false} badge={notifUnread + mentionUnread + followUnread + bskyUnread} />
      {dmsEnabled && (
        <SideLink to="/messages" label={t("nav.messages")} icon={Send} end={false} badge={unread} />
      )}
      <SideLink
        to={`/u/${address}`}
        label={t("nav.profile")}
        end={false}
        renderIcon={() => (
          <Avatar
            refUri={profile?.avatarRef}
            seed={address}
            name={profile?.name}
            size={26}
          />
        )}
      />
      <SideLink to="/settings" label={t("nav.settings")} icon={Settings} end={false} />
    </aside>
  );
}

function SideLink({
  to,
  label,
  icon: Icon,
  end,
  renderIcon,
  badge,
  onClick,
}: {
  to: string;
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  end: boolean;
  renderIcon?: () => ReactNode;
  badge?: number;
  onClick?: () => void;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onClick}
      className={({ isActive }) =>
        cn(
          "flex items-center gap-4 rounded-full px-3.5 py-2.5 text-[15px] transition-all duration-300 ease-spring hover:bg-white/[0.08]",
          isActive ? "liquid-thumb font-semibold text-white" : "font-medium text-ink-muted hover:text-white",
        )
      }
    >
      {renderIcon ? renderIcon() : Icon ? <Icon className="h-6 w-6" /> : null}
      {label}
      {badge ? (
        <span className="ml-auto min-w-5 rounded-full bg-rouge-600 px-1.5 py-0.5 text-center text-xs font-semibold text-white">
          {badge > 99 ? "99+" : badge}
        </span>
      ) : null}
    </NavLink>
  );
}

function RightRail() {
  const { address, balance, lock } = useAuth();
  const profile = useMyProfile();
  return (
    <aside className="sticky top-0 hidden h-screen w-[300px] shrink-0 flex-col gap-4 p-6 lg:flex">
      <div className="card p-4">
        <div className="flex items-center gap-3">
          <Avatar refUri={profile?.avatarRef} seed={address} name={profile?.name} size={44} />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-semibold">
              {profile?.name || shortAddress(address)}
            </div>
            <div className="truncate font-mono text-xs text-ink-muted">
              {shortAddress(address, 10, 6)}
            </div>
          </div>
          <button
            className="btn-ghost h-8 px-2"
            onClick={lock}
            title="Lock"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-4 flex items-center justify-between rounded-xl bg-ink-soft px-3 py-2.5">
          <span className="text-xs text-ink-muted">Balance</span>
          <span className="text-sm font-semibold">
            {balance.toLocaleString(undefined, { maximumFractionDigits: 3 })}{" "}
            <span className="text-rouge-400">XRGE</span>
          </span>
        </div>
      </div>
      <WhoToFollow limit={5} />
      <p className="px-2 text-xs leading-relaxed text-ink-muted">
        RouGee runs on RougeChain. Your posts are signed with your key and
        stored on-chain — no company can shadowban or delete your account.
      </p>
    </aside>
  );
}

/** Collapse the mobile nav while scrolling down, open it again when scrolling
 *  up (or near the top). The setter lets a tap open it until the next scroll. */
function useHideOnScroll(threshold = 8): [boolean, (v: boolean) => void] {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let lastY = window.scrollY;
    let ticking = false;
    const update = () => {
      const y = window.scrollY;
      if (y <= 64) setHidden(false);
      else if (Math.abs(y - lastY) > threshold) setHidden(y > lastY); // down collapses; up opens
      if (Math.abs(y - lastY) > threshold || y <= 64) lastY = y;
      ticking = false;
    };
    const onScroll = () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(update);
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [threshold]);
  return [hidden, setHidden];
}

function MobileTopBar() {
  const { t } = useTranslation();
  const dmsEnabled = useDmsEnabled();
  const navigate = useNavigate();
  const unread = useUnreadCount();
  const { unread: notifUnread } = useNostrNotifications();
  const { unread: mentionUnread } = useMentions();
  const { unread: bskyUnread } = useBskyNotifications();
  const followUnread = useFollowUnread();
  return (
    // iOS 26: no hard bar edge — the header fades into the content beneath it,
    // with actions in round glass buttons.
    <header className="fade-bar sticky top-0 z-30 flex h-[var(--top-bar-h)] items-center justify-between pl-4 pr-3 pt-[var(--safe-top)] md:hidden">
      <Logo size={28} withWordmark />
      <div className="flex items-center gap-2">
        <button
          onClick={() => navigate("/activity")}
          data-tip="activity"
          className="liquid-btn relative"
          aria-label={t("nav.activity")}
        >
          <Heart className="h-5 w-5" />
          {notifUnread + mentionUnread + followUnread + bskyUnread > 0 && (
            <span className="absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full bg-rouge-500 ring-2 ring-black" />
          )}
        </button>
        {dmsEnabled && (
          <button
            onClick={() => navigate("/messages")}
            className="liquid-btn relative"
            aria-label={t("nav.messages")}
          >
            <Send className="h-5 w-5" />
            {unread > 0 && (
              <span className="absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full bg-rouge-500 ring-2 ring-black" />
            )}
          </button>
        )}
      </div>
    </header>
  );
}

function MobileBottomNav() {
  return hasNativeTabBar ? <NativeBottomNav /> : <WebBottomNav />;
}

/**
 * iOS 26+: the bar itself is drawn natively (real Liquid Glass). This renders
 * only an invisible slot where the web bar would be, tells the native bar to
 * sit exactly there, and hides it whenever the slot is hidden or covered (a
 * sheet, the story viewer, the keyboard), since the native bar floats above
 * everything the web view draws.
 */
function NativeBottomNav() {
  const { t } = useTranslation();
  const { newPosts, onHomeTap } = useHomeTab();
  const { address } = useAuth();
  const { open } = useCreatePost();
  const profile = useMyProfile();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [collapsed] = useHideOnScroll();
  const slot = useRef<HTMLDivElement>(null);
  const [avatarUrl, setAvatarUrl] = useState("");

  useEffect(() => {
    document.documentElement.toggleAttribute("data-nav-collapsed", collapsed);
    return () => document.documentElement.removeAttribute("data-nav-collapsed");
  }, [collapsed]);

  const avatarRef = profile?.avatarRef;
  useEffect(() => {
    let on = true;
    if (avatarRef) {
      resolveMediaUrl(avatarRef, displayWidth(28)).then((u) => on && setAvatarUrl(u ?? ""));
    } else {
      setAvatarUrl("");
    }
    return () => {
      on = false;
    };
  }, [avatarRef]);

  const active: NativeTab | "" =
    pathname === "/"
      ? "home"
      : pathname.startsWith("/explore")
        ? "explore"
        : pathname.startsWith("/reels")
          ? "reels"
          : address && pathname.startsWith(`/u/${address}`)
            ? "profile"
            : "";

  // Taps come back from the native bar; always run the latest handlers.
  const actions = useRef<Record<NativeTab, () => void>>();
  actions.current = {
    home: () => {
      onHomeTap();
      if (pathname !== "/") navigate("/");
    },
    explore: () => navigate("/explore"),
    create: () => open(),
    reels: () => navigate("/reels"),
    profile: () => navigate(`/u/${address}`),
  };
  useEffect(() => {
    const subs = [
      NativeTabBar.addListener("tap", (e) => actions.current?.[e.tab]?.()),
      NativeTabBar.addListener("longPress", (e) => {
        if (e.tab === "profile") openAccountSwitcher();
      }),
    ];
    return () => {
      for (const sub of subs) sub.then((h) => h.remove()).catch(() => {});
    };
  }, []);

  const latest = useRef({ collapsed, active, newPosts, avatarUrl, labels: {} as NativeTabBarState["labels"] });
  latest.current = {
    collapsed,
    active,
    newPosts,
    avatarUrl,
    labels: {
      home: t("nav.home"),
      explore: t("nav.explore"),
      create: t("nav.create"),
      reels: t("nav.reels"),
      profile: t("nav.profile"),
    },
  };
  const resync = useRef<() => void>();
  useEffect(() => {
    let sent = "";
    let frame = 0;
    const sync = () => {
      frame = 0;
      const el = slot.current;
      const now = latest.current;
      const r = el?.getBoundingClientRect();
      let visible = false;
      let animated = true;
      if (!el || !r || r.width === 0 || r.height === 0) {
        animated = false; // not laid out (e.g. the tablet layout has no bottom bar)
      } else if (document.documentElement.hasAttribute("data-kb-open")) {
        animated = false;
      } else if (!now.collapsed) {
        // Whatever the web view draws over the slot would sit under the native
        // bar, so step aside for it.
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (top && el.contains(top)) visible = true;
        else animated = false;
      }
      const state: NativeTabBarState = {
        visible,
        animated,
        x: r?.left ?? 0,
        y: r?.top ?? 0,
        width: r?.width ?? 0,
        height: r?.height ?? 0,
        active: now.active,
        badge: now.newPosts || 0,
        avatarUrl: now.avatarUrl,
        labels: now.labels,
      };
      const key = JSON.stringify(state);
      if (key === sent) return;
      sent = key;
      NativeTabBar.update(state).catch(() => {});
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(sync);
    };
    resync.current = schedule;
    const mo = new MutationObserver(schedule);
    mo.observe(document.body, { childList: true, subtree: true });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-kb-open"] });
    // Overlays that only toggle a class are caught by the timer.
    const timer = window.setInterval(schedule, 300);
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      mo.disconnect();
      window.clearInterval(timer);
      window.removeEventListener("resize", schedule);
      cancelAnimationFrame(frame);
      NativeTabBar.update({ visible: false, animated: false }).catch(() => {});
    };
  }, []);
  useEffect(() => {
    resync.current?.();
  }, [collapsed, active, newPosts, avatarUrl]);

  return (
    <nav
      className="mobile-tabbar pointer-events-none fixed inset-x-0 bottom-0 z-30 px-4 pb-[max(env(safe-area-inset-bottom),0.5rem)] md:hidden"
      aria-hidden
    >
      <div
        ref={slot}
        data-testid="native-tab-slot"
        className={cn(
          "mx-auto flex h-[3.75rem] max-w-md px-1.5",
          collapsed ? "pointer-events-none" : "pointer-events-auto",
        )}
      >
        {/* Anchors for the first-run tips that point at tabs. */}
        <span className="flex-1" />
        <span className="flex-1" />
        <span className="flex-1" data-tip="create" />
        <span className="flex-1" />
        <span className="flex-1" data-tip="profile" />
      </div>
    </nav>
  );
}

function WebBottomNav() {
  const { t } = useTranslation();
  const { newPosts, onHomeTap } = useHomeTab();
  const { address } = useAuth();
  const { open } = useCreatePost();
  const profile = useMyProfile();
  const [collapsed] = useHideOnScroll();
  // Bars that sit above the nav (comment / message composers) drop to the
  // bottom edge while the nav is away — see .above-nav in index.css.
  useEffect(() => {
    document.documentElement.toggleAttribute("data-nav-collapsed", collapsed);
    return () => document.documentElement.removeAttribute("data-nav-collapsed");
  }, [collapsed]);

  return (
    // Floating clear-glass tab bar. Scrolling down slides it away so the
    // content gets the whole screen; scrolling up brings it back.
    <nav className="mobile-tabbar pointer-events-none fixed inset-x-0 bottom-0 z-30 px-4 pb-[max(env(safe-area-inset-bottom),0.5rem)] transition-[transform,opacity] duration-300 ease-spring md:hidden">
      <div
        className={cn(
          "relative mx-auto h-[3.75rem] max-w-md transition-[transform,opacity] duration-300 ease-spring",
          collapsed ? "translate-y-[160%] opacity-0" : "translate-y-0 opacity-100",
        )}
        data-testid="tabbar"
        data-hidden={collapsed ? "1" : "0"}
      >
        <div
          className={cn(
            "liquid-lens absolute inset-0 flex items-center justify-between rounded-full px-1.5",
            collapsed ? "pointer-events-none" : "pointer-events-auto",
          )}
          aria-hidden={collapsed || undefined}
        >
          <div className="flex w-full items-center justify-between">
            {/* Home fills solid when active — Instagram's signature tab behavior. */}
            <BottomLink
              to="/"
              end
              icon={Home}
              label={newPosts ? `${t("nav.home")}, ${newPosts} new posts` : t("nav.home")}
              fillOnActive
              badge={newPosts}
              onClick={onHomeTap}
            />
            <BottomLink to="/explore" icon={Search} label={t("nav.explore")} />
            <button
              onClick={() => open()}
              data-tip="create"
              className="flex h-12 flex-1 items-center justify-center text-white transition-transform duration-200 ease-spring active:scale-90"
              aria-label={t("nav.create")}
            >
              <CirclePlus className="h-7 w-7" strokeWidth={1.75} />
            </button>
            <BottomLink to="/reels" icon={Film} label={t("nav.reels")} />
            <NavLink
              to={`/u/${address}`}
              className={({ isActive }) =>
                cn(
                  "flex h-12 flex-1 items-center justify-center rounded-full transition-all duration-300 ease-spring",
                  isActive && "liquid-thumb",
                )
              }
              aria-label={t("nav.profile")}
              data-tip="profile"
              {...longPress(openAccountSwitcher)}
            >
              <Avatar refUri={profile?.avatarRef} seed={address} name={profile?.name} size={28} />
            </NavLink>
          </div>
        </div>
      </div>
    </nav>
  );
}

function BottomLink({
  to,
  end,
  icon: Icon,
  label,
  fillOnActive,
  badge,
  onClick,
}: {
  to: string;
  end?: boolean;
  icon: LucideIcon;
  label: string;
  fillOnActive?: boolean;
  /** Count bubble on the icon's top-right corner (e.g. new posts on Home). */
  badge?: number;
  onClick?: () => void;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onClick}
      className={({ isActive }) =>
        cn(
          "flex h-12 flex-1 items-center justify-center rounded-full transition-all duration-300 ease-spring active:scale-90",
          isActive && "liquid-thumb",
        )
      }
      aria-label={label}
    >
      {({ isActive }) => (
        <span className="relative">
          <Icon
            className={cn("h-6 w-6", isActive ? "text-white" : "text-white/85")}
            strokeWidth={isActive ? 2.25 : 1.75}
            fill={fillOnActive && isActive ? "currentColor" : "none"}
          />
          {badge ? (
            <span className="absolute -right-2.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-rouge-600 px-1 text-[10px] font-bold leading-none text-white ring-2 ring-black">
              {badge > 99 ? "99+" : badge}
            </span>
          ) : null}
        </span>
      )}
    </NavLink>
  );
}

/**
 * Long-press handlers (Instagram: hold the profile tab to switch accounts).
 * A completed long-press swallows the tap that follows, and the iOS link
 * preview callout is turned off.
 */
function longPress(onLong: () => void, ms = 450) {
  let timer = 0;
  let fired = false;
  const cancel = () => window.clearTimeout(timer);
  return {
    onPointerDown: () => {
      fired = false;
      cancel();
      timer = window.setTimeout(() => {
        fired = true;
        if ("vibrate" in navigator) navigator.vibrate?.(10);
        onLong();
      }, ms);
    },
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    onClickCapture: (e: React.MouseEvent) => {
      if (fired) {
        e.preventDefault();
        e.stopPropagation();
        fired = false;
      }
    },
    style: { WebkitTouchCallout: "none" } as React.CSSProperties,
  };
}
