import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist', 'shots']),
  {
    files: ['**/*.{js,jsx}'],
    extends: [
      js.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
  },
  {
    // LeiBox 第三方组件源码（上游原样保留，只做接入适配）：放宽未使用变量，
    // 其余规则照常，避免第三方代码风格拖累项目门禁。
    files: ['src/components/leibox/**/*.js'],
    rules: {
      'no-unused-vars': 'off',
    },
  },
  {
    // 主进程 / 预加载 / 脚本 都是 Node 侧代码，不能用 browser globals
    files: ['**/*.cjs', 'preload.js', 'scripts/**/*.js'],
    languageOptions: {
      globals: globals.node,
      sourceType: 'commonjs',
    },
    rules: {
      'react-hooks/rules-of-hooks': 'off',
      'react-refresh/only-export-components': 'off',
    },
  },
])
