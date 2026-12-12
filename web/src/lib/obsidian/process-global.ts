/**
 * A process-wide value stored on globalThis under
 * `Symbol.for("obsidian-lens.<name>")`, created on first use.
 *
 * Next compiles instrumentation.ts in its own module layer, so the service
 * created by the warm-up and the pages/route handlers run different copies of
 * the vault modules. Caches keyed by notes or snapshots (which those layers
 * share) must therefore not live in module scope, or each layer would refill
 * its own copy. Like the service singleton, the values survive dev HMR, so
 * edits to the code that fills them need a dev server restart.
 */
export function processGlobal<T>(name: string, create: () => T): T {
  const key = Symbol.for(`obsidian-lens.${name}`);
  const registry = globalThis as unknown as Record<symbol, T | undefined>;
  let value = registry[key];
  if (value === undefined) {
    value = create();
    registry[key] = value;
  }
  return value;
}
