import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
// KaTeX 为旧浏览器附带 woff 与 ttf 两套重复字体；WebView 都支持 woff2，去掉后安装包少约 1 MB。
const katexFonts: Plugin = { name: 'katex-woff2', enforce: 'pre', transform: (code, id) => /katex[^?]*\.css/.test(id) ? code.replace(/,\s*url\([^)]*\.(?:woff|ttf)\)\s*format\("(?:woff|truetype)"\)/g, '') : undefined };
export default defineConfig({
  plugins: [katexFonts, react()],
  server: { proxy: {
    '/api': 'http://127.0.0.1:3080', '/preview': 'http://127.0.0.1:3080',
    '/ws': { target: 'ws://127.0.0.1:3080', ws: true },
  } },
  build: { rollupOptions: { output: { manualChunks: {
    terminal: ['@xterm/xterm', '@xterm/addon-fit', '@xterm/addon-web-links'],
    markdown: ['react-markdown'], react: ['react', 'react-dom'],
  } } } },
});
