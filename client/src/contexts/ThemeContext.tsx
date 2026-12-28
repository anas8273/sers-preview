import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";

export type ThemeMode = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_COOKIE_NAME = "sers_theme_mode";
export const THEME_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365; // 12 months

export const THEME_META_COLORS: Record<ResolvedTheme, string> = {
  light: "#fafaf7",
  dark: "#063330",
};

const COLOR_SCHEME_DARK_QUERY = "(prefers-color-scheme: dark)";

export interface ThemeContextType {
  /** Active resolved visual theme ("light" | "dark") — preserves compatibility with existing callers. */
  theme: ResolvedTheme;
  /** Alias of `theme` for clarity when distinguishing user preference vs resolved appearance. */
  resolvedTheme: ResolvedTheme;
  /** User-selected theme preference ("light" | "dark" | "system"). */
  mode: ThemeMode;
  /** Current OS / browser preferred color scheme ("light" | "dark"). */
  systemTheme: ResolvedTheme;
  /** Explicitly select "light", "dark", or "system" and persist in first-party cookie. */
  setThemeMode: (nextMode: ThemeMode) => void;
  /** Convenience alias of `setThemeMode`. */
  setTheme: (nextMode: ThemeMode) => void;
  /** Toggle between light and dark based on currently rendered theme. */
  toggleTheme?: () => void;
  /** Cycle through "light" -> "dark" -> "system" -> "light". */
  cycleThemeMode?: () => void;
  switchable: boolean;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

export function parseThemeMode(raw: string | null | undefined): ThemeMode | null {
  if (!raw) return null;
  let decoded = raw.trim();
  try {
    decoded = decodeURIComponent(decoded).trim().toLowerCase();
  } catch {
    return null;
  }
  if (decoded === "light" || decoded === "dark" || decoded === "system") {
    return decoded;
  }
  return null;
}

export function readThemeModeFromCookieString(cookieString: string): ThemeMode | null {
  if (!cookieString) return null;
  for (const part of cookieString.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = trimmed.slice(0, eqIndex).trim();
    if (name === THEME_COOKIE_NAME) {
      return parseThemeMode(trimmed.slice(eqIndex + 1));
    }
  }
  return null;
}

export function readStoredThemeMode(): ThemeMode | null {
  if (typeof document === "undefined") return null;
  return readThemeModeFromCookieString(document.cookie);
}

export function buildThemeCookieString(
  mode: ThemeMode,
  isHttps: boolean = typeof location !== "undefined" && location.protocol === "https:",
): string {
  const secure = isHttps ? "; Secure" : "";
  return `${THEME_COOKIE_NAME}=${encodeURIComponent(mode)}; path=/; max-age=${THEME_COOKIE_MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
}

export function persistThemeMode(mode: ThemeMode): string {
  const cookieString = buildThemeCookieString(mode);
  if (typeof document !== "undefined") {
    document.cookie = cookieString;
  }
  return cookieString;
}

type MatchMediaLike = (query: string) => Pick<MediaQueryList, "matches">;

export function getSystemTheme(matchMediaFn?: MatchMediaLike): ResolvedTheme {
  const matcher =
    matchMediaFn ??
    (typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia.bind(window)
      : undefined);
  if (!matcher) return "light";
  try {
    return matcher(COLOR_SCHEME_DARK_QUERY).matches ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function resolveTheme(mode: ThemeMode, systemTheme: ResolvedTheme): ResolvedTheme {
  if (mode === "system") return systemTheme;
  return mode;
}

export function getNextCycledThemeMode(current: ThemeMode): ThemeMode {
  if (current === "light") return "dark";
  if (current === "dark") return "system";
  return "light";
}

function upsertHeadMeta(doc: Document, name: string, content: string): void {
  const head = doc.head;
  if (!head) return;
  let meta = doc.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!meta) {
    meta = doc.createElement("meta");
    meta.name = name;
    head.appendChild(meta);
  }
  meta.content = content;
}

export function applyDocumentTheme(
  mode: ThemeMode,
  resolvedTheme: ResolvedTheme,
  doc: Document | undefined = typeof document !== "undefined" ? document : undefined,
): void {
  if (!doc) return;
  const root = doc.documentElement;
  if (root) {
    root.classList.toggle("dark", resolvedTheme === "dark");
    root.dataset.themeMode = mode;
    root.dataset.theme = resolvedTheme;
    root.style.colorScheme = mode === "system" ? "light dark" : resolvedTheme;
  }

  upsertHeadMeta(doc, "theme-color", THEME_META_COLORS[resolvedTheme]);
  upsertHeadMeta(doc, "color-scheme", mode === "system" ? "light dark" : resolvedTheme);
}

interface ThemeProviderProps {
  children: React.ReactNode;
  defaultTheme?: ThemeMode;
  switchable?: boolean;
}

export function ThemeProvider({
  children,
  defaultTheme = "light",
  switchable = true,
}: ThemeProviderProps) {
  const [mode, setModeState] = useState<ThemeMode>(() => {
    if (switchable) {
      return readStoredThemeMode() ?? defaultTheme;
    }
    return defaultTheme;
  });

  const [systemTheme, setSystemTheme] = useState<ResolvedTheme>(() => getSystemTheme());

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mediaQuery = window.matchMedia(COLOR_SCHEME_DARK_QUERY);
    const syncSystemTheme = (matches: boolean) => {
      setSystemTheme(matches ? "dark" : "light");
    };
    syncSystemTheme(mediaQuery.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      syncSystemTheme(event.matches);
    };

    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", handleChange);
      return () => mediaQuery.removeEventListener("change", handleChange);
    }

    // Legacy Safari fallback
    if (typeof mediaQuery.addListener === "function") {
      mediaQuery.addListener(handleChange);
      return () => mediaQuery.removeListener(handleChange);
    }
    return undefined;
  }, []);

  const resolvedTheme = useMemo(
    () => resolveTheme(mode, systemTheme),
    [mode, systemTheme],
  );

  useEffect(() => {
    applyDocumentTheme(mode, resolvedTheme);
  }, [mode, resolvedTheme]);

  const setThemeMode = useCallback(
    (nextMode: ThemeMode) => {
      if (!switchable) return;
      setModeState(nextMode);
      persistThemeMode(nextMode);
    },
    [switchable],
  );

  const toggleTheme = useMemo(() => {
    if (!switchable) return undefined;
    return () => {
      const target: ThemeMode = resolvedTheme === "dark" ? "light" : "dark";
      setModeState(target);
      persistThemeMode(target);
    };
  }, [resolvedTheme, switchable]);

  const cycleThemeMode = useMemo(() => {
    if (!switchable) return undefined;
    return () => {
      setModeState((prev) => {
        const next = getNextCycledThemeMode(prev);
        persistThemeMode(next);
        return next;
      });
    };
  }, [switchable]);

  const value = useMemo<ThemeContextType>(
    () => ({
      theme: resolvedTheme,
      resolvedTheme,
      mode,
      systemTheme,
      setThemeMode,
      setTheme: setThemeMode,
      toggleTheme,
      cycleThemeMode,
      switchable,
    }),
    [resolvedTheme, mode, systemTheme, setThemeMode, toggleTheme, cycleThemeMode, switchable],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useOptionalTheme(): ThemeContextType | undefined {
  return useContext(ThemeContext);
}

export function useTheme(): ThemeContextType {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within ThemeProvider");
  }
  return context;
}
