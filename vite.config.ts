import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

function cacheBustPagesPlugin() {
  return {
    name: 'cache-bust-pages',
    closeBundle() {
      const distDir = path.resolve(import.meta.dirname, 'dist');
      const indexPath = path.join(distDir, 'index.html');
      if (!fs.existsSync(indexPath)) return;
      const version = String(Date.now());
      let html = fs.readFileSync(indexPath, 'utf8');
      html = html
        .replace(/\.\/kallaxbox-app\.js(\?v=\d+)?/g, `./kallaxbox-app.js?v=${version}`)
        .replace(/\.\/kallaxbox-app\.css(\?v=\d+)?/g, `./kallaxbox-app.css?v=${version}`);
      fs.writeFileSync(indexPath, html, 'utf8');
      fs.copyFileSync(indexPath, path.join(distDir, '404.html'));
      fs.writeFileSync(path.join(distDir, '.nojekyll'), '', 'utf8');
    },
  };
}

export default defineConfig(() => {
  return {
    base: './',
    plugins: [react(), tailwindcss(), cacheBustPagesPlugin()],
    build: {
      target: ['es2020', 'chrome90', 'safari14'],
      cssTarget: ['chrome90', 'safari14'],
      assetsDir: '',
      rolldownOptions: {
        output: {
          codeSplitting: false,
          entryFileNames: 'kallaxbox-app.js',
          chunkFileNames: 'kallaxbox-chunk-[name].js',
          assetFileNames: (assetInfo: any) => {
            if (assetInfo?.name && assetInfo.name.endsWith('.css')) {
              return 'kallaxbox-app.css';
            }
            return '[name][extname]';
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
