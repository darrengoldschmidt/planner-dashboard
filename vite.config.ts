import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const target = env.VITE_SERVER_URL || 'http://localhost:4317';

  return {
    server: {
      port: 5173,
      // OneDrive's file sync breaks native fs-watchers, so force polling.
      // Without this, .ts edits never trigger a browser reload.
      watch: {
        usePolling: true,
        interval: 300,
      },
      proxy: {
        '/api': { target, changeOrigin: true },
        '/mcp': { target, changeOrigin: true, ws: false },
      },
    },
  };
});
