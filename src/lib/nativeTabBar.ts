import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

/**
 * The iOS 26+ app draws the bottom tab bar natively so it gets real Liquid
 * Glass (see ios/App/App/NativeTabBar.swift). The web app still decides where
 * the bar sits, which tab is active and when it hides; the bar reports taps.
 */

export type NativeTab = "home" | "explore" | "create" | "reels" | "profile";

export interface NativeTabBarState {
  visible: boolean;
  /** Slide in/out (true) or switch instantly, e.g. when a sheet covers the bar. */
  animated: boolean;
  /** Where the bar sits, in CSS px from the top-left of the web view. */
  x: number;
  y: number;
  width: number;
  height: number;
  active: NativeTab | "";
  /** New-posts count on Home. */
  badge: number;
  avatarUrl: string;
  /** VoiceOver labels per tab. */
  labels: Record<NativeTab, string>;
}

interface NativeTabBarPlugin {
  update(state: Partial<NativeTabBarState>): Promise<{ available: boolean }>;
  addListener(
    event: "tap" | "longPress",
    listener: (e: { tab: NativeTab }) => void,
  ): Promise<PluginListenerHandle>;
}

/** Set by the app shell before any script runs, only on iOS 26+. */
export const hasNativeTabBar =
  typeof window !== "undefined" &&
  (window as unknown as { __rougeeNativeTabBar?: boolean }).__rougeeNativeTabBar === true;

export const NativeTabBar = registerPlugin<NativeTabBarPlugin>("NativeTabBar");

// The native bar outlives a page reload; start every page with it hidden.
if (hasNativeTabBar) NativeTabBar.update({ visible: false, animated: false }).catch(() => {});
