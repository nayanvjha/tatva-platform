import nextVitals from 'eslint-config-next/core-web-vitals';
import tseslint from 'typescript-eslint';
import root from '../../eslint.config.mjs';

// The icon package follows the web app's React rules on top of the root config. The Node build
// scripts are plain JavaScript (no type information), as in the root config.
export default [
  ...root,
  ...nextVitals,
  { ignores: ['dist/**', '.check-*/**'] },
  {
    files: ['**/*.{js,mjs,cjs}'],
    ...tseslint.configs.disableTypeChecked,
    rules: {
      ...tseslint.configs.disableTypeChecked.rules,
      '@typescript-eslint/consistent-type-imports': 'off',
      'no-console': 'off',
    },
  },
];
