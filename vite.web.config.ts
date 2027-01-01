import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Builds the chat Web UI served by `pnpm serve` from dist/web/.
export default defineConfig({
  root: 'src/server/web',
  plugins: [react()],
  build: {
    outDir: '../../../dist/web',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/workspaces': 'http://127.0.0.1:8787',
      '/sessions': 'http://127.0.0.1:8787',
      '/runs': 'http://127.0.0.1:8787',
      '/models': 'http://127.0.0.1:8787',
      '/events': { target: 'http://127.0.0.1:8787', timeout: 0 },
    },
  },
})
