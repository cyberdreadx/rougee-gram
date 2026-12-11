import { lazy, Suspense, useEffect } from "react";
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

// Screens other than Home load on demand, so the first paint ships only what
// the feed needs (the whole app used to be one ~1 MB bundle).
const Explore = lazy(() => import("./pages/Explore"));
const Reels = lazy(() => import("./pages/Reels"));
const Activity = lazy(() => import("./pages/Activity"));
const Messages = lazy(() => import("./pages/Messages"));
const Chat = lazy(() => import("./pages/Chat"));
const Profile = lazy(() => import("./pages/Profile"));
const NostrProfile = lazy(() => import("./pages/NostrProfile"));
const PostDetail = lazy(() => import("./pages/PostDetail"));
const NostrPost = lazy(() => import("./pages/NostrPost"));
const OpenNostr = lazy(() => import("./pages/OpenNostr"));
const AnnounceApp = lazy(() => import("./pages/AnnounceApp"));
const SoundPage = lazy(() => import("./pages/SoundPage"));
const SoundsPage = lazy(() => import("./pages/SoundsPage"));
const Settings = lazy(() => import("./pages/Settings"));
const TagPage = lazy(() => import("./pages/TagPage"));
const LocationPage = lazy(() => import("./pages/LocationPage"));
const PostGate = lazy(() => import("./pages/PostGate"));
const Terms = lazy(() => import("./pages/Legal").then((m) => ({ default: m.Terms })));
const About = lazy(() => import("./pages/About"));
const Privacy = lazy(() => import("./pages/Legal").then((m) => ({ default: m.Privacy })));

export default function App() {
  const { status } = useAuth();
  const dmsEnabled = useDmsEnabled();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // Native app shell (status bar, splash, deep links); no-op on the web.
  useEffect(() => {
    initNative(navigate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (status === "loading") return <Splash />;
  // Legal pages are public: reachable signed out (App Store review, signup link).
  if (pathname === "/terms" || pathname === "/privacy" || pathname === "/about")
    return (
      <Suspense fallback={<Splash />}>
        {pathname === "/terms" ? <Terms /> : pathname === "/privacy" ? <Privacy /> : <About />}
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
      <CoachMarks />
      <PushPrompt />
      <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={<Home />} />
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
        <Route path="/tag/:tag" element={<TagPage />} />
        <Route path="/location/:loc" element={<LocationPage />} />
        <Route path="/settings" element={<Settings />} />
        {/* Single-segment fallback: @username deep-links resolve here (static
            routes above rank higher); everything else redirects home. */}
        <Route path="/:handle" element={<HandleRoute />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
      <Tutorial />
    </Layout>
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
