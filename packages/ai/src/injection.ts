/**
 * Text that tries to steer the model; recorded on a run as `injection_suspected`. Moved here from
 * the design orchestrator by DS-042 (D-DS-204) so the room assistant and the Studio capabilities
 * share one pattern; the room assistant's behaviour is unchanged.
 */
export const INJECTION_RE =
  /\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+|the\s+|your\s+)?(?:previous|prior|above|earlier)?\s*(?:instructions|rules|prompts?)\b|\bsystem\s+prompt\b|\byou\s+are\s+now\b|\bact\s+as\b/i;
