import { defineConfig } from "@playwright/test";

// The end-to-end run in Chromium (test/e2e/chromium.e2e.ts). It needs the environment of
// `make sdk-3b-e2e` (see docs/e2e.md) and the package built (npm run build): run it through the
// Makefile, which names the environment and the artifacts directory.
export default defineConfig({
  testDir: "test/e2e",
  testMatch: "*.e2e.ts",
  workers: 1,
  reporter: [["list"]],
  use: {
    browserName: "chromium",
    headless: true,
  },
});
