// src/vite-env.d.ts
/// <reference types="vite/client" />
/// <reference types="maplibre-gl" />

interface ImportMetaEnv {
  readonly VITE_API_BASE: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}