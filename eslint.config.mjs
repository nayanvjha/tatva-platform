// Root ESLint flat config. Each workspace runs `eslint .` from its own directory and
// resolves this file upward; apps/web and apps/mobile add their framework rules on top.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// G-01 freeze (04_DESIGN_SYSTEM.md section 14 step 1): new button, menu, dialog or toast
// components belong in packages/ui-web (web) or the phone kit. A new file with one of those words
// in its name outside the kit warns (not an error); the files below existed on 24 Nov 2026 and are
// listed in docs/design-system/MIGRATION_LIST.md with the prompt that retires each.
const KIT_FREEZE_LEGACY = new Set([
  'apps/mobile/src/components/Button.tsx',
  'apps/mobile/src/components/IconButton.tsx',
  'apps/mobile/src/components/boards/DeleteBoardDialog.tsx',
  'apps/mobile/src/components/community/TileMenu.tsx',
  'apps/mobile/src/components/messaging/ComposerMenu.tsx',
  'apps/mobile/src/components/safety/OverflowMenu.tsx',
  'apps/web/src/app/console/(app)/areas/AreaDialogs.tsx',
  'apps/web/src/app/console/(app)/kit/DialogDemo.tsx',
  'apps/web/src/app/console/(app)/people/[id]/RecordDialogs.tsx',
  'apps/web/src/app/console/(app)/removal-requests/RemovalDialogs.tsx',
  'apps/web/src/app/console/(app)/studio/StudioDialogs.tsx',
  'apps/web/src/app/console/(app)/studio/library/LibraryDialogs.tsx',
  'apps/web/src/app/console/(app)/styles/StyleDialogs.tsx',
  'apps/web/src/components/admin/ReasonDialog.tsx',
  'apps/web/src/components/ai-workspace/ExportDialog.tsx',
  'apps/web/src/components/ai-workspace/ShareDialog.tsx',
  'apps/web/src/components/plan-studio/ContextMenu.tsx',
  'apps/web/src/components/plan-studio/ExportDialog.tsx',
  'apps/web/src/components/plan-studio/GetDrawingsDialog.tsx',
  'apps/web/src/components/plan-studio/ProjectMenu.tsx',
  'apps/web/src/components/plan-studio/SimpleMenu.tsx',
  'apps/web/src/components/plan-studio/UndoToast.tsx',
  'apps/web/src/components/plan-studio/account/ConflictDialog.tsx',
  'apps/web/src/components/plan-studio/account/MoveToAccountDialog.tsx',
  'apps/web/src/components/plan-studio/review/ReportDialog.tsx',
  'apps/web/src/components/plan-studio/share/ShareDialog.tsx',
  'apps/web/src/components/ui/Button.tsx',
  'apps/web/src/components/ui/Dialog.tsx',
  'apps/web/src/components/ui/Toast.tsx',
  'apps/web/src/components/verification/DecisionDialogs.tsx',
]);
const FREEZE_NAME = /(Button|Menu|Dialog|Toast)[^/]*\.(tsx?|jsx?)$/;

/** Path from the repository root, whatever directory ESLint runs from. */
const repoPath = (file) =>
  /(?:^|\/)((?:apps|packages)\/.*)$/.exec(file.replace(/\\/g, '/'))?.[1] ?? '';

export const kitFreeze = {
  rules: {
    'no-new-primitive': {
      meta: {
        type: 'suggestion',
        messages: {
          frozen:
            'New button, menu, dialog or toast components go in packages/ui-web (G-01 freeze). Compose the kit instead, or add the primitive there.',
        },
        schema: [],
      },
      create(context) {
        const file = repoPath(context.filename);
        const base = file.split('/').pop() ?? '';
        const watched =
          (file.startsWith('apps/') || file.startsWith('packages/')) &&
          !file.startsWith('packages/ui-web/') &&
          !/\.(test|spec)\./.test(base) &&
          FREEZE_NAME.test(base) &&
          !KIT_FREEZE_LEGACY.has(file);
        return watched
          ? {
              Program(node) {
                context.report({ node, messageId: 'frozen' });
              },
            }
          : {};
      },
    },
  },
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      '**/.expo/**',
      '**/.turbo/**',
      '**/coverage/**',
      '**/*.config.{js,cjs,mjs}',
      '**/next-env.d.ts',
      '**/expo-env.d.ts',
      '**/vitest.config.ts',
      '**/playwright.config.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'no-console': 'error',
    },
  },
  {
    files: ['**/*.{ts,tsx,js,jsx}'],
    plugins: { 'tatva-kit': kitFreeze },
    rules: { 'tatva-kit/no-new-primitive': 'warn' },
  },
  {
    // Plain JavaScript build scripts are not part of any tsconfig: lint them without type information.
    files: ['**/*.{js,mjs,cjs}'],
    ...tseslint.configs.disableTypeChecked,
    rules: { ...tseslint.configs.disableTypeChecked.rules, 'no-console': 'off' },
  },
  {
    // Tests may use looser typing on supertest bodies and fixtures.
    files: ['**/*.test.ts', '**/*.spec.ts', '**/test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
    },
  },
);
