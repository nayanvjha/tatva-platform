/**
 * The adapters the API may call synchronously (the intake check, inline text steps) and price
 * (ARD 03C envelope reservation). Its own file so the gateway and the intake service can both
 * inject it without importing each other.
 */
export const AI_REGISTRY = Symbol('AI_REGISTRY');
