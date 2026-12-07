// The second WebAssembly instance of the Chromium run: a module worker served with no network
// access (connect-src 'none' through default-src 'none'), as a Manifest V3 sandbox page. The page
// fetches the id module's bytes and hands them over; the worker is then described transfers to sign.
//
// Messages: { id, request: { init: bytes } } loads the module; { id, request: { sign: description } }
// answers { id, payload, hex }; { id, request: { probe: url } } answers { fetched } after trying to
// fetch the URL (the answer is false when the worker has no network).

import * as id from "/dist/web/id.js";
import { makeSigner } from "/test/e2e/signer.mjs";

let sign;

self.onmessage = async ({ data: { id: number, request } }) => {
  try {
    if (request.init !== undefined) {
      await id.initId(request.init);
      sign = makeSigner(id);
      self.postMessage({ id: number, result: { ready: true } });
    } else if (request.probe !== undefined) {
      let fetched = true;
      try {
        await fetch(request.probe, { method: "POST" });
      } catch {
        fetched = false;
      }
      self.postMessage({ id: number, result: { fetched } });
    } else {
      self.postMessage({ id: number, result: await sign(request.sign) });
    }
  } catch (error) {
    self.postMessage({ id: number, error: `${error.code ?? error.name}: ${error.message}` });
  }
};
