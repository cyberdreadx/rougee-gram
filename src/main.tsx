import { fillInLateReads } from "./lib/bskyLate";
import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import App from "./App";
import { AuthProvider } from "./store/auth";
import { ToastProvider } from "./components/Toast";
import BootIntro from "./components/BootIntro";
import { initKeyboardInset } from "./lib/keyboard";
import ErrorBoundary from "./components/ErrorBoundary";
import "./i18n";
import "./index.css";
import { installStaleChunkReload } from "./lib/staleChunk";
import { afterStart, beforeStart } from "./lib/appUpdate";

// A new deploy while this tab was open → reload onto it instead of crashing.
installStaleChunkReload();

// Native-app feel: block iOS Safari pinch-zoom. Safari ignores the viewport's
// `user-scalable=no`, so we cancel its non-standard gesture events (double-tap
// zoom is handled by `touch-action: manipulation` in index.css). Multi-touch
// touchmove is cancelled as a fallback for browsers without gesture events.
["gesturestart", "gesturechange", "gestureend"].forEach((evt) =>
  document.addEventListener(evt, (e) => e.preventDefault(), { passive: false }),
);
document.addEventListener(
  "touchmove",
  (e) => {
    if (e.touches.length > 1) e.preventDefault();
  },
  { passive: false },
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

fillInLateReads(queryClient);

initKeyboardInset();

/** Inside the error boundary, so an app that crashes on start never confirms itself. */
function Started() {
  React.useEffect(() => {
    const timer = setTimeout(() => void afterStart(), 2000);
    return () => clearTimeout(timer);
  }, []);
  return null;
}

const render = () =>
  ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <ToastProvider>
            <AuthProvider>
              <App />
              <BootIntro />
              <Started />
            </AuthProvider>
          </ToastProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);

// In the app, a waiting update is switched to before anything is drawn.
const updating = beforeStart();
if (updating) void updating.finally(render);
else render();
