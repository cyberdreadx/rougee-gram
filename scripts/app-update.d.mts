export interface BuildInfo {
  time: number;
  commit: string;
  native: { ios: string; android: string };
}
export function buildInfo(root: string): BuildInfo;
export function writeUpdateManifest(outDir: string, info: BuildInfo): void;
