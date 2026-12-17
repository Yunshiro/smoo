/// <reference types="vite/client" />

import type { SmooApi } from '../electron/preload'

declare global {
  interface Window {
    smoo: SmooApi
  }
}