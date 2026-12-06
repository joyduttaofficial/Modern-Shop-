import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    build: {
      chunkSizeWarningLimit: 2000,
      rollupOptions: {
        output: {
          // Split the big libraries every page needs into long-cacheable chunks.
          // PDF and chart libraries are left alone: only on-demand pages import them.
          manualChunks(id) {
            if (/node_modules\/(@firebase|firebase)\//.test(id)) return 'vendor-firebase';
            if (/node_modules\/@supabase\//.test(id)) return 'vendor-supabase';
            if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'vendor-react';
          },
        },
      },
    },
    resolve: {
      alias: [
        // The app's Firestore calls go to our own server database (no daily read quota).
        { find: /^firebase\/firestore$/, replacement: path.resolve(__dirname, 'src/lib/docstore/firestore.ts') },
        { find: '@', replacement: path.resolve(__dirname, '.') },
      ],
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
