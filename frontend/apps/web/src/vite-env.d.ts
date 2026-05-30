/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL: string;
  readonly VITE_USER_ID: string;
  readonly VITE_FFMPEG_CORE_URL?: string;
  readonly VITE_FFMPEG_WASM_URL?: string;
  readonly VITE_CALLBACK_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
