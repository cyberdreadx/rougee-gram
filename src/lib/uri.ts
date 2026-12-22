/**
 * decodeURIComponent that never throws. A stray "%" (a "/50%off" link, a "100%"
 * tag, or a URL cut off mid-escape by "… more") is a URIError, and one thrown
 * while rendering takes the whole app down. Text that can't be decoded is
 * returned as it is.
 */
export function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
