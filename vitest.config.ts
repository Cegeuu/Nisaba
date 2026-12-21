import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: {
    alias: { "~": fileURLToPath(new URL("./app", import.meta.url)) },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // Integration tests share one database; run files one after another.
    fileParallelism: false,
    globalSetup: ["tests/global-setup.ts"],
    env: {
      NODE_ENV: "test",
      APP_ORIGIN: "http://localhost:3000",
      // Test-only key. Never used outside the test database.
      MASTER_KEY: Buffer.alloc(32, 7).toString("base64"),
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://nisaba_app:app-dev@localhost:5432/nisaba_test",
    },
  },
});
