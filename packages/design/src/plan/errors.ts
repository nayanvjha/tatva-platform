/** A command the engine refuses, with a plain message for the person (shown as a toast). */
export class PlanCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanCommandError';
  }
}
