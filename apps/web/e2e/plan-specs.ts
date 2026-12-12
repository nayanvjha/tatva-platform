// The Plan Studio specs (DS-027 onward). They run only in their own projects when PLAN_STUDIO_E2E=on;
// the default desktop and mobile projects ignore them. BF-198 (D-BF-1988): kept in its own file so a
// unit test (src/lib/plan-specs.test.ts) can check every e2e/plan-*.spec.ts is listed here.
export const PLAN_SPECS = [
  /plan-(perf|load|behaviour|a11y|touch|floors|generator-v2|boq|modes|home|conversation|requirements|durable-save|confirm|simple-options|simple-workspace|simple-phone|checks-simple|simple-edits|simple-actions|simple-safety|rule-provenance|vastu|vastu-edit|furniture|furniture-drag|furniture-words|furniture-catalogue|3d|3d-editor|compare-3d|account-save|model-path|estimate|share|review|pack|estimate-bands|site|multi-floor|beginner-phone)\.spec\.ts$/,
  // BF-170: the beginner suite (plan-beginner-*.spec.ts) runs only in its own projects.
  /plan-beginner-.*\.spec\.ts$/,
];
