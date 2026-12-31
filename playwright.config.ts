import { existsSync } from "node:fs";
import { chromium, defineConfig } from "playwright/test";
import { HOME_TIME_ZONE } from "./src/shared/dates";

function resolveExecutablePath(): string | undefined {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  const bundled = chromium.executablePath();
  if (existsSync(bundled)) return undefined;
  if (existsSync("/usr/bin/google-chrome")) return "/usr/bin/google-chrome";
  return undefined;
}

const executablePath = resolveExecutablePath();

export default defineConfig({
  testDir: "test/e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 2,
  retries: process.env.CI ? 1 : 0,
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  outputDir: "test-results",
  use: {
    browserName: "chromium",
    headless: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    timezoneId: HOME_TIME_ZONE,
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: ["--no-sandbox"],
    },
  },
  projects: [
    {
      name: "desktop",
      testIgnore: ["**/mobile-nav.spec.ts"],
      use: {
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: "mobile",
      testMatch: [
        "**/mobile-nav.spec.ts",
        "**/bags.spec.ts",
        "**/history.spec.ts",
        "**/orders.spec.ts",
        "**/auth-email.spec.ts",
        "**/mobile-sheets.spec.ts",
      ],
      use: {
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      },
    },
  ],
});
