import { createContext, lazy, Suspense, useContext, useMemo, useState, type ReactNode } from "react";
import type { Sound } from "@/hooks/useSounds";
import type { CreateMode } from "./CreatePost";

// The composer (photo editor, sound picker, upload pipeline…) is large and only
// needed once someone taps +, so it loads on first open instead of with the app.
const CreatePostDialog = lazy(() => import("./CreatePost"));
const BoostModal = lazy(() => import("./BoostModal"));

interface CreatePostCtx {
  open: (mode?: CreateMode, opts?: { sound?: Sound }) => void;
}
const Ctx = createContext<CreatePostCtx | null>(null);

export function useCreatePost() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useCreatePost must be used within CreatePostProvider");
  return ctx;
}

export function CreatePostProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ open: boolean; mode: CreateMode; sound: Sound | null }>({
    open: false,
    mode: "post",
    sound: null,
  });
  // A freshly-created "dark post" ad: after posting we jump straight into the
  // boost flow, since the creative is otherwise invisible until it's funded.
  const [boostId, setBoostId] = useState<string | null>(null);
  const value = useMemo(
    () => ({
      open: (mode: CreateMode = "post", opts?: { sound?: Sound }) =>
        setState({ open: true, mode, sound: opts?.sound ?? null }),
    }),
    [],
  );
  return (
    <Ctx.Provider value={value}>
      {children}
      <Suspense fallback={null}>
        {state.open && (
          <CreatePostDialog
            initialMode={state.mode}
            initialSound={state.sound}
            onClose={() => setState((s) => ({ ...s, open: false }))}
            onAdCreated={setBoostId}
          />
        )}
        {boostId && <BoostModal postId={boostId} onClose={() => setBoostId(null)} />}
      </Suspense>
    </Ctx.Provider>
  );
}
