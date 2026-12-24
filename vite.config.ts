import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// 既定：Cloudflare Workers の静的アセットとして dist/ に出力（オンライン＋ソロ）
// --mode solo：1ファイルの HTML（dist-solo/index.html）。サーバー不要の CPU 対戦版
export default defineConfig(({ mode }) => ({
  define: mode === 'solo' ? { 'import.meta.env.VITE_SOLO': JSON.stringify('true') } : {},
  plugins: mode === 'solo' ? [viteSingleFile()] : [],
  build: {
    outDir: mode === 'solo' ? 'dist-solo' : 'dist',
    emptyOutDir: true,
    target: 'es2022',
  },
}));
