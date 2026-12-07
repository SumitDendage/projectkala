import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Served at /admin on the live site. `npm run build` writes it into ../site/admin.
// The backend's address comes from /config.js (window.HG_API), like the site's.
export default defineConfig({
  base: '/admin/',
  plugins: [react()],
  build: { outDir: '../site/admin', emptyOutDir: true }
});
