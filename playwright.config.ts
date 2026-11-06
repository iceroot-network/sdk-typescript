import { defineConfig } from "@playwright/test";

// The browser tests load the built package (dist/ and build/test/dist/): build both variants first.
// Run one project at a time (npm run test:browser, npm run test:webkit).
export default defineConfig({
  testDir: "test/browser",
  timeout: 120_000,
  fullyParallel: true,
  reporter: [["list"]],
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    {
      name: "webkit",
      use: { browserName: "webkit" },
      // The Manifest V3 extension needs Chromium.
      testMatch: ["chromium.spec.ts"],
    },
  ],
  use: {
    headless: true,
  },
});
