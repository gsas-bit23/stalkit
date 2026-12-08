export type Theme = "light" | "dark";
export const THEME_COOKIE = "stalkit-theme";
export const parseTheme = (v: string | undefined): Theme => (v === "dark" ? "dark" : "light");
