/** Give up when nothing moves for this long, instead of hanging forever. */
const STALL_MS = 60_000;
/** Everything is sent; the server may need a while to answer (video). */
const ANSWER_MS = 180_000;

export interface SendResult {
  ok: boolean;
  status: number;
  text: string;
  header: (name: string) => string | null;
}

/**
 * Upload a blob, reporting progress (0…1), which `fetch` can't do. If
 * `onProgress` throws, the upload is aborted and that error comes out.
 */
export function sendBlob(
  url: string,
  opts: { method: "POST" | "PATCH"; headers: Record<string, string>; body: Blob; onProgress?: (f: number) => void },
): Promise<SendResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    let timer = 0;
    const fail = (e: unknown) => {
      clearTimeout(timer);
      reject(e);
      xhr.abort();
    };
    const watch = (ms: number) => {
      clearTimeout(timer);
      timer = window.setTimeout(() => fail(new Error("The upload stalled. Check your connection and try again.")), ms);
    };
    const report = (f: number) => {
      try {
        opts.onProgress?.(f);
      } catch (e) {
        fail(e);
      }
    };
    xhr.upload.onprogress = (e) => {
      watch(STALL_MS);
      if (e.lengthComputable && e.total) report(e.loaded / e.total);
    };
    xhr.upload.onload = () => {
      watch(ANSWER_MS);
      report(1);
    };
    xhr.onload = () => {
      clearTimeout(timer);
      resolve({
        ok: xhr.status >= 200 && xhr.status < 300,
        status: xhr.status,
        text: xhr.responseText,
        header: (n) => xhr.getResponseHeader(n),
      });
    };
    xhr.onerror = () => fail(new Error("The upload was interrupted. Check your connection and try again."));
    xhr.open(opts.method, url);
    for (const [k, v] of Object.entries(opts.headers)) xhr.setRequestHeader(k, v);
    watch(STALL_MS);
    xhr.send(opts.body);
  });
}
