// Loads the core module in the browser and uses it: a recovery phrase made and checked, a keystore
// sealed and opened, and a vote split. The page reports what happened; init() failing is reported
// as the error code, for the page policy without 'wasm-unsafe-eval'.

const output = document.getElementById("report");

async function main() {
  const sdk = await import("/dist/web/index.js");
  try {
    await sdk.init();
  } catch (error) {
    return { ok: false, initError: error.code };
  }
  const keystore = await import("/dist/web/keystore.js");
  const vote = await import("/dist/web/vote.js");
  const phrase = sdk.Mnemonic.generate();
  const check = sdk.Mnemonic.check(phrase);
  const stored = keystore.encrypt(phrase, "browser password", { memoryKib: 19456, iterations: 2, parallelism: 1 });
  const opened = keystore.decrypt(stored, "browser password");
  const split = vote.split(["alpha", "beta", "gamma"]);
  return {
    ok: check.ok === true && new TextDecoder().decode(opened.phrase) === phrase && split.length === 3,
    words: phrase.split(" ").length,
    failures: [],
  };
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
