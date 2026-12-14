// Shared by the Node tests: the build directories.

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const dist = join(root, "dist");
export const testDist = join(root, "build", "test", "dist");

/** The version of the package under test: package.json, never a literal that the next bump would break. */
export const packageVersion = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
