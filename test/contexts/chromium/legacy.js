// Runs the ownership proof vectors in the browser: every record through the published browser
// build's legacy entry point, and the signing records through the test build's seam for fixed
// auxiliary bytes. The test serves the vectors at /vectors/S08-ownership-proofs.jsonl.

const output = document.getElementById("report");

async function main() {
  const ownership = await import("/dist/web/legacy.js");
  const testLegacy = await import("/build/test/dist/web/legacy.js");
  await ownership.initLegacy();
  await testLegacy.initLegacy();
  const text = await (await fetch("/vectors/S08-ownership-proofs.jsonl")).text();
  const records = text
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line))
    .filter((record) => record.op !== "meta");
  const report = await globalThis.IceRootOwnershipChecks.run(ownership, { ...testLegacy.testing, ownership: testLegacy }, records);
  return { ...report, records: records.length };
}

main().then(
  (report) => {
    output.textContent = JSON.stringify(report, null, 2);
    output.dataset.done = "true";
  },
  (error) => {
    output.textContent = JSON.stringify({ ok: false, error: String(error) });
    output.dataset.done = "true";
  },
);
