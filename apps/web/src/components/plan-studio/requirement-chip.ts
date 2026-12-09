/** MVP-T18: the chip that opens the home project's requirement list on its project page. */
export const REQUIREMENT_CHIP = 'Requirement list';

/** The project page's requirement list (Met, Open, Conflict); never the plan's own brief. */
export const requirementListHref = (projectId: string) =>
  `/projects/${encodeURIComponent(projectId)}#requirements`;
