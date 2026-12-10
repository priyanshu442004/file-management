import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@shared': path.resolve(__dirname, '../shared')
    }
  },
  build: {
    rollupOptions: {
      output: {
        // Stable vendor chunks: cached across deploys, and charts / spreadsheet code only load where used
        manualChunks: (id) => {
          if (!id.includes('node_modules')) return undefined;
          if (/node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler|@remix-run[\\/][^\\/]+)[\\/]/.test(id)) return 'react';
          if (/node_modules[\\/](@tanstack[\\/][^\\/]+|axios)[\\/]/.test(id)) return 'data';
          return undefined;
        },
      },
    },
    chunkSizeWarningLimit: 3000,
  },
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: 'http://localhost:5000',
        changeOrigin: true
      },
      '/uploads': {
        target: 'http://localhost:5000',
        changeOrigin: true
      }
    }
  }
});
