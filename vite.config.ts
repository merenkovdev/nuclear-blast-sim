import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const rawBase = env.VITE_BASE_PATH || '/';
  const base = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;

  return {
    base,
    plugins: [react(), tailwindcss()],
    define: {
      CESIUM_BASE_URL: JSON.stringify(`${base}cesiumStatic`),
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/cesium') || id.includes('node_modules/@cesium')) {
              return 'cesium-vendor';
            }
            if (id.includes('node_modules/maplibre-gl')) {
              return 'maplibre-vendor';
            }
            if (id.includes('node_modules/three')) {
              return 'three-vendor';
            }
          },
        },
      },
    },
    server: {
      port: 5173,
      strictPort: false,
    },
  };
});
