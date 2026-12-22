import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 开发时：界面跑在这个端口，/api 转给本机服务（service/）；打包后由本机服务直接托管 app/dist
export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      '/api': { target: 'http://127.0.0.1:47851', changeOrigin: false },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 6000,
  },
});
