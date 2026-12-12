import { Component, type ReactNode } from "react";
import i18n from "@/i18n";
import { isStaleChunkError, reloadForNewVersion } from "@/lib/staleChunk";

/**
 * Catches render/runtime errors anywhere in the tree so a single component
 * crash shows a recoverable screen instead of a blank white page. Uses inline
 * styles so it renders even if the stylesheet failed to load. The "reset" action
 * clears localStorage + sessionStorage (config, session, caches) but NOT the
 * IndexedDB keystore, so the user's wallet survives — they just re-unlock.
 */
export default class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: unknown) {
    // Old build asking for a file the new deploy replaced → just reload onto
    // the new version (once; a real failure still shows this screen).
    if (isStaleChunkError(error) && reloadForNewVersion()) return;
    // Surface it for anyone with the console open.
    console.error("RouGee crashed:", error, info);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div
        style={{
          minHeight: "100dvh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 16,
          padding: 24,
          textAlign: "center",
          background: "#000000",
          color: "#eafffe",
          fontFamily: "Inter, system-ui, sans-serif",
        }}
      >
        <div style={{ fontSize: 40 }}>🛠️</div>
        <h1 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>{i18n.t("errors.title")}</h1>
        <p style={{ maxWidth: 360, fontSize: 14, color: "#8b95a7", margin: 0 }}>
          {i18n.t("errors.body")}
        </p>
        <pre
          style={{
            maxWidth: "90vw",
            maxHeight: 120,
            overflow: "auto",
            fontSize: 11,
            color: "#ff8a9c",
            background: "rgba(255,255,255,.04)",
            borderRadius: 8,
            padding: "8px 12px",
            margin: 0,
            whiteSpace: "pre-wrap",
          }}
        >
          {error.message}
        </pre>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
          <button
            onClick={() => location.reload()}
            style={btn("#a855f7", "#ffffff")}
          >
            {i18n.t("errors.reload")}
          </button>
          <button
            onClick={() => {
              try {
                localStorage.clear();
                sessionStorage.clear();
              } catch {
                /* ignore */
              }
              location.reload();
            }}
            style={btn("rgba(255,255,255,.08)", "#eafffe")}
          >
            {i18n.t("errors.resetReload")}
          </button>
        </div>
      </div>
    );
  }
}

function btn(bg: string, color: string): React.CSSProperties {
  return {
    appearance: "none",
    border: "none",
    borderRadius: 10,
    padding: "10px 18px",
    fontSize: 14,
    fontWeight: 600,
    cursor: "pointer",
    background: bg,
    color,
  };
}
