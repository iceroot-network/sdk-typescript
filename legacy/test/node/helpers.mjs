// Shared by the Node tests: the build directories of the legacy package.

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const dist = join(root, "dist");
export const testDist = join(root, "build", "test", "dist");
