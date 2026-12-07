import { defineConfig } from "@playwright/test";

// The browser test loads the built legacy package (legacy/dist/ and legacy/build/test/dist/):
// build both variants first. Run one project at a time (npm run test:browser).
export default defineConfig({
  testDir: "test/browser",
  timeout: 120_000,
  reporter: [["list"]],
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
  use: {
    headless: true,
  },
});
