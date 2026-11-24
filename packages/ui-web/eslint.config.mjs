import nextVitals from 'eslint-config-next/core-web-vitals';
import root from '../../eslint.config.mjs';

// The web kit follows the web app's React rules (hooks, a11y basics) on top of the root config.
export default [...root, ...nextVitals];
