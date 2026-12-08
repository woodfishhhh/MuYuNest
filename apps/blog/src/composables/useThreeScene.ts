import * as THREE from "three";

export interface ThreeSceneOptions {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  backgroundColor?: string;
  transparentBackground?: boolean;
  onContextLost?: () => void;
  onContextRestored?: () => void;
  onError?: (error: unknown) => void;
}

export interface ThreeScene {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  isWebGLAvailable?: boolean;
  isContextLost?: () => boolean;
  resize: (width: number, height: number) => void;
  render: () => void;
  dispose: () => void;
}

export function sanitizeSceneDimensions(width: number, height: number) {
  return {
    width: Number.isFinite(width) ? Math.max(width, 1) : 1,
    height: Number.isFinite(height) ? Math.max(height, 1) : 1,
  };
}

function createDegradedRenderer(canvas: HTMLCanvasElement): THREE.WebGLRenderer {
  const stub = {
    autoClear: true,
    capabilities: { getMaxAnisotropy: () => 1 },
    clear: () => {},
    clearDepth: () => {},
    copyFramebufferToTexture: () => {},
    dispose: () => {},
    domElement: canvas,
    forceContextLoss: () => {},
    getDrawingBufferSize: (target: THREE.Vector2) => target.set(1, 1),
    getRenderTarget: () => null,
    render: () => {},
    setClearColor: () => {},
    setPixelRatio: () => {},
    setRenderTarget: () => {},
    setSize: () => {},
  };
  return stub as unknown as THREE.WebGLRenderer;
}

export function useThreeScene(options: ThreeSceneOptions): ThreeScene {
  const background = options.backgroundColor ?? "#050510";
  const backgroundAlpha = options.transparentBackground ? 0 : 1;
  const initialDims = sanitizeSceneDimensions(options.width, options.height);

  const scene = new THREE.Scene();
  scene.background = options.transparentBackground ? null : new THREE.Color(background);

  // No lights: every scene material is unlit (basic, points, lines, custom
  // shaders), and lights would only add per-frame light setup to each render.
  const camera = new THREE.PerspectiveCamera(
    75,
    initialDims.width / initialDims.height,
    0.1,
    1000,
  );

  let renderer: THREE.WebGLRenderer;
  let webglAvailable = true;
  let contextLost = false;
  let disposed = false;
  let lastWidth = initialDims.width;
  let lastHeight = initialDims.height;

  try {
    renderer = new THREE.WebGLRenderer({
      canvas: options.canvas,
      antialias: true,
      alpha: options.transparentBackground ?? false,
      powerPreference: "high-performance",
    });
    const dpr = typeof window !== "undefined" && Number.isFinite(window.devicePixelRatio)
      ? window.devicePixelRatio
      : 1;
    renderer.setPixelRatio(Math.min(Math.max(dpr, 1), 2));
    renderer.setSize(initialDims.width, initialDims.height);
    renderer.setClearColor(new THREE.Color(background), backgroundAlpha);
  } catch (error) {
    webglAvailable = false;
    contextLost = true;
    renderer = createDegradedRenderer(options.canvas);
    options.onError?.(error);
  }

  const handleContextLost = (event: Event) => {
    event.preventDefault();
    contextLost = true;
    options.onContextLost?.();
  };

  const handleContextRestored = () => {
    if (disposed || !webglAvailable) return;
    contextLost = false;
    renderer.setSize(lastWidth, lastHeight);
    options.onContextRestored?.();
  };

  if (webglAvailable && typeof options.canvas.addEventListener === "function") {
    options.canvas.addEventListener("webglcontextlost", handleContextLost, false);
    options.canvas.addEventListener("webglcontextrestored", handleContextRestored, false);
  }

  function resize(width: number, height: number) {
    const dims = sanitizeSceneDimensions(width, height);
    lastWidth = dims.width;
    lastHeight = dims.height;
    camera.aspect = dims.width / dims.height;
    camera.updateProjectionMatrix();
    if (webglAvailable && !contextLost && !disposed) {
      renderer.setSize(dims.width, dims.height);
    }
  }

  function render() {
    if (!webglAvailable || contextLost || disposed) return;
    renderer.render(scene, camera);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (webglAvailable && typeof options.canvas.removeEventListener === "function") {
      options.canvas.removeEventListener("webglcontextlost", handleContextLost, false);
      options.canvas.removeEventListener("webglcontextrestored", handleContextRestored, false);
    }
    scene.clear();
    if (webglAvailable) {
      renderer.dispose();
      if (!contextLost) {
        renderer.forceContextLoss();
      }
    }
  }

  return {
    renderer,
    scene,
    camera,
    isWebGLAvailable: webglAvailable,
    isContextLost: () => contextLost,
    resize,
    render,
    dispose,
  };
}
