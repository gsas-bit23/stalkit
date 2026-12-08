export type Theme = "light" | "dark";
/** The user's own pick from the switch. Absent: follow the device. */
export const THEME_COOKIE = "stalkit-theme";
/** The device setting the page last saw (for browsers without the client hint below). */
export const SYSTEM_COOKIE = "stalkit-system";
/** Chromium sends the device setting on each request once asked (next.config.ts), so the first paint matches. */
export const HINT_HEADER = "sec-ch-prefers-color-scheme";

const one = (v: string | null | undefined): Theme | null => {
  const s = v?.replace(/"/g, "").trim();
  return s === "dark" || s === "light" ? s : null;
};
export const parseTheme = (v: string | undefined): Theme => one(v) ?? "light";

/** Own pick, then the browser's hint, then what the page saw last time, then light. */
export function resolveTheme(pick?: string | null, hint?: string | null, seen?: string | null): Theme {
  return one(pick) ?? one(hint) ?? one(seen) ?? "light";
}
