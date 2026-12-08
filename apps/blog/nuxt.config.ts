import { fileURLToPath } from "node:url";

const baseURL = process.env.NUXT_APP_BASE_URL || "/";
const cacheFirst = (cacheName: string, maxEntries: number, maxAgeSeconds: number) => ({
  handler: "CacheFirst" as const,
  options: { cacheName, expiration: { maxEntries, maxAgeSeconds } },
});
const networkFirst = (
  cacheName: string,
  maxEntries: number,
  maxAgeSeconds: number,
  networkTimeoutSeconds?: number,
) => ({
  handler: "NetworkFirst" as const,
  options: {
    cacheName,
    ...(networkTimeoutSeconds ? { networkTimeoutSeconds } : {}),
    expiration: { maxEntries, maxAgeSeconds },
  },
});

export default defineNuxtConfig({
  srcDir: "src",
  ssr: false,
  compatibilityDate: "2025-01-01",
  modules: ["@vite-pwa/nuxt"],
  imports: {
    presets: [{ from: "pinia", imports: ["defineStore", "storeToRefs", "acceptHMRUpdate"] }],
  },
  vite: {
    define: { __APP_BASE_URL__: JSON.stringify(baseURL) },
    resolve: { alias: { "@": fileURLToPath(new URL("src", import.meta.url)) } },
    build: {
      target: "es2020",
      cssCodeSplit: true,
      reportCompressedSize: false,
      chunkSizeWarningLimit: 600,
      minify: "esbuild",
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            const normalized = id.replace(/\\/g, "/");
            if (normalized.includes("/node_modules/three/build/")) return "three-core";
            if (normalized.includes("/node_modules/three/examples/jsm/controls/"))
              return "three-addons";
            if (/\/node_modules\/(?:@vue|vue|vue-router|pinia)\//.test(normalized))
              return "vue-vendor";
          },
        },
      },
    },
    esbuild: process.env.NODE_ENV === "production" ? { drop: ["console", "debugger"] } : undefined,
  },
  css: ["~/assets/main.css", "~/assets/nprogress.css"],
  postcss: { plugins: { "@tailwindcss/postcss": {} } },
  app: {
    baseURL: process.env.NUXT_APP_BASE_URL || "/",
    buildAssetsDir: "assets",
    pageTransition: false,
    layoutTransition: false,
    head: {
      htmlAttrs: { lang: "zh-CN" },
      charset: "utf-8",
      viewport: "width=device-width, initial-scale=1.0, viewport-fit=cover",
      title: "WoodFishNest | 木鱼的鱼窝",
      link: [
        { rel: "icon", type: "image/png", href: `${baseURL}favicon.png` },
        { rel: "apple-touch-icon", href: `${baseURL}favicon.png` },
        {
          rel: "alternate",
          type: "application/rss+xml",
          title: "WoodFishNest | 木鱼的鱼窝 RSS",
          href: `${baseURL}rss.xml`,
        },
      ],
      meta: [
        { name: "description", content: "木鱼的鱼窝 | Vue-powered immersive 3D blog experience." },
        { name: "travellings", content: "https://www.travellings.cn/go.html" },
        { name: "theme-color", content: "#050510" },
        { property: "og:type", content: "website" },
        { property: "og:title", content: "木鱼的鱼窝 | WoodFishNest" },
        {
          property: "og:description",
          content: "木鱼的鱼窝 | Vue-powered immersive 3D blog experience.",
        },
        { property: "og:url", content: "https://blog.woodfish.site/" },
        { property: "og:image", content: "https://blog.woodfish.site/favicon.png" },
        { name: "twitter:card", content: "summary_large_image" },
        { name: "twitter:title", content: "木鱼的鱼窝 | WoodFishNest" },
        {
          name: "twitter:description",
          content: "木鱼的鱼窝 | Vue-powered immersive 3D blog experience.",
        },
        { name: "twitter:image", content: "https://blog.woodfish.site/favicon.png" },
        {
          "http-equiv": "Content-Security-Policy",
          content:
            "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob: https:; connect-src 'self'; base-uri 'self'; form-action 'self' https://github.com;",
        },
      ],
      style: [
        {
          innerHTML: `:root { --stage-bg: #050510; --stage-fg: #f6f8ff; }
:root[data-theme="day"] { --stage-bg: #fafaf7; --stage-fg: #17191f; }
body { background-color: var(--stage-bg); color: var(--stage-fg); margin: 0; }
#app { min-height: 100vh; }`,
        },
      ],
      script: [
        {
          tagPosition: "head",
          innerHTML: `(() => {
  let t = "night";
  try { const s = window.localStorage.getItem("vuecubeblog-theme"); if (s === "night" || s === "day") t = s; } catch {}
  const r = document.documentElement;
  r.dataset.theme = t;
  r.style.colorScheme = t === "day" ? "light" : "dark";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", t === "day" ? "#fafaf7" : "#050510");
})();`,
        },
      ],
    },
  },
  pwa: {
    registerType: "autoUpdate",
    injectRegister: false,
    manifest: {
      name: "WOODFISH Blog",
      short_name: "WOODFISH",
      description: "WOODFISH | Vue-powered immersive 3D blog experience",
      theme_color: "#050510",
      background_color: "#050510",
      start_url: baseURL,
      scope: baseURL,
      display: "standalone",
      icons: [{ src: "favicon.png", sizes: "256x256", type: "image/png" }],
    },
    workbox: {
      cleanupOutdatedCaches: true,
      clientsClaim: true,
      skipWaiting: true,
      navigateFallback: process.env.NUXT_APP_BASE_URL || "/",
      globPatterns: ["index.html", "**/*.{js,css,svg,png,jpg,webp,ico,woff,woff2}"],
      globIgnores: [
        "content/**/*",
        "content-assets/**/*",
        "imported-assets/**/*",
        "remote-assets/**/*",
        "**/*.webp",
      ],
      navigateFallbackDenylist: [
        /\/next(?:[/?]|$)/i,
        /\/analytics(?:[/?]|$)/i,
        /\/api\//i,
        /\/articles\//i,
        /\/post-index\.json$/i,
        /\/post-search\.json$/i,
        /\/robots\.txt$/i,
        /\/sitemap\.xml$/i,
        /\/rss\.xml$/i,
      ],
      runtimeCaching: [
        { urlPattern: /\/next(?:[/?]|$)/i, handler: "NetworkOnly" as const },
        { urlPattern: /\/(?:analytics(?:[/?]|$)|api\/)/i, handler: "NetworkOnly" as const },
        {
          urlPattern: /\/($|index\.html$|blog\/?$|works\/?$|author\/?$|friend\/?$|posts\/.*)/i,
          ...networkFirst("page-shell-cache", 10, 300, 3),
        },
        {
          urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
          handler: "StaleWhileRevalidate" as const,
          options: {
            cacheName: "google-fonts-cache",
            expiration: { maxEntries: 10, maxAgeSeconds: 31536000 },
          },
        },
        {
          urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
          ...cacheFirst("gstatic-fonts-cache", 20, 31536000),
        },
        { urlPattern: /\/assets\/.*\.webp$/i, ...cacheFirst("home-photos-cache", 64, 2592000) },
        {
          urlPattern:
            /\/(?:content-assets|imported-assets|remote-assets|content)\/.*\.(png|jpg|jpeg|webp|gif|svg)/i,
          ...cacheFirst("content-images-cache", 200, 2592000),
        },
        {
          urlPattern: /\/articles\/[^/]+\.json$/i,
          ...networkFirst("article-content-cache", 30, 604800),
        },
        {
          urlPattern: /\/post-(?:index|search).*\.json/i,
          ...networkFirst("post-index-cache", 5, 86400),
        },
      ],
    },
  },
  nitro: {
    publicAssets: [
      {
        dir: fileURLToPath(new URL("src/generated/posts", import.meta.url)),
        baseURL: "/articles",
        maxAge: 0,
      },
    ],
    output: { publicDir: "dist" },
    storage: { "internal:nuxt:prerender": { driver: "memory" } },
    devStorage: { "cache:nuxt:payload": { driver: "memory" } },
    prerender: {
      routes: [
        "/",
        "/blog",
        "/works",
        "/author",
        "/author/1",
        "/author/2",
        "/author/3",
        "/author/4",
        "/friend",
        "/playground/friend",
        "/1",
        "/2",
        "/3",
        "/4",
      ],
    },
  },
  typescript: { strict: true, typeCheck: false },
  devtools: { enabled: false },
});
