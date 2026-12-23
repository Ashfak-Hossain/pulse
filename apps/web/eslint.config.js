// The repo's rules plus Next.js's own. Patterns here start at apps/web, not at the repo root.
import { defineConfig } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import repo from '../../eslint.config.js';

export default defineConfig(
  { ignores: ['next-env.d.ts'] },
  nextVitals,
  repo,
  { languageOptions: { parserOptions: { tsconfigRootDir: import.meta.dirname } } },
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      'max-lines': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': ['error', { max: 100, skipBlankLines: true, skipComments: true }],
      complexity: ['error', 40],
      'max-depth': ['error', 10],
      'max-params': ['error', 10],
    },
  },
);
