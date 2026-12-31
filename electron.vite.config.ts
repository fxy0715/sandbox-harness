import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'

const fromRoot = (relativePath: string): string =>
  fileURLToPath(new URL(relativePath, import.meta.url))

function productionCsp(): Plugin {
  const policy = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ')

  return {
    name: 'desktop:production-csp',
    apply: 'build',
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
          injectTo: 'head-prepend',
        },
      ]
    },
  }
}

export default defineConfig({
  main: {
    build: {
      lib: {
        entry: fromRoot('./src/desktop/main/index.ts'),
      },
    },
  },
  preload: {
    build: {
      lib: {
        entry: fromRoot('./src/desktop/preload/index.ts'),
        formats: ['cjs'],
      },
    },
  },
  renderer: {
    root: fromRoot('./src/desktop/renderer'),
    plugins: [react(), productionCsp()],
    build: {
      rolldownOptions: {
        input: fromRoot('./src/desktop/renderer/index.html'),
      },
    },
  },
})
