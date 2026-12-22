// SNCC 打包：1) 界面（app）用 Vite 打成静态文件；2) 本机服务（service）用 esbuild 打成一个 js
// 用法：在工程根目录执行 node scripts/build.mjs
import { build } from 'esbuild';
import { build as viteBuild } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const only = process.argv[2]; // 可选：app / service

async function buildApp() {
  // SNCC_APP_DIST：把界面编到别的文件夹（给并行的开发实例用）；不设就是 app/dist
  const outDir = process.env.SNCC_APP_DIST ? path.resolve(process.env.SNCC_APP_DIST) : undefined;
  await viteBuild({
    root: path.join(root, 'app'),
    configFile: path.join(root, 'app', 'vite.config.ts'),
    build: outDir ? { outDir, emptyOutDir: true } : undefined,
  });
}

async function buildService() {
  await build({
    entryPoints: [path.join(root, 'service', 'src', 'main.ts')],
    outfile: path.join(root, 'service', 'dist', 'main.js'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    sourcemap: false,
    logLevel: 'info',
    banner: { js: "import { createRequire as __snccCreateRequire } from 'node:module'; const require = __snccCreateRequire(import.meta.url);" },
  });
}

if (only !== 'service') await buildApp();
if (only !== 'app') await buildService();
