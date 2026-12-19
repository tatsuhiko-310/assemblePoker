import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// サーバー不要の1ファイル HTML（dist/index.html）として出力する
export default defineConfig({
  plugins: [viteSingleFile()],
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022' },
});
