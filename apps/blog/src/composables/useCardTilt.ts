import { computed, shallowRef } from "vue";

export interface CardTiltConfig {
  prefix: string;
  baseShadowY: string;
  baseShadowBlur: string;
  hoverShadowY: string;
  hoverShadowBlur: string;
  focusShadowY: string;
  focusShadowBlur: string;
  extraVars?: () => Record<string, string>;
}

const isReducedMotion = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function useCardTilt(config: CardTiltConfig) {
  const base = () => ({
    rotateX: "0deg",
    rotateY: "0deg",
    glareX: "50%",
    glareY: "50%",
    glareOpacity: "0",
    lift: "0px",
    shadowY: config.baseShadowY,
    shadowBlur: config.baseShadowBlur,
  });
  const state = shallowRef(base());
  const p = config.prefix;
  const style = computed<Record<string, string>>(() => ({
    ...config.extraVars?.(),
    [`--${p}-rotate-x`]: state.value.rotateX,
    [`--${p}-rotate-y`]: state.value.rotateY,
    [`--${p}-glare-x`]: state.value.glareX,
    [`--${p}-glare-y`]: state.value.glareY,
    [`--${p}-glare-opacity`]: state.value.glareOpacity,
    [`--${p}-lift`]: state.value.lift,
    [`--${p}-shadow-y`]: state.value.shadowY,
    [`--${p}-shadow-blur`]: state.value.shadowBlur,
  }));

  function onPointerMove(event: PointerEvent) {
    if (event.pointerType !== "mouse" || isReducedMotion()) return;
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = (event.clientX - rect.left) / rect.width - 0.5;
    const y = (event.clientY - rect.top) / rect.height - 0.5;
    state.value = {
      rotateX: `${(-y * 13).toFixed(2)}deg`,
      rotateY: `${(x * 13).toFixed(2)}deg`,
      glareX: `${((x + 0.5) * 100).toFixed(1)}%`,
      glareY: `${((y + 0.5) * 100).toFixed(1)}%`,
      glareOpacity: "0.34",
      lift: "-7px",
      shadowY: config.hoverShadowY,
      shadowBlur: config.hoverShadowBlur,
    };
  }
  function onFocus() {
    if (isReducedMotion()) return;
    state.value = {
      ...base(),
      glareOpacity: "0.22",
      lift: "-4px",
      shadowY: config.focusShadowY,
      shadowBlur: config.focusShadowBlur,
    };
  }
  function reset() {
    state.value = base();
  }

  return { style, onPointerMove, onFocus, reset };
}
