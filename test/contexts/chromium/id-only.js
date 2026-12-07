// The id entry on its own: the page imports only /dist/web/id.js, calls initId() and uses the
// module. It fetches the ID module and not the core module, and reports the `.wasm` files it fetched.

const output = document.getElementById("report");

async function main() {
  const id = await import("/dist/web/id.js");
  const before = id.isIdInitialized();
  await id.initId();
  const key = id.IdKey.fromSeed(new Uint8Array(32).fill(7));
  const address = key.address("tice");
  key.release();
  const floor = id.FeeSchedule.firstMilestone().toJSON().minFee;
  const wasm = performance
    .getEntriesByType("resource")
    .map((entry) => new URL(entry.name).pathname.split("/").pop())
    .filter((name) => name.endsWith(".wasm"))
    .sort();
  return { ok: !before && address.startsWith("tice1") && floor.length > 0, before, wasm };
}

main().then(
  (report) => {
    output.textContent = JSON.stringify(report);
    output.dataset.done = "true";
  },
  (error) => {
    output.textContent = JSON.stringify({ ok: false, error: String(error) });
    output.dataset.done = "true";
  },
);
