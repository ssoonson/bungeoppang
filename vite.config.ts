import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  build: {
    target: 'es2020',
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'index.html'),
        tv: resolve(__dirname, 'tv.html'),
        tab: resolve(__dirname, 'tab.html'),
        member: resolve(__dirname, 'member.html'),
        guide: resolve(__dirname, 'guide.html'),
      },
    },
  },
  server: {
    proxy: { '/api': { target: 'http://localhost:8787', ws: true } },
  },
});
