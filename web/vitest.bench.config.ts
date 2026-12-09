import { defineConfig } from "vitest/config";
import baseConfig from "./vitest.config";

// Not mergeConfig: it concatenates `include` arrays, which would drag in the
// whole unit-test suite. The bench config replaces `include` outright.
export default defineConfig({
  ...baseConfig,
  test: {
    ...baseConfig.test,
    include: ["scripts/**/*.bench.ts"],
  },
});
