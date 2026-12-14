import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base path works on any GitHub Pages repo URL (/<repo>/) and custom domains.
export default defineConfig({
  plugins: [react()],
  base: './',
});
