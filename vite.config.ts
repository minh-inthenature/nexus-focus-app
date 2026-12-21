import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

function versionServiceWorkerPlugin(): Plugin {
  return {
    name: 'nexus-version-service-worker',
    apply: 'build',
    writeBundle(outputOptions) {
      const outDir = outputOptions.dir ?? path.resolve(__dirname, 'dist');
      const swPath = path.join(outDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;

      let pkgVersion = '0.0.0';
      try {
        const pkg = JSON.parse(
          fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf8'),
        ) as { version?: string };
        if (pkg.version) pkgVersion = pkg.version;
      } catch {
        // Fallback version
      }

      const indexHtmlPath = path.join(outDir, 'index.html');
      const indexHtml = fs.existsSync(indexHtmlPath)
        ? fs.readFileSync(indexHtmlPath, 'utf8')
        : String(Date.now());
      const hash = createHash('sha256')
        .update(`${pkgVersion}:${indexHtml}`)
        .digest('hex')
        .slice(0, 8);
      const cacheVersion = `v${pkgVersion}-${hash}`;

      const swSource = fs.readFileSync(swPath, 'utf8');
      const updated = swSource.replace(
        /const CACHE_VERSION = '[^']*';/,
        `const CACHE_VERSION = '${cacheVersion}';`,
      );
      fs.writeFileSync(swPath, updated, 'utf8');
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), versionServiceWorkerPlugin()],
  clearScreen: false,
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  server: {
    port: 5173,
    strictPort: true,
  },
  define: {
    'process.env.IS_PREACT': JSON.stringify('false'),
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  worker: {
    format: 'es',
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;

          if (
            id.includes('react-dom') ||
            id.includes('react-router') ||
            id.includes('/react/') ||
            id.includes('\\react\\')
          ) {
            return 'vendor-react';
          }
          if (
            id.includes('react-markdown') ||
            id.includes('remark-') ||
            id.includes('rehype-') ||
            id.includes('katex') ||
            id.includes('micromark') ||
            id.includes('mdast-') ||
            id.includes('hast-') ||
            id.includes('unified')
          ) {
            return 'vendor-markdown';
          }
          if (id.includes('@supabase')) {
            return 'vendor-supabase';
          }
          if (id.includes('dexie')) {
            return 'vendor-dexie';
          }
          if (id.includes('jszip')) {
            return 'vendor-zip';
          }
          return undefined;
        },
      },
    },
  },
});
