import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Where the API answers. Development runs it on 3000; the end-to-end tests
// point the preview server at their own throwaway server through this origin.
const apiOrigin = process.env.E2E_API_ORIGIN ?? 'http://127.0.0.1:3000';

export default defineConfig(() => ({
  plugins: [react(), tailwindcss()],
  server: {
    // In a restaurant every screen loads from the server's own origin. During
    // development the screens run on their own port, so API calls are forwarded,
    // and the realtime socket rides the same origin with websocket upgrade.
    proxy: { '/api': apiOrigin, '/socket.io': { target: apiOrigin, ws: true } },
  },
  preview: {
    // The built screens of the end-to-end tests run on the preview server,
    // with the same forwarding rule.
    proxy: { '/api': apiOrigin, '/socket.io': { target: apiOrigin, ws: true } },
  },
  test: {
    environment: 'happy-dom',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./test/setup.ts'],
  },
}));
