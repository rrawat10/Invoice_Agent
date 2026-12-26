import { readFile } from 'node:fs/promises'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    cacheDir: env.LEDGER_DEMO_PORT ? 'node_modules/.vite-interview' : env.VITE_DATA_MODE === 'live' ? 'node_modules/.vite-live' : 'node_modules/.vite',
    plugins: [
      react(), tailwind(),
      {
        name: 'ledger-private-import',
        apply: 'serve',
        configureServer(server) {
          if (env.VITE_MOCK_DATASET !== 'assignment' || env.VITE_DATA_MODE === 'live') return
          server.middlewares.use('/__ledger_assignment', async (request, response) => {
            // The private fixture is deliberately outside Vite's static assets and build graph.
            const addr = request.socket.remoteAddress
            const host = request.headers.host?.replace(/:\d+$/, '')
            if (!['127.0.0.1', '::ffff:127.0.0.1', '::1'].includes(addr ?? '') || !['localhost', '127.0.0.1', '[::1]'].includes(host ?? '')) {
              response.writeHead(403).end()
              return
            }
            try {
              const body = await readFile(new URL('./src/fixtures/assignment.local.json', import.meta.url))
              response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }).end(body)
            } catch {
              response.writeHead(404).end()
            }
          })
        },
      },
    ],
    build: {
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              { name: 'react-runtime', test: /\/node_modules\/(react|react-dom|scheduler)\// },
              { name: 'form-validation', test: /\/node_modules\/(zod|react-hook-form|@hookform)\// },
            ],
          },
        },
      },
    },
    server: {
      proxy: env.LEDGER_DEV_PROXY ? { '/api': { target: env.LEDGER_DEV_PROXY, changeOrigin: false } } : undefined,
      fs: { deny: [
        '.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/assignment.local.json', '**/assignment-private/**',
        '**/.ledger-private/**', '**/client_secret*.json', '**/*oauth-token*.json',
      ] },
    },
    test: { environment: 'jsdom', setupFiles: ['./src/test/setup.ts'], include: ['src/**/*.test.{ts,tsx}'] },
  }
})
