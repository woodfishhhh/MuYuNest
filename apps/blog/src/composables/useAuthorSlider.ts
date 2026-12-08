import {
  nextTick,
  onBeforeUnmount,
  onMounted,
  shallowRef,
  watch,
  type Ref,
  type ShallowRef,
} from "vue";
import gsap from "gsap";

interface UseAuthorSliderOptions {
  active?: Readonly<Ref<boolean>>;
  initialIndex?: number;
  viewportRef: Readonly<ShallowRef<HTMLElement | null>>;
  trackRef: Readonly<ShallowRef<HTMLElement | null>>;
}

interface ScrollState {
  clientHeight: number;
  scrollHeight: number;
  scrollTop: number;
}

const SLIDE_DURATION = 0.92;

function getScrollableStates(
  target: EventTarget | null,
  boundary: HTMLElement | null,
): ScrollState[] {
  let el: Element | null =
    target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  if (!el || (boundary && !boundary.contains(el))) return [];
  const states: ScrollState[] = [];
  while (el) {
    if (
      /^(auto|scroll|overlay)$/.test(window.getComputedStyle(el).overflowY) &&
      el.scrollHeight > el.clientHeight + 1
    ) {
      states.push({
        clientHeight: el.clientHeight,
        scrollHeight: el.scrollHeight,
        scrollTop: el.scrollTop,
      });
    }
    if (el === boundary) break;
    el = el.parentElement;
  }
  return states;
}

const canScrollConsume = (states: ScrollState[], deltaY: number) =>
  states.some((s) =>
    deltaY > 0 ? s.scrollTop < s.scrollHeight - s.clientHeight - 1 : deltaY < 0 && s.scrollTop > 1,
  );

export const stepAuthorSlideIndex = (current: number, dir: -1 | 1, total: number) =>
  Math.max(0, Math.min(total - 1, current + dir));

const EDITABLE_ELEMENT_SELECTOR =
  'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
const SPACE_INTERACTIVE_SELECTOR =
  'button, a, input, textarea, select, summary, [contenteditable=""], [contenteditable="true"], [role="button"]';

/**
 * Prevents the global Author slide keyboard shortcut from hijacking native
 * activation or text entry when focus is inside interactive/editable controls.
 */
export function shouldIgnoreAuthorSliderKey(key: string, target: EventTarget | null): boolean {
  const el =
    target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  if (!el) return false;
  if (el.closest(EDITABLE_ELEMENT_SELECTOR)) return true;
  if (key === " " && el.closest(SPACE_INTERACTIVE_SELECTOR)) return true;
  return false;
}

export function useAuthorSlider({
  active,
  initialIndex = 0,
  viewportRef,
  trackRef,
}: UseAuthorSliderOptions) {
  const activeIndex = shallowRef(0);
  let transitionTween: gsap.core.Tween | null = null;
  let gestureLocked = false;
  let touchStartY = 0;
  let touchStartTarget: EventTarget | null = null;
  let touchScrollStates: ScrollState[] = [];
  let unlockTimer: number | null = null;
  let listenersReady = false;
  let wheelBound = false;

  const isActive = () => active?.value ?? true;
  const getSlides = () =>
    trackRef.value
      ? Array.from(trackRef.value.querySelectorAll<HTMLElement>("[data-author-screen]"))
      : [];

  function syncWheelListener() {
    const shouldBind = listenersReady && isActive();
    if (shouldBind === wheelBound) return;
    wheelBound = shouldBind;
    if (shouldBind) window.addEventListener("wheel", handleWheel, { passive: false });
    else window.removeEventListener("wheel", handleWheel);
  }

  function animateReveal(index: number) {
    const slide = getSlides()[index];
    const targets = slide
      ? Array.from(slide.querySelectorAll<HTMLElement>("[data-author-reveal]"))
      : [];
    if (!targets.length) return;
    gsap.killTweensOf(targets);
    gsap.fromTo(
      targets,
      { opacity: 0, y: 30 },
      { opacity: 1, y: 0, duration: 0.7, stagger: 0.06, ease: "power2.out", overwrite: "auto" },
    );
  }

  function syncPosition(index: number, immediate = false) {
    if (!trackRef.value) return;
    transitionTween?.kill();
    gestureLocked = true;
    activeIndex.value = index;
    if (unlockTimer !== null) {
      window.clearTimeout(unlockTimer);
      unlockTimer = null;
    }
    transitionTween = gsap.to(trackRef.value, {
      yPercent: -100 * index,
      duration: immediate ? 0 : SLIDE_DURATION,
      ease: immediate ? "none" : "power3.inOut",
      overwrite: true,
      onStart: () => animateReveal(index),
      onComplete: () => {
        transitionTween = null;
      },
    });
    unlockTimer = window.setTimeout(
      () => {
        gestureLocked = false;
        unlockTimer = null;
      },
      immediate ? 0 : Math.round(SLIDE_DURATION * 1000) + 60,
    );
  }

  function goToSlide(index: number) {
    const slides = getSlides();
    if (!slides.length || gestureLocked) return;
    const clamped = Math.max(0, Math.min(slides.length - 1, index));
    if (clamped !== activeIndex.value) syncPosition(clamped);
  }

  function step(dir: -1 | 1) {
    const slides = getSlides();
    if (!slides.length || gestureLocked) return;
    const next = stepAuthorSlideIndex(activeIndex.value, dir, slides.length);
    if (next !== activeIndex.value) syncPosition(next);
  }

  function handleWheel(event: WheelEvent) {
    if (!isActive() || Math.abs(event.deltaY) < 42) return;
    if (canScrollConsume(getScrollableStates(event.target, viewportRef.value), event.deltaY))
      return;
    event.preventDefault();
    step(event.deltaY > 0 ? 1 : -1);
  }

  function handleTouchStart(event: TouchEvent) {
    if (!isActive()) {
      touchStartTarget = null;
      touchScrollStates = [];
      return;
    }
    touchStartY = event.touches[0]?.clientY ?? 0;
    touchStartTarget = event.target;
    touchScrollStates = getScrollableStates(event.target, viewportRef.value);
  }

  function handleTouchEnd(event: TouchEvent) {
    const target = touchStartTarget;
    const states = touchScrollStates;
    touchStartTarget = null;
    touchScrollStates = [];
    if (!isActive() || (target instanceof Element && target.closest("[data-author-capsule]")))
      return;
    const deltaY = touchStartY - (event.changedTouches[0]?.clientY ?? touchStartY);
    if (Math.abs(deltaY) >= 56 && !canScrollConsume(states, deltaY)) step(deltaY > 0 ? 1 : -1);
  }

  function handleKeydown(event: KeyboardEvent) {
    if (!isActive()) return;
    if (shouldIgnoreAuthorSliderKey(event.key, event.target ?? document.activeElement)) return;
    if (event.key === "ArrowDown" || event.key === "PageDown" || event.key === " ") {
      event.preventDefault();
      step(1);
    } else if (event.key === "ArrowUp" || event.key === "PageUp") {
      event.preventDefault();
      step(-1);
    }
  }

  function cleanup() {
    transitionTween?.kill();
    transitionTween = null;
    gestureLocked = false;
    touchStartTarget = null;
    touchScrollStates = [];
    if (unlockTimer !== null) {
      window.clearTimeout(unlockTimer);
      unlockTimer = null;
    }
    listenersReady = false;
    syncWheelListener();
    window.removeEventListener("touchstart", handleTouchStart);
    window.removeEventListener("touchend", handleTouchEnd);
    window.removeEventListener("keydown", handleKeydown);
  }

  async function setup() {
    await nextTick();
    if (!viewportRef.value || !trackRef.value) return;
    cleanup();
    const initial = Math.max(0, Math.min(getSlides().length - 1, Math.trunc(initialIndex)));
    activeIndex.value = initial;
    gsap.set(trackRef.value, { yPercent: -100 * initial });
    animateReveal(initial);
    listenersReady = true;
    syncWheelListener();
    window.addEventListener("touchstart", handleTouchStart, { passive: true });
    window.addEventListener("touchend", handleTouchEnd, { passive: true });
    window.addEventListener("keydown", handleKeydown);
  }

  onMounted(() => void setup());
  if (active) watch(active, syncWheelListener);
  onBeforeUnmount(cleanup);

  return { activeIndex, goToSlide };
}
