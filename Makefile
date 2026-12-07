# The end-to-end run of the SDK against a devnet of the IceRoot chain (docs/e2e.md).
#
#   make sdk-3b-e2e E2E_ENV=build/e2e.env       the live run: Node, Chromium, native Rust, the verdict
#   make sdk-3b-e2e-plan E2E_ENV=...            print what the live run would do, run nothing
#   make sdk-3b-e2e-dry                         the dry run: recorded answers, no chain; never a gate result
#   make sdk-3b-e2e-env                         print the names the environment takes
#
# The environment is one file (test/e2e/e2e.env.template is the template) and/or variables named
# ICEROOT_E2E_*. The live run refuses to start without it, prints what it will run, and exits
# non-zero when any case failed or was NOT RUN without an excuse in test/e2e/allow-list.json (never
# an excuse under E2E_STRICT=1, the gate run). Results and artifacts go to E2E_ARTIFACTS.
#
# Build the package first: npm run build. Chromium needs Playwright's browser. The native run
# needs the sibling sdk-rust checkout (SDK_RUST_DIR).

SHELL := /bin/bash
NODE ?= node
STAMP := $(shell date -u +%Y%m%dT%H%M%SZ)
E2E_ARTIFACTS ?= build/e2e/$(STAMP)
SDK_RUST_DIR ?= ../sdk-rust
E2E_RUNNERS ?= node,chromium,rust,go
E2E_STRICT ?= 0

export ICEROOT_E2E_ARTIFACTS := $(E2E_ARTIFACTS)
export ICEROOT_E2E_RUST_DIR ?= $(SDK_RUST_DIR)
export ICEROOT_E2E_RUNNERS := $(E2E_RUNNERS)
export ICEROOT_E2E_STRICT := $(E2E_STRICT)
ifneq ($(strip $(E2E_ENV)),)
export ICEROOT_E2E_ENV_FILE := $(E2E_ENV)
endif

.PHONY: sdk-3b-e2e sdk-3b-e2e-plan sdk-3b-e2e-dry sdk-3b-e2e-env

# The live run needs an environment: a file, or at least the relay in the variables. The target is always
# live: a mode set to dry in the environment file does not turn it into a dry run.
sdk-3b-e2e:
	@if [ -z "$(E2E_ENV)" ] && [ -z "$$ICEROOT_E2E_RELAY" ]; then \
	  echo "sdk-3b-e2e: no environment. Copy test/e2e/e2e.env.template, fill it in and run" >&2; \
	  echo "  make sdk-3b-e2e E2E_ENV=<file>      (or set the ICEROOT_E2E_* variables; make sdk-3b-e2e-env lists them)" >&2; \
	  exit 2; \
	fi
	ICEROOT_E2E_MODE=live $(NODE) test/e2e/run.mjs

sdk-3b-e2e-plan:
	@ICEROOT_E2E_MODE=$${ICEROOT_E2E_MODE:-live} $(NODE) test/e2e/run.mjs --print

# The dry run: no chain is contacted. The recorded answers of the specification stand in; every step
# that needs a chain is NOT RUN, and the summary says so.
sdk-3b-e2e-dry:
	ICEROOT_E2E_MODE=dry ICEROOT_E2E_PHRASE_FILE=$${ICEROOT_E2E_PHRASE_FILE:-test/vectors/id/devnet-fixtures/devnet-phrase.txt} $(NODE) test/e2e/run.mjs

sdk-3b-e2e-env:
	@$(NODE) -e 'import("./test/e2e/environment.mjs").then((m) => { for (const [name, text] of Object.entries(m.NAMES)) console.log("ICEROOT_E2E_" + name.padEnd(20) + text); })'
