// The model comparison runs as one long "test" so it can import the app's TypeScript as-is.
import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["eval/**/*.eval.ts"], testTimeout: 3 * 60 * 60 * 1000 } });
