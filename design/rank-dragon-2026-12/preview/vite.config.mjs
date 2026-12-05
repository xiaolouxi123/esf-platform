import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = fileURLToPath(new URL('.', import.meta.url));
const launcher = path.resolve(here, '../../../esf-launcher');

export default {
  root: here,
  base: './',
  resolve: {
    alias: [
      { find: '../lib/rankLadder', replacement: path.join(launcher, 'src/lib/rankLadder.js') },
      { find: /^react$/, replacement: path.join(launcher, 'node_modules/react') },
      { find: /^react-dom$/, replacement: path.join(launcher, 'node_modules/react-dom') },
      { find: /^react-dom\/client$/, replacement: path.join(launcher, 'node_modules/react-dom/client.js') },
      { find: /^react\/jsx-runtime$/, replacement: path.join(launcher, 'node_modules/react/jsx-runtime.js') },
    ],
  },
  oxc: { jsx: { runtime: 'automatic' } },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    assetsInlineLimit: 100000000,
    cssCodeSplit: false,
    modulePreload: false,
  },
};
