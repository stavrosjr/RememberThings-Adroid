import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

export default defineConfig(() => {
  const isCapacitorBuild = process.env.CAPACITOR_BUILD === 'true';

  return {
    plugins: [
      react(),
      tailwindcss(),
      ...(!isCapacitorBuild
        ? [
            VitePWA({
              registerType: 'autoUpdate',
              includeAssets: ['favicon.ico', 'favicon-32x32.png', 'apple-touch-icon.png'],
        manifest: {
          id: '/',
          name: 'RememberThings',
          short_name: 'Remember',
          description:
            'Shared UK family diary for school dates, hospital appointments with letter scanning, birthdays, pet reminders, and everyday notes.',
          theme_color: '#203151',
          background_color: '#FFCB15',
          display: 'standalone',
          orientation: 'any',
          start_url: '/',
          scope: '/',
          lang: 'en-GB',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          globIgnores: ['**/ocr/**'],
          cleanupOutdatedCaches: true,
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          navigateFallbackDenylist: [/^\/api\//, /^\/ocr\//],
          runtimeCaching: [
            {
              urlPattern: ({ url }) => url.pathname.startsWith('/ocr/'),
              handler: 'CacheFirst',
              options: {
                cacheName: 'local-ocr-runtime-cache',
                expiration: {
                  maxEntries: 12,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/(cdn\.jsdelivr\.net|tessdata\.projectnaptha\.com)\/.*(tesseract|tessdata|traineddata).*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'ocr-traineddata-cache',
                expiration: {
                  maxEntries: 8,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^\/api\/bank-holidays/i,
              handler: 'NetworkFirst',
              options: {
                cacheName: 'bank-holidays-cache',
                networkTimeoutSeconds: 5,
                expiration: {
                  maxEntries: 8,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^\/api\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
              devOptions: {
                enabled: true,
                type: 'module',
              },
            }),
          ]
        : []),
      // Serves (dev) and copies (build) existing tesseract.js worker + LSTM WASM core
      // under /ocr/ so offline OCR works without external CDN requests on web PWA and APK.
      {
        name: 'bundle-local-ocr-assets',
        configureServer(server) {
          const ocrFiles: Record<string, { file: string; type: string }> = {
            '/ocr/worker.min.js': {
              file: path.resolve(__dirname, 'node_modules/tesseract.js/dist/worker.min.js'),
              type: 'application/javascript; charset=utf-8',
            },
            '/ocr/tesseract-core-lstm.wasm.js': {
              file: path.resolve(__dirname, 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js'),
              type: 'application/javascript; charset=utf-8',
            },
            '/ocr/tesseract-core-lstm.wasm': {
              file: path.resolve(__dirname, 'node_modules/tesseract.js-core/tesseract-core-lstm.wasm'),
              type: 'application/wasm',
            },
            '/ocr/tesseract-core-simd-lstm.wasm.js': {
              file: path.resolve(__dirname, 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js'),
              type: 'application/javascript; charset=utf-8',
            },
            '/ocr/tesseract-core-simd-lstm.wasm': {
              file: path.resolve(__dirname, 'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm'),
              type: 'application/wasm',
            },
          };
          server.middlewares.use((req, res, next) => {
            const urlPath = (req.url || '').split('?')[0];
            const entry = ocrFiles[urlPath];
            if (entry && fs.existsSync(entry.file)) {
              res.setHeader('Content-Type', entry.type);
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
              fs.createReadStream(entry.file).pipe(res);
              return;
            }
            next();
          });
        },
        closeBundle(error?: Error): void {
          if (error) return;
          const distOcr = path.resolve(__dirname, 'dist/ocr');
          const copies: Array<[string, string]> = [
            ['node_modules/tesseract.js/dist/worker.min.js', 'worker.min.js'],
            ['node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'],
            ['node_modules/tesseract.js-core/tesseract-core-lstm.wasm', 'tesseract-core-lstm.wasm'],
            ['node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js'],
            ['node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm', 'tesseract-core-simd-lstm.wasm'],
          ];
          const existingCopies = copies.filter(([src]) => fs.existsSync(path.resolve(__dirname, src)));
          if (existingCopies.length === 0) return;
          fs.mkdirSync(distOcr, { recursive: true });
          for (const [src, dest] of existingCopies) {
            fs.copyFileSync(path.resolve(__dirname, src), path.resolve(distOcr, dest));
          }
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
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
