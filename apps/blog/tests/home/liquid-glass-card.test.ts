import { enableAutoUnmount, flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import LiquidGlassCard from "@/components/home/works/LiquidGlassCard.vue";

const liquidGLMock = vi.hoisted(() => {
  const mock = vi.fn();
  return Object.assign(mock, { registerDynamic: vi.fn() });
});

vi.mock("liquid-gl", () => ({ default: liquidGLMock }));

// Lenses register with a shared ticker; leftover mounts would keep it running.
enableAutoUnmount(afterEach);

describe("LiquidGlassCard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    liquidGLMock.mockClear();
    liquidGLMock.registerDynamic.mockClear();
    document.body.innerHTML = '<canvas data-liquid-gl-snapshot></canvas>';
    vi.stubGlobal("WebGLRenderingContext", class WebGLRenderingContext {});
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
      bottom: 236,
      height: 236,
      left: 0,
      right: 352,
      toJSON: () => ({}),
      top: 0,
      width: 352,
      x: 0,
      y: 0,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  it("keeps DOM content above an empty lens and initializes the compact skill profile", async () => {
    const wrapper = mount(LiquidGlassCard, {
      slots: { default: "Readable content" },
    });

    await vi.advanceTimersByTimeAsync(100);
    await flushPromises();

    const target = wrapper.find<HTMLElement>("[data-liquid-gl-target]");
    expect(wrapper.attributes("data-magnetic-pointer")).toBeUndefined();
    expect(target.element.children).toHaveLength(0);
    expect(wrapper.find(".webgl-liquid-glass__content").text()).toBe("Readable content");
    expect(liquidGLMock).toHaveBeenCalledWith(
      expect.objectContaining({
        aberration: 0.03,
        bevelDepth: 0.075,
        bevelWidth: 0.12,
        frost: 2.2,
        magnify: 1.006,
        refraction: 0.007,
        resolution: 1.5,
        reveal: "none",
        shadow: false,
        snapshot: "[data-liquid-gl-snapshot]",
        specular: true,
        target: `#${target.attributes("id")}`,
        tilt: false,
      }),
    );
    expect(liquidGLMock.registerDynamic).toHaveBeenCalledWith("[data-liquid-gl-snapshot]");
  });

  it("supports compact action surfaces without changing the liquid-gl preset", () => {
    const wrapper = mount(LiquidGlassCard, {
      props: {
        cornerRadius: 22,
        padding: "0",
        variant: "action",
      },
      slots: { default: '<button type="button">Glass action</button>' },
    });

    expect(wrapper.attributes("data-glass-preset")).toBe("webgl-liquid-gl");
    expect(wrapper.attributes("data-glass-variant")).toBe("action");
    expect(wrapper.classes()).toContain("webgl-liquid-glass--action");
    expect(wrapper.attributes("style")).toContain("--glass-radius: 22px");
    expect(wrapper.get("button").text()).toBe("Glass action");
  });

  it("exposes the Works Case surface as a shared liquid-gl variant", () => {
    const wrapper = mount(LiquidGlassCard, {
      props: {
        padding: "clamp(1.125rem, 5vw, 2rem)",
        variant: "case",
      },
      slots: { default: "Case content" },
    });

    expect(wrapper.attributes("data-glass-variant")).toBe("case");
    expect(wrapper.classes()).toContain("webgl-liquid-glass--case");
    expect(wrapper.attributes("style")).toContain(
      "--glass-padding: clamp(1.125rem, 5vw, 2rem)",
    );
  });

  it("drives the shared liquid-gl renderer only while its panel is visible", async () => {
    const frames = new Map<number, FrameRequestCallback>();
    let nextFrame = 1;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.set(nextFrame, callback);
      return nextFrame++;
    });
    const cancelFrame = vi.fn((id: number) => frames.delete(id));
    vi.stubGlobal("cancelAnimationFrame", cancelFrame);
    const runFrames = (count: number) => {
      for (let i = 0; i < count; i++) {
        const pending = [...frames.entries()];
        frames.clear();
        pending.forEach(([, callback]) => callback(performance.now()));
      }
    };
    // liquid-gl starts its own never-ending loop when the first lens is created.
    const renderer = { _rafId: 41 as number | null, useExternalTicker: false, render: vi.fn() };
    liquidGLMock.mockImplementation(() => {
      Object.assign(window, { __liquidGLRenderer__: renderer });
    });

    const wrapper = mount(LiquidGlassCard, { props: { active: true }, slots: { default: "Case" } });
    try {
      await vi.advanceTimersByTimeAsync(100);
      await flushPromises();

      expect(cancelFrame).toHaveBeenCalledWith(41);
      expect(renderer._rafId).toBeNull();
      expect(renderer.useExternalTicker).toBe(true);
      runFrames(3);
      expect(renderer.render).toHaveBeenCalledTimes(3);

      await wrapper.setProps({ active: false });
      await flushPromises();
      renderer.render.mockClear();
      runFrames(1);
      // Exactly one last frame clears the lenses of the now hidden panel.
      expect(renderer.render).toHaveBeenCalledTimes(1);
      renderer.render.mockClear();
      runFrames(5);
      expect(renderer.render).not.toHaveBeenCalled();

      await wrapper.setProps({ active: true });
      await flushPromises();
      runFrames(2);
      expect(renderer.render).toHaveBeenCalledTimes(2);
    } finally {
      wrapper.unmount();
      runFrames(1);
      Reflect.deleteProperty(window, "__liquidGLRenderer__");
      liquidGLMock.mockReset();
    }
    renderer.render.mockClear();
    runFrames(3);
    expect(renderer.render).not.toHaveBeenCalled();
  });

  it("can leave WebGL rendering to a shared scene layer", async () => {
    const wrapper = mount(LiquidGlassCard, {
      props: {
        variant: "case",
        webglEnabled: false,
      },
    });

    await vi.advanceTimersByTimeAsync(100);
    await flushPromises();

    expect(wrapper.attributes("data-liquid-gl-state")).toBe("fallback");
    expect(liquidGLMock).not.toHaveBeenCalled();
  });

  it("pauses lensFrameId when document is hidden and resumes when visible with active lenses", async () => {
    const frames = new Map<number, FrameRequestCallback>();
    let nextFrame = 1;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.set(nextFrame, callback);
      return nextFrame++;
    });
    const cancelFrame = vi.fn((id: number) => frames.delete(id));
    vi.stubGlobal("cancelAnimationFrame", cancelFrame);
    const runFrames = (count: number) => {
      for (let i = 0; i < count; i++) {
        const pending = [...frames.entries()];
        frames.clear();
        pending.forEach(([, callback]) => callback(performance.now()));
      }
    };

    let hidden = false;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => hidden,
    });

    const renderer = { _rafId: null as number | null, useExternalTicker: true, render: vi.fn() };
    liquidGLMock.mockImplementation(() => {
      Object.assign(window, { __liquidGLRenderer__: renderer });
    });

    const wrapper = mount(LiquidGlassCard, { props: { active: true }, slots: { default: "Glass" } });
    try {
      await vi.advanceTimersByTimeAsync(100);
      await flushPromises();
      expect(frames.size).toBe(1);

      hidden = true;
      document.dispatchEvent(new Event("visibilitychange"));
      expect(cancelFrame).toHaveBeenCalled();
      expect(frames.size).toBe(0);

      renderer.render.mockClear();
      runFrames(3);
      expect(renderer.render).not.toHaveBeenCalled();

      hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
      expect(frames.size).toBe(1);
      runFrames(2);
      expect(renderer.render).toHaveBeenCalledTimes(2);
    } finally {
      wrapper.unmount();
      runFrames(1);
      Object.defineProperty(document, "hidden", { configurable: true, value: false });
      Reflect.deleteProperty(window, "__liquidGLRenderer__");
      liquidGLMock.mockReset();
    }
  });

  it("flushes the deferred clear frame and removes the visibility listener after unmounting while hidden", async () => {
    const frames = new Map<number, FrameRequestCallback>();
    let nextFrame = 1;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.set(nextFrame, callback);
      return nextFrame++;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
    const runFrames = (count: number) => {
      for (let i = 0; i < count; i++) {
        const pending = [...frames.entries()];
        frames.clear();
        pending.forEach(([, callback]) => callback(performance.now()));
      }
    };

    const removeListenerSpy = vi.spyOn(document, "removeEventListener");
    let hidden = false;
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => hidden,
    });

    const renderer = { _rafId: null as number | null, useExternalTicker: true, render: vi.fn() };
    liquidGLMock.mockImplementation(() => {
      Object.assign(window, { __liquidGLRenderer__: renderer });
    });

    const wrapper = mount(LiquidGlassCard, { props: { active: true }, slots: { default: "Glass" } });
    try {
      await vi.advanceTimersByTimeAsync(100);
      await flushPromises();
      expect(frames.size).toBe(1);

      hidden = true;
      document.dispatchEvent(new Event("visibilitychange"));
      expect(frames.size).toBe(0);

      // Unmounting while hidden must keep listening until the stale overlay is cleared on resume.
      removeListenerSpy.mockClear();
      wrapper.unmount();
      expect(
        removeListenerSpy.mock.calls.some(([type]) => type === "visibilitychange"),
      ).toBe(false);
      renderer.render.mockClear();
      runFrames(2);
      expect(renderer.render).not.toHaveBeenCalled();

      hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
      expect(frames.size).toBe(1);
      runFrames(1);
      expect(renderer.render).toHaveBeenCalledTimes(1);
      expect(
        removeListenerSpy.mock.calls.some(([type]) => type === "visibilitychange"),
      ).toBe(true);

      renderer.render.mockClear();
      runFrames(3);
      expect(renderer.render).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(document, "hidden", { configurable: true, value: false });
      Reflect.deleteProperty(window, "__liquidGLRenderer__");
      liquidGLMock.mockReset();
    }
  });
});
