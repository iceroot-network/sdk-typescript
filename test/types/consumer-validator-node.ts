// Compiled with the Node conditions (tsconfig.node.json): the Node build of `@iceroot-network/sdk/id`
// has the validator's builders, and its declarations say so.

import * as idFormats from "@iceroot-network/sdk/id";

export function validatorBuilders(builder: idFormats.IdBuilder, proven: idFormats.ProvenKey): idFormats.IdDraft[] {
  return [
    builder.shareDeclare(500, 7, "tice1payout"),
    builder.validatorRegister("alpha", proven, proven),
    builder.validatorUpdate("consensus", proven),
    builder.validatorResign("temporary"),
  ];
}
