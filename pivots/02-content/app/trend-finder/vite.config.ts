import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Live search goes through the local API (npm run api) so the Apify token stays off the browser.
  // TF_API points a preview at another backend, e.g. TF_API=http://127.0.0.1:8797 for the zero-cost demo one.
  server: {
    proxy: {
      // The guided demo's prepared editor only accepts same-origin requests. The backend serves the app itself in
      // production; in dev the proxy is the only caller, so present the backend's own origin for those routes.
      '/api/guided': {
        target: process.env.TF_API ?? 'http://localhost:8787',
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on('proxyReq', (req) => {
            if (req.getHeader('origin')) req.setHeader('origin', new URL(process.env.TF_API ?? 'http://localhost:8787').origin)
          })
        },
      },
      '/api': process.env.TF_API ?? 'http://localhost:8787',
    },
  },
})
