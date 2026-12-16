// فحص الأسماء الناقصة (no-undef) والمكوّنات: البيلد وvite مابيكشفوش متغيّر مش معرّف، وده اللي كسر صفحة المنهج (addOne is not defined).
import react from 'eslint-plugin-react';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default [
  { linterOptions: { reportUnusedDisableDirectives: 'off' } },
  { ignores: ['dist/**', 'node_modules/**', 'tests/**', 'tools/**'] },
  {
    files: ['**/*.{js,jsx}'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'module', parserOptions: { ecmaFeatures: { jsx: true } }, globals: { ...globals.browser } },
    plugins: { react, 'react-hooks': reactHooks },
    rules: {
      'no-undef': 'error',
      'react/jsx-uses-vars': 'error',
      'react/jsx-no-undef': 'error',
      'react-hooks/exhaustive-deps': 'off', // التعليقات القديمة بتشاور عليها بس
      'no-unused-vars': ['warn', { varsIgnorePattern: '^_', args: 'none' }],
    },
  },
  { files: ['vite.config.js', 'tailwind.config.js', 'postcss.config.js'], languageOptions: { globals: { ...globals.node } } },
];
