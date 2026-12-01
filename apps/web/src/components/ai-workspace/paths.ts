/** AI Redesign workspace (D-ARD-01): addresses on the public host. Private pages, never indexed. */
export const WORKSPACE_PATH = '/studio/ai/workspace';
export const workspacePath = (projectId: string) =>
  `${WORKSPACE_PATH}/${encodeURIComponent(projectId)}`;
/** The workspace with a sample room on the canvas (guest preview, or a new design from a sample). */
export const workspaceSamplePath = (file: string) =>
  `${WORKSPACE_PATH}?sample=${encodeURIComponent(file)}`;
/** Where a guest's settings and chosen sample wait while they sign in (session storage only). */
export const DRAFT_KEY = 'tatva:workspace-draft';
/** AI3-07: "Start from an idea" (a picture with no photo) and its results. */
export const IDEA_PATH = `${WORKSPACE_PATH}/idea`;
export const ideaPath = (category?: string) =>
  category ? `${IDEA_PATH}?category=${encodeURIComponent(category)}` : IDEA_PATH;
export const ideaRunPath = (runId: string) => `${IDEA_PATH}/${encodeURIComponent(runId)}`;
