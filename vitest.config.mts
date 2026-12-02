import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["lib/**/*.test.ts"],
    // Type-level tests (e.g. "createFilePolicy(['exe']) must not compile")
    // live in *.test-d.ts files and are checked by the TypeScript compiler.
    typecheck: {
      enabled: true,
      include: ["lib/**/*.test-d.ts"],
    },
  },
});
