import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Each build gets a version id; the app compares it with /version.json to know when to update.
const APP_VERSION = String(Date.now())

export default defineConfig({
  plugins: [react(), {
    name: 'version-json',
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: APP_VERSION }) }) },
  }],
  define: { __APP_VERSION__: JSON.stringify(APP_VERSION) },
  build: {
    outDir: 'dist',
    rollupOptions: { input: { main: 'index.html', scan: 'scan.html' } },
    sourcemap: false,
  }
})
