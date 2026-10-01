import nextVitals from 'eslint-config-next/core-web-vitals';
import root from '../../eslint.config.mjs';

export default [
  ...root,
  ...nextVitals,
  { ignores: ['.next/**', 'next-env.d.ts', 'playwright-report/**'] },
];
