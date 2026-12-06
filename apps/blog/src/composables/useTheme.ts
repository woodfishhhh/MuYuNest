import { ref } from "vue";

export type ThemeMode = "night" | "day";

const THEME_STORAGE_KEY = "vuecubeblog-theme";
const DEFAULT_THEME: ThemeMode = "night";
const THEME_COLORS: Record<ThemeMode, string> = { day: "#fafaf7", night: "#050510" };

const isThemeMode = (value: string | null | undefined): value is ThemeMode =>
  value === "night" || value === "day";
const getRoot = () => (typeof document === "undefined" ? null : document.documentElement);

const theme = ref<ThemeMode>(DEFAULT_THEME);
const initialDataset = getRoot()?.dataset.theme;
if (isThemeMode(initialDataset)) theme.value = initialDataset;

function applyTheme(nextTheme: ThemeMode) {
  theme.value = nextTheme;
  const root = getRoot();
  if (!root) return;
  root.dataset.theme = nextTheme;
  root.style.colorScheme = nextTheme === "day" ? "light" : "dark";
  document
    .querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    ?.setAttribute("content", THEME_COLORS[nextTheme]);
}

function initializeTheme() {
  let stored: ThemeMode | null = null;
  try {
    const val =
      typeof window === "undefined" ? null : window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isThemeMode(val)) stored = val;
  } catch {
    /* ignore */
  }
  applyTheme(stored ?? DEFAULT_THEME);
}

function toggleThemeSync() {
  const next: ThemeMode = theme.value === "night" ? "day" : "night";
  applyTheme(next);
  try {
    if (typeof window !== "undefined") window.localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    /* ignore */
  }
}

function clearTransitionVars() {
  const root = getRoot();
  if (!root) return;
  root.style.removeProperty("--theme-switch-x");
  root.style.removeProperty("--theme-switch-y");
  root.style.removeProperty("--theme-switch-radius");
}

function toggleThemeAt(x: number, y: number) {
  const root = getRoot();
  if (root && typeof window !== "undefined") {
    const radius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );
    root.style.setProperty("--theme-switch-x", `${x}px`);
    root.style.setProperty("--theme-switch-y", `${y}px`);
    root.style.setProperty("--theme-switch-radius", `${radius}px`);
  }

  const doc =
    typeof document === "undefined"
      ? undefined
      : (document as Document & {
          startViewTransition?: (cb: () => void) => { finished?: Promise<unknown> };
        });
  const reduced = (() => {
    try {
      return (
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
      );
    } catch {
      return false;
    }
  })();

  if (!doc?.startViewTransition || reduced) {
    toggleThemeSync();
    clearTransitionVars();
    return;
  }
  const transition = doc.startViewTransition(toggleThemeSync);
  if (transition?.finished) void transition.finished.finally(clearTransitionVars);
  else clearTransitionVars();
}

export const useTheme = () => ({ theme, initializeTheme, toggleThemeSync, toggleThemeAt });
