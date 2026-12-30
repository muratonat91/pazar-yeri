import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// base './' : uygulama hem kendi domaininde hem /preview/<slug>/ altinda calisir.
// @tr : JSX metinlerini secilen dile ceviren ince katman (src/tr)
export default defineConfig({ base: './', plugins: [react({ jsxImportSource: '@tr' }), tailwindcss()], resolve: { alias: { '@tr': fileURLToPath(new URL('./src/tr', import.meta.url)) } }, build: { outDir: 'dist' } });
