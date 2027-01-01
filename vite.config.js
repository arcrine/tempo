import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { ytdlpServerPlugin } from './server/ytdlpPlugin.js'

export default defineConfig({
  plugins: [react(), ytdlpServerPlugin()],
  server: {
    port: 5173,
    host: "127.0.0.1",
    open: true // <-- This tells it to automatically open your browser!
  }
})