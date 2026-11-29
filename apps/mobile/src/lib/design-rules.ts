import { DesignRulesResponse } from '@tatva/contracts';
import { DEFAULT_RULES, type RuleSet, ruleSetFromValues } from '@tatva/design';
import { useEffect, useSyncExternalStore } from 'react';
import { api } from './api';

/**
 * AI3-03: the one rule set everywhere. The phone runs the same validator as the API, so it asks
 * `GET /design/rules` for the active clearance values once per app session and uses them. Until
 * the answer arrives, offline, on any error, or on a server without the route, the compiled
 * defaults apply (an older app never asks and keeps them too).
 */
let rules: RuleSet = DEFAULT_RULES;
let asked: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: RuleSet) {
  if (next === rules) return;
  rules = next;
  for (const l of listeners) l();
}

/** The live rule set now (compiled defaults until a fetch succeeds). */
export function liveDesignRules(): RuleSet {
  return rules;
}

/** Fetches the active set once per session; a failure leaves the current set and allows a retry. */
export function loadDesignRules(): Promise<void> {
  asked ??= Promise.resolve()
    .then(() => api.request('/design/rules', { schema: DesignRulesResponse }))
    .then((body) => set(ruleSetFromValues(body.rules, DEFAULT_RULES)))
    .catch(() => {
      asked = null;
    });
  return asked;
}

/** For tests and sign-out: back to the compiled defaults. */
export function resetDesignRules(): void {
  asked = null;
  set(DEFAULT_RULES);
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** The live rule set, asking the server once; re-renders when the answer arrives. */
export function useDesignRules(): RuleSet {
  useEffect(() => {
    void loadDesignRules();
  }, []);
  return useSyncExternalStore(subscribe, liveDesignRules, liveDesignRules);
}
