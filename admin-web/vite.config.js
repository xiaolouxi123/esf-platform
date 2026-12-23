import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// mode = review：审核版。内置演示数据，打包成单个 HTML，双击就能看。
// 默认（mode = production）：正式版，产物在 dist，由 API 同源托管在 /admin/。
//
// 正式构建里不允许出现演示数据、模拟接口与视角切换：
//   - __DEMO__ 是编译期常量 false，界面里 if (IS_DEMO) 的分支会被整段删掉；
//   - 演示模块（lib/demo）在这里被换成空壳，连代码分割出来的独立 chunk 都不会有；
//   - 构建完 scripts/check-prod-bundle.mjs 再扫一遍产物，命中就失败。
function stripDemoInProduction(review) {
  const STUB = '\0empty-demo';
  return {
    name: 'strip-demo-in-production',
    enforce: 'pre',
    resolveId(source, importer) {
      if (review || !importer) return null;
      const normalized = String(source).replace(/\\/g, '/');
      if (/(^|\/)lib\/demo(\/index(\.js)?)?$/.test(normalized) || /^\.\/demo$/.test(normalized)) return STUB;
      return null;
    },
    load(id) {
      if (id !== STUB) return null;
      return [
        "const refuse = () => { throw new Error('演示模块不在正式构建里'); };",
        'export const demoRequest = refuse;',
        'export const demoDownloadAudit = refuse;',
        'export const demoUpload = refuse;',
        'export const getDemoRole = () => "";',
        'export const isDemoSignedIn = () => false;',
        'export const setDemoRole = refuse;',
        'export const resetDemo = refuse;',
      ].join('\n');
    },
  };
}

export default defineConfig(({ mode }) => {
  const review = mode === 'review';
  return {
    base: review ? './' : '/admin/',
    plugins: [stripDemoInProduction(review), react()],
    define: {
      __DEMO__: JSON.stringify(review),
    },
    build: {
      outDir: review ? 'dist-review' : 'dist',
      emptyOutDir: true,
      assetsInlineLimit: review ? 100_000_000 : 4096,
      cssCodeSplit: !review,
      modulePreload: false,
    },
    server: {
      port: 5173,
      proxy: {
        '/api': 'http://127.0.0.1:3100',
      },
    },
  };
});
