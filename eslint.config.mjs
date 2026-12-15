// Static analysis for ACE: Malinois (see AGENTS.md §2, §3, §7).
//
// Three ideas, enforced rather than documented:
//   1. the simulation and behaviour layers stay headless (no DOM globals, no
//      imports from render/ui/input) so they can be unit-tested in Node
//   2. every module stays small enough to read (complexity, params, length)
//   3. no silent failures and no debug output in shipped code
import globals from 'globals';

const SIZE_RULES = {
  complexity: ['error', 12],
  'max-params': ['error', 6],
  'max-depth': ['error', 4],
  'max-nested-callbacks': ['error', 3],
  'max-lines-per-function': ['error', { max: 70, skipBlankLines: true, skipComments: true }],
  'max-lines': ['error', { max: 600, skipBlankLines: true, skipComments: true }],
};

const CORRECTNESS_RULES = {
  eqeqeq: ['error', 'always'],
  'no-var': 'error',
  'prefer-const': 'error',
  curly: ['error', 'multi-line'],
  'no-console': 'error',
  'no-unused-vars': ['error', { args: 'after-used', argsIgnorePattern: '^_' }],
  'no-implicit-coercion': ['error', { boolean: false, number: true, string: false }],
  'no-param-reassign': ['error', { props: false }],
  'no-return-assign': 'error',
  'no-shadow': 'error',
  'no-else-return': ['error', { allowElseIf: true }],
  'consistent-return': ['error', { treatUndefinedAsUnspecified: true }],
  'getter-return': 'error',
  'no-promise-executor-return': 'error',
};

// The headless layers may not touch the browser: behaviour must be testable in
// Node and independent of the renderer.
const HEADLESS_GLOBALS = {
  window: 'readonly',
  document: 'readonly',
  navigator: 'readonly',
  localStorage: 'readonly',
  requestAnimationFrame: 'readonly',
  cancelAnimationFrame: 'readonly',
  setTimeout: 'readonly',
  setInterval: 'readonly',
  performance: 'readonly',
  Image: 'readonly',
  Audio: 'readonly',
  ImageData: 'readonly',
  fetch: 'readonly',
  location: 'readonly',
};

const FORBID_GLOBALS = Object.keys(HEADLESS_GLOBALS);

export default [
  {
    ignores: ['node_modules/**', '_site/**', 'assets/**', 'screenshots/**', '**/__pycache__/**'],
  },

  // ---- browser code -------------------------------------------------------
  {
    files: ['src/**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: globals.browser,
    },
    rules: {
      ...CORRECTNESS_RULES,
      ...SIZE_RULES,
      'no-console': 'error',
    },
  },

  // ---- headless layers: core, sim, anim -----------------------------------
  {
    files: ['src/core/**/*.js', 'src/sim/**/*.js', 'src/anim/**/*.js'],
    languageOptions: {
      globals: {},
    },
    rules: {
      // no window/document/etc. at all — the module must run in bare Node
      'no-restricted-globals': [
        'error',
        ...FORBID_GLOBALS.map((name) => ({
          name,
          message: `headless layer: ${name} is not available (headless-testable behaviour only, see AGENTS.md §2)`,
        })),
      ],
      // layering: core is standalone; sim may use core; anim may use core + sim
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['**/render/**', '**/ui/**', '**/input/**', '**/main.js'], message: 'headless layer must not import browser layers' },
            { group: ['**/anim/**'], message: 'headless layer must not import anim' },
          ],
        },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'use a seeded PRNG (deterministic simulation, AGENTS.md §4)' },
        { object: 'Date', property: 'now', message: 'time arrives as dt, not from the wall clock' },
      ],
    },
  },

  // core must not import anything else in src/
  {
    files: ['src/core/**/*.js'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['**/sim/**', '**/anim/**', '**/render/**', '**/ui/**', '**/input/**', '**/main.js'], message: 'src/core is standalone' },
          ],
        },
      ],
    },
  },

  // ---- renderer -----------------------------------------------------------
  {
    files: ['src/render/**/*.js'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [{ group: ['**/ui/**', '**/input/**', '**/main.js'], message: 'renderer must not depend on UI/input' }],
        },
      ],
    },
  },

  // ---- node scripts (tests, tools) ----------------------------------------
  {
    files: ['tests/**/*.mjs', 'tools/**/*.mjs'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: globals.node,
    },
    rules: {
      ...CORRECTNESS_RULES,
      'no-console': 'off',
      'max-lines': ['error', { max: 700, skipBlankLines: true, skipComments: true }],
      'max-lines-per-function': ['error', { max: 400, skipBlankLines: true, skipComments: true }],
    },
  },
];
