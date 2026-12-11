import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { writeFileSync, mkdirSync } from 'node:fs';

// 版の番号。変更したら必ず上げる（/version.json と画面の設定に出る）
const APP_VERSION = '0.46.0';
const BUILD_ID = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __BUILD_ID__: JSON.stringify(BUILD_ID),
  },
  plugins: [
    react(),
    {
      name: 'version-file',
      closeBundle() {
        mkdirSync('dist', { recursive: true });
        writeFileSync('dist/version.json', JSON.stringify({ version: APP_VERSION, build: BUILD_ID }));
      },
    },
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.png', 'apple-touch-icon-v2.png', 'icon-192.png', 'icon-512-v2.png', 'icon-maskable-512.png'],
      workbox: {
        // 画面（HTML）は控えに最初から入れない。開くたびにサーバーでログインを確認し、
        // ログイン済みの画面（印 X-MMB-App: 1 があるもの）だけを控えに保存する。オフラインのときだけ控えから開く。
        globPatterns: ['**/*.{js,css,png,svg,woff2}'],
        globIgnores: ['version.json'],
        navigateFallback: null,
        runtimeCaching: [
          {
            urlPattern: ({ request, url }) => request.mode === 'navigate' && !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/login') && url.pathname !== '/version.json',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'mmb-app-shell',
              networkTimeoutSeconds: 5,
              cacheableResponse: { statuses: [200], headers: { 'X-MMB-App': '1' } },
              plugins: [
                {
                  // どのページを開いても同じ画面（アプリ本体）なので、控えは1つにまとめる
                  cacheKeyWillBeUsed: async () => '/__app-shell',
                },
              ],
            },
          },
        ],
        cleanupOutdatedCaches: true,
        skipWaiting: true,
        clientsClaim: true,
      },
      manifest: {
        name: 'MANGA MASTER BASE',
        short_name: 'M.M.BASE',
        description: '漫画の脚本・設定・議論をまとめる創作母艦',
        lang: 'ja',
        start_url: '/',
        display: 'standalone',
        background_color: '#FBFAF6',
        theme_color: '#FBFAF6',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512-v2.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
});
