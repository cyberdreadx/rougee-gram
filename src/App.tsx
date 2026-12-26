import { useQueryClient } from "@tanstack/react-query";
import PullToRefresh from "@/components/PullToRefresh";
import WelcomeSetup from "@/components/WelcomeSetup";
import { useMembership } from "@/hooks/useMembership";
import { useQueuedBskyFollows } from "@/hooks/useStarterFollows";
import { useAutoIdentity } from "@/hooks/useAutoIdentity";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Routes, Route, Navigate, useLocation, useNavigate } from "react-router-dom";
import { initNative } from "./lib/native";
import { useAuth } from "./store/auth";
import Layout from "./components/Layout";
import Onboarding from "./pages/Onboarding";
import Unlock from "./pages/Unlock";
import Home from "./pages/Home";
import Splash from "./components/Splash";
import Tutorial from "./components/Tutorial";
import HandleRoute from "./components/HandleRoute";
import { useDmsEnabled } from "./hooks/useDmsEnabled";
import TermsGate from "./components/TermsGate";
import CoachMarks from "./components/CoachMarks";
import PushPrompt from "./components/PushPrompt";
import { useAfterFirstPaint } from "./lib/idle";

// Screens other than Home load on demand, so the first paint ships only what
// the feed needs (the whole app used to be one ~1 MB bundle).
// The screens people jump to most. Their code is fetched in the background
// once the feed is up (see usePreloadScreens), so the first tap doesn't wait
// on a download.
const screens = {
  explore: () => import("./pages/Explore"),
  reels: () => import("./pages/Reels"),
  activity: () => import("./pages/Activity"),
  messages: () => import("./pages/Messages"),
  chat: () => import("./pages/Chat"),
  profile: () => import("./pages/Profile"),
  nostrProfile: () => import("./pages/NostrProfile"),
  bskyProfile: () => import("./pages/BskyProfile"),
  bskyPost: () => import("./pages/BskyPost"),
  postDetail: () => import("./pages/PostDetail"),
  nostrPost: () => import("./pages/NostrPost"),
};
const Explore = lazy(screens.explore);
const Reels = lazy(screens.reels);
const Activity = lazy(screens.activity);
const Messages = lazy(screens.messages);
const Chat = lazy(screens.chat);
const Profile = lazy(screens.profile);
const NostrProfile = lazy(screens.nostrProfile);
const BskyProfile = lazy(screens.bskyProfile);
const BskyPost = lazy(screens.bskyPost);
const PostDetail = lazy(screens.postDetail);
const NostrPost = lazy(screens.nostrPost);
const OpenNostr = lazy(() => import("./pages/OpenNostr"));
const AnnounceApp = lazy(() => import("./pages/AnnounceApp"));
const SoundPage = lazy(() => import("./pages/SoundPage"));
const SoundsPage = lazy(() => import("./pages/SoundsPage"));
const Settings = lazy(() => import("./pages/Settings"));
const Stats = lazy(() => import("./pages/Stats"));
const Wallet = lazy(() => import("./pages/Wallet"));
const TagPage = lazy(() => import("./pages/TagPage"));
const LocationPage = lazy(() => import("./pages/LocationPage"));
const PostGate = lazy(() => import("./pages/PostGate"));
const Terms = lazy(() => import("./pages/Legal").then((m) => ({ default: m.Terms })));
const About = lazy(() => import("./pages/About"));
const Help = lazy(() => import("./pages/Help"));
const Privacy = lazy(() => import("./pages/Legal").then((m) => ({ default: m.Privacy })));

export default function App() {
  const { status } = useAuth();
  const dmsEnabled = useDmsEnabled();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  usePreloadScreens(status === "ready");
  useAutoIdentity(status === "ready");
  useQueuedBskyFollows();
  useMembership(status);
  // Native app shell (status bar, splash, deep links); no-op on the web.
  useEffect(() => {
    initNative(navigate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (status === "loading") return <Splash />;
  // Legal pages are public: reachable signed out (App Store review, signup link).
  if (pathname === "/terms" || pathname === "/privacy" || pathname === "/about" || pathname === "/help")
    return (
      <Suspense fallback={<Splash />}>
        {pathname === "/terms" ? (
          <Terms />
        ) : pathname === "/privacy" ? (
          <Privacy />
        ) : pathname === "/help" ? (
          <Help />
        ) : (
          <About />
        )}
      </Suspense>
    );
  // A shared post link opened without an account shows a gated teaser (author +
  // stats, photo blurred) instead of the bare Welcome screen. The URL stays
  // /p/:id, so finishing signup from there lands on the real post.
  if (status === "onboarding" || status === "locked") {
    const sharedPost = pathname.match(/^\/p\/([^/]+)/)?.[1];
    if (sharedPost)
      return (
        <Suspense fallback={<Splash />}>
          <PostGate postId={sharedPost} />
        </Suspense>
      );
  }
  if (status === "onboarding") return <Onboarding />;
  if (status === "locked") return <Unlock />;

  return (
    <Layout>
      <TermsGate />
      <PullToRefresh />
      <CoachMarks />
      <PushPrompt />
      {/* Home stays mounted while you visit other screens (Instagram-style):
          coming back is instant, keeps your scroll spot, and the live feed
          isn't torn down and re-fetched from the relays every time. */}
      <KeepAliveHome active={pathname === "/"} />
      {/* Keyed by route so each screen fades in on navigation. */}
      <div key={pathname} className="animate-fade-in">
      <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={null} />
        <Route path="/explore" element={<Explore />} />
        <Route path="/reels" element={<Reels />} />
        <Route path="/activity" element={<Activity />} />
        {dmsEnabled && <Route path="/messages" element={<Messages />} />}
        {dmsEnabled && <Route path="/messages/:id" element={<Chat />} />}
        <Route path="/p/:postId" element={<PostDetail />} />
        <Route path="/n/:eventId" element={<NostrPost />} />
        <Route path="/open/:entity" element={<OpenNostr />} />
        <Route path="/dev/announce" element={<AnnounceApp />} />
        <Route path="/sounds" element={<SoundsPage />} />
        <Route path="/sound/:id" element={<SoundPage />} />
        <Route path="/u/:address" element={<Profile />} />
        <Route path="/nostr/:pubkey" element={<NostrProfile />} />
        <Route path="/bsky/:actor" element={<BskyProfile />} />
        <Route path="/bsky/:actor/post/:rkey" element={<BskyPost />} />
        <Route path="/tag/:tag" element={<TagPage />} />
        <Route path="/location/:loc" element={<LocationPage />} />
        <Route path="/settings" element={<Settings />} />
        <Route path="/stats" element={<Stats />} />
        <Route path="/wallet" element={<Wallet />} />
        {/* Single-segment fallback: @username deep-links resolve here (static
            routes above rank higher); everything else redirects home. */}
        <Route path="/:handle" element={<HandleRoute />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
      </div>
      <Tutorial />
      <WelcomeSetup />
    </Layout>
  );
}

/** After the first screen is up and the browser is idle, fetch the main
 *  screens' code one by one (cheap: they're cached after this). */
function usePreloadScreens(enabled: boolean) {
  const firstPaint = useAfterFirstPaint();
  const client = useQueryClient();
  useEffect(() => {
    if (!enabled || !firstPaint) return;
    let cancelled = false;
    const order = [
      // Reels first (a main tab), then warm its first video in the background.
      () => screens.reels().then((m) => m.warmFirstReel(client)),
      screens.activity,
      screens.postDetail,
      screens.nostrPost,
      screens.profile,
      screens.explore,
      screens.messages,
      screens.nostrProfile,
      screens.chat,
    ];
    (async () => {
      for (const load of order) {
        if (cancelled) return;
        await load().catch(() => {});
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, firstPaint, client]);
}

/**
 * Renders Home once it's first visited and then keeps it mounted, just hidden
 * (display:none) while another screen is showing. Remembers the scroll spot:
 * other screens open at the top, and returning to Home puts you back where you
 * were. Hidden feed videos pause on their own (their IntersectionObserver
 * reports them off-screen).
 */
function KeepAliveHome({ active }: { active: boolean }) {
  const [mounted, setMounted] = useState(active);
  if (active && !mounted) setMounted(true);
  const savedY = useRef(0);
  const wasActive = useRef(active);

  // Track Home's scroll position while it's showing.
  useEffect(() => {
    if (!active) return;
    const onScroll = () => {
      // Ignore the scroll the browser fires while Home is being hidden.
      if (wasActive.current) savedY.current = window.scrollY;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [active]);

  // Before paint: leaving Home → the next screen starts at the top;
  // coming back → restore Home's spot.
  useLayoutEffect(() => {
    if (active && !wasActive.current) window.scrollTo(0, savedY.current);
    if (!active && wasActive.current) window.scrollTo(0, 0);
    wasActive.current = active;
  }, [active]);

  if (!mounted) return null;
  return (
    <div style={active ? undefined : { display: "none" }} aria-hidden={!active || undefined}>
      <Home />
    </div>
  );
}

/** Shown for the moment a screen's code is loading. */
function RouteFallback() {
  return (
    <div className="flex justify-center py-16">
      <div className="h-5 w-5 animate-spin rounded-full border-2 border-ink-border border-t-rouge-500" />
    </div>
  );
}
