import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { CheckCircle2, XCircle, Info } from "lucide-react";
import { cn } from "@/lib/utils";

type ToastKind = "success" | "error" | "info";
interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
  action?: ToastAction;
}

/** A button on the message, e.g. "Add to collection". */
export interface ToastAction {
  label: string;
  run: () => void;
}

interface ToastCtx {
  toast: (message: string, kind?: ToastKind, action?: ToastAction) => void;
}

const Ctx = createContext<ToastCtx | null>(null);

export function useToast(): ToastCtx {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx;
}

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const toast = useCallback((message: string, kind: ToastKind = "info", action?: ToastAction) => {
    const id = nextId++;
    setToasts((t) => [...t, { id, kind, message, action }]);
    setTimeout(() => {
      setToasts((t) => t.filter((x) => x.id !== id));
    }, 4200);
  }, []);

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-[100] flex flex-col items-center gap-2 px-4">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={cn(
              "pointer-events-auto flex max-w-sm animate-fade-in items-center gap-2.5 rounded-xl border px-4 py-3 text-sm shadow-xl backdrop-blur",
              t.kind === "success" && "border-emerald-500/30 bg-emerald-500/10 text-emerald-200",
              t.kind === "error" && "border-rouge-500/40 bg-rouge-500/10 text-rouge-100",
              t.kind === "info" && "border-ink-border bg-ink-card/90 text-white",
            )}
          >
            {t.kind === "success" && <CheckCircle2 className="h-4 w-4 shrink-0" />}
            {t.kind === "error" && <XCircle className="h-4 w-4 shrink-0" />}
            {t.kind === "info" && <Info className="h-4 w-4 shrink-0" />}
            <span className="leading-snug">{t.message}</span>
            {t.action && (
              <button
                className="shrink-0 font-semibold text-white underline underline-offset-2"
                onClick={() => {
                  setToasts((all) => all.filter((x) => x.id !== t.id));
                  t.action!.run();
                }}
              >
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
