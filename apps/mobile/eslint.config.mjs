import expoConfig from 'eslint-config-expo/flat.js';
import root from '../../eslint.config.mjs';

export default [
  ...root,
  ...expoConfig,
  { ignores: ['.expo/**', 'dist/**', 'jest.setup.ts', 'babel.config.js', 'app.config.ts'] },
];
