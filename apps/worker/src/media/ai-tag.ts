/** Raised by the MB-2 stub; MB-8 replaces the stub with the burned-in "Made with AI" tag. */
export class NotImplementedError extends Error {
  override name = 'NotImplementedError';
}

/**
 * The branch point for AI outputs (21/04 section 4 sequence): every `ai_output` derivative will get
 * the on-image tag here (SC section 12.5 AI rule 1). Not built in MB-2; J-12 catches and reports it.
 */
export function burnAiTag(): never {
  throw new NotImplementedError('burned-in AI tag is built in MB-8');
}
