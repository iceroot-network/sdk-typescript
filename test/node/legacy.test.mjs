// Ownership proofs (test/suites/legacy.js) through the WebAssembly builds.

import { test } from "node:test";

import "../shared/legacy-checks.js";
import suite from "../suites/legacy.js";
import { nodeEnv } from "./env.mjs";

suite(test, { ...(await nodeEnv()), ownershipChecks: globalThis.IceRootOwnershipChecks });
