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

// G-02 icon registry (docs/design-system/ICON_SPECIFICATION.md section 9). Every icon renders
// through `Icon` from @tatva/icons; only its legacy folder may import Lucide (phase 1).
const LUCIDE = new Set(['lucide-react', 'lucide-react-native']);
// Files that draw with SVG on purpose (plan drawings, the compass, picture frames, previews),
// recorded on 24 Nov 2026 (G-02 record). Anything else draws icons with `Icon`.
export const RAW_SVG_EXEMPT = new Set([
  'apps/web/src/app/console/(app)/studio/catalogue/finishes/page.tsx',
  'apps/web/src/components/ai-helpers/parts.tsx',
  'apps/web/src/components/ai-workspace/SettingsPanel.tsx',
  'apps/web/src/components/plan-studio/Canvas2D.tsx',
  'apps/web/src/components/plan-studio/CompassPicker.tsx',
  'apps/web/src/components/plan-studio/ExportDialog.tsx',
  // W3.05: the panel layout preview is a scaled drawing of the pieces, not an icon.
  'apps/web/src/components/plan-studio/PanelTool.tsx',
  // W3.04: the wardrobe front view is a scaled drawing of the sections, not an icon.
  'apps/web/src/components/plan-studio/WardrobeConfigurator.tsx',
  'apps/web/src/components/plan-studio/GetDrawingsDialog.tsx',
  'apps/web/src/components/plan-studio/PlanThumb.tsx',
  'apps/web/src/components/plan-studio/SelectedThingCard.tsx',
  'apps/web/src/components/plan-studio/canvas/SiteLayer.tsx',
  'apps/web/src/components/plan-studio/conversation/pictures.tsx',
  // T2-7: the approximate room's camera plan and top view (plan drawings, W0.01).
  'apps/web/src/components/ai-workspace/ApproximateRoomSheet.tsx',
  // G-17: lines, arrows and triangles drawn on a phone canvas (the user's drawing, not icons).
  'apps/mobile/src/components/canvas/SceneView.tsx',
  // G-03: the top view of a shared room design (a plan drawing).
  'apps/web/src/components/sharing/DesignPlanDrawing.tsx',
  'apps/mobile/src/components/ai-workspace/SettingsPanel.tsx',
  // ARD 09: the region mask painted over the photo (a picture, not an icon).
  'apps/web/src/components/ai-workspace/MaskEditor.tsx',
  'apps/mobile/src/components/ai-workspace/MaskEditor.tsx',
  'apps/mobile/src/components/design/IsoView.tsx',
  'apps/mobile/src/components/design/PlanView.tsx',
  'apps/mobile/src/components/editor/EditorSheets.tsx',
  'apps/mobile/src/components/plans/PlanIso.tsx',
  'apps/mobile/src/components/plans/PlanView2D.tsx',
  'apps/mobile/src/components/verification/CaptureSheets.tsx',
]);
const SCREEN_CODE = /^(apps\/(web|mobile)\/src|packages\/ui-web\/src)\//;

export const iconRules = {
  rules: {
    'no-lucide': {
      meta: {
        type: 'problem',
        messages: {
          lucide:
            'Icons come from the registry: `Icon` from @tatva/icons/web or @tatva/icons/native (G-02). Lucide is imported only in packages/icons/src/legacy.',
        },
        schema: [],
      },
      create(context) {
        if (repoPath(context.filename).startsWith('packages/icons/src/legacy/')) return {};
        const check = (node, value) => {
          if (typeof value !== 'string') return;
          const pkg = value.split('/')[0];
          if (LUCIDE.has(pkg)) context.report({ node, messageId: 'lucide' });
        };
        return {
          ImportDeclaration: (node) => check(node, node.source.value),
          ExportNamedDeclaration: (node) => node.source && check(node, node.source.value),
          ExportAllDeclaration: (node) => check(node, node.source.value),
          ImportExpression: (node) =>
            node.source.type === 'Literal' && check(node, node.source.value),
          CallExpression(node) {
            const callee = node.callee;
            const named =
              (callee.type === 'Identifier' && callee.name === 'require') ||
              (callee.type === 'MemberExpression' &&
                callee.object.type === 'Identifier' &&
                callee.object.name === 'jest' &&
                callee.property.type === 'Identifier' &&
                callee.property.name === 'mock');
            const arg = node.arguments[0];
            if (named && arg && arg.type === 'Literal') check(node, arg.value);
          },
        };
      },
    },
    'no-raw-svg': {
      meta: {
        type: 'problem',
        messages: {
          svg: 'Draw icons with `Icon` from @tatva/icons (G-02). Raw SVG is for plan drawings and pictures only; add the file to RAW_SVG_EXEMPT in eslint.config.mjs with a reason if it draws one.',
        },
        schema: [],
      },
      create(context) {
        const file = repoPath(context.filename);
        const base = file.split('/').pop() ?? '';
        if (!SCREEN_CODE.test(file) || RAW_SVG_EXEMPT.has(file) || /\.(test|spec)\./.test(base))
          return {};
        return {
          JSXOpeningElement(node) {
            if (node.name.type === 'JSXIdentifier' && node.name.name === 'svg')
              context.report({ node, messageId: 'svg' });
          },
          ImportDeclaration(node) {
            if (node.source.value === 'react-native-svg')
              context.report({ node, messageId: 'svg' });
          },
        };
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
    plugins: { 'tatva-kit': kitFreeze, 'tatva-icons': iconRules },
    rules: {
      'tatva-kit/no-new-primitive': 'warn',
      'tatva-icons/no-lucide': 'error',
      'tatva-icons/no-raw-svg': 'error',
    },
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
