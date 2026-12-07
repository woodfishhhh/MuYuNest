# AGENTS.md — apps/image-bed-web

Vue 3 SPA admin panel for managing images in the muyu image bed. Built with **Vite 7** + `@vitejs/plugin-vue`.

## Commands

```bash
# From apps/image-bed-web/ or via root npm run image-bed:web:*
npm run dev        # Vite dev server (proxies API requests to image-bed-api)
npm run build      # vite build → dist/
npm run preview    # preview built dist
npm run typecheck  # vue-tsc --noEmit
vitest run         # unit tests
```

## Structure

```
src/
├── main.ts           # Vue app entry
├── styles.css        # Shared dark-studio design tokens & component styles
├── App.vue           # Root shell (read-only public gallery default + authenticated workbench)
├── components/
│   ├── GalleryView.vue       # Read-only curated masonry gallery + lightbox
│   ├── UploadPanel.vue       # Ctrl+V paste + SHA-256 0ms dedup + WebP savings queue
│   ├── ImagesPanel.vue       # Admin gallery with search, health/tag filters & hard-delete dialog
│   ├── AdminAccessPanel.vue  # Tokens, invites, users & audit logs
│   └── AuthModal.vue         # Bearer token login & invite registration
├── composables/
│   └── useImageBed.ts        # Unified API, auth, cursor feeds, upload queue & global paste
└── utils/
    └── imageBed.ts           # SHA-256 Web Crypto helper, savings/size formatters & snippets
```

## Notes

- Served at `/admin/` path (base in `vite.config.ts`).
- Depends on `@woodfish-nest/shared` for shared types.
- No SSR — client-side SPA.
- Uses `vite@^7.3.0` (standard Vite, not nightly).
