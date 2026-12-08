import type { Router } from "vue-router";
import { getBaseUrl } from "@/utils/base-url";

export type AnalyticsEventData = Record<string, boolean | number | string>;

declare global {
  interface Window {
    woodfishAnalytics?: { track: (eventName: string, eventData?: AnalyticsEventData) => void };
  }
}

export function trackAnalyticsEvent(eventName: string, eventData?: AnalyticsEventData) {
  if (typeof window === "undefined" || !window.woodfishAnalytics) return false;
  try {
    window.woodfishAnalytics.track(eventName, eventData);
    return true;
  } catch {
    return false;
  }
}

const ANALYTICS_HOSTNAME = "blog.woodfish.site";
const SESSION_STORAGE_KEY = "woodfish:analytics-session:v1";
const COLLECT_PATH = "api/analytics/collect";
const METRIC_THRESHOLDS = { CLS: [0.1, 0.25], FCP: [1800, 3000], LCP: [2500, 4000], TTFB: [800, 1800] } as const;

type MetricName = keyof typeof METRIC_THRESHOLDS;

function createSessionId() {
  try {
    const stored = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (stored) return stored;
    const next = crypto.randomUUID();
    window.sessionStorage.setItem(SESSION_STORAGE_KEY, next);
    return next;
  } catch {
    return crypto.randomUUID();
  }
}

function sendPayload(payload: Record<string, unknown>) {
  const body = JSON.stringify({
    ...payload,
    language: navigator.language,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  const url = `${getBaseUrl()}${COLLECT_PATH}`;
  if (typeof navigator.sendBeacon === "function" && navigator.sendBeacon(url, new Blob([body], { type: "application/json" }))) return;
  void fetch(url, { body, headers: { "Content-Type": "application/json" }, keepalive: true, method: "POST" }).catch(() => undefined);
}

function readDeclarativeEvent(target: EventTarget | null) {
  if (!(target instanceof Element)) return null;
  const el = target.closest<HTMLElement>("[data-analytics-event]");
  if (!el?.dataset.analyticsEvent) return null;
  const data: AnalyticsEventData = {};
  for (const [key, value] of Object.entries(el.dataset)) {
    if (!key.startsWith("analyticsEvent") || key === "analyticsEvent" || value === undefined) continue;
    const field = key.slice("analyticsEvent".length);
    if (field) data[`${field[0]?.toLowerCase()}${field.slice(1)}`] = value;
  }
  return { data, name: el.dataset.analyticsEvent };
}

function observeWebMetrics(report: (data: AnalyticsEventData) => void) {
  const emit = (name: MetricName, value: number) => {
    if (!Number.isFinite(value) || value < 0) return;
    const [good, mid] = METRIC_THRESHOLDS[name];
    report({
      metric: name,
      rating: value <= good ? "good" : value <= mid ? "needs-improvement" : "poor",
      value: Number(value.toFixed(name === "CLS" ? 4 : 1)),
    });
  };
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  if (nav) emit("TTFB", nav.responseStart);
  const fcp = performance.getEntriesByName("first-contentful-paint")[0];
  if (fcp) emit("FCP", fcp.startTime);

  let cls = 0;
  let lcp = 0;
  let flushed = false;
  const observers: PerformanceObserver[] = [];
  const supported = PerformanceObserver.supportedEntryTypes;
  if (supported.includes("layout-shift")) {
    const obs = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const shift = entry as PerformanceEntry & { hadRecentInput?: boolean; value?: number };
        if (!shift.hadRecentInput) cls += shift.value ?? 0;
      }
    });
    obs.observe({ buffered: true, type: "layout-shift" });
    observers.push(obs);
  }
  if (supported.includes("largest-contentful-paint")) {
    const obs = new PerformanceObserver((list) => {
      const entries = list.getEntries();
      const last = entries[entries.length - 1];
      if (last) lcp = last.startTime;
    });
    obs.observe({ buffered: true, type: "largest-contentful-paint" });
    observers.push(obs);
  }
  const handleVisibilityChange = () => {
    if (document.visibilityState === "hidden") {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      flush();
    }
  };
  const flush = () => {
    if (flushed) return;
    flushed = true;
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    observers.forEach((obs) => obs.disconnect());
    if (supported.includes("layout-shift")) emit("CLS", cls);
    if (lcp > 0) emit("LCP", lcp);
  };
  window.addEventListener("pagehide", flush, { once: true });
  // Do NOT pass `{ once: true }` on visibilitychange: a page opened in a
  // background tab transitions to "visible" first, which would prematurely
  // discard a one-shot listener before the user ever hides/leaves the page.
  document.addEventListener("visibilitychange", handleVisibilityChange);
}

export function installAnalytics(router: Router, onReady?: (fn: () => void) => void) {
  if (window.location.hostname !== ANALYTICS_HOSTNAME || navigator.doNotTrack === "1" || navigator.doNotTrack === "yes") return;
  const sessionId = createSessionId();
  let lastTrackedPath = "";
  const currentPath = () => window.location.pathname;
  const trackEvent = (name: string, data?: AnalyticsEventData) => {
    sendPayload({ data, name, path: currentPath(), sessionId, type: "event" });
  };
  const trackPageView = () => {
    const path = currentPath();
    if (path === lastTrackedPath) return;
    const isInitial = lastTrackedPath === "";
    lastTrackedPath = path;
    sendPayload({ path, referrer: isInitial ? document.referrer : undefined, sessionId, title: document.title, type: "pageview" });
  };
  window.woodfishAnalytics = { track: trackEvent };
  document.addEventListener("click", (event: MouseEvent) => {
    const hit = readDeclarativeEvent(event.target);
    if (hit) trackEvent(hit.name, hit.data);
  }, true);
  const start = () => {
    trackPageView();
    observeWebMetrics((data) => sendPayload({ data, name: "web-vital", path: currentPath(), sessionId, type: "performance" }));
  };
  if (onReady) onReady(start);
  else start();
  router.afterEach(() => queueMicrotask(trackPageView));
}
