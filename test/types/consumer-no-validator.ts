// Compiled with the default conditions (tsconfig.json, the bundler's resolution): the browser's
// declarations of `@iceroot-network/sdk/id` have no validator builder, as the browser's build has none.

import * as idFormats from "@iceroot-network/sdk/id";

export function noValidatorBuilders(builder: idFormats.IdBuilder, proven: idFormats.ProvenKey): void {
  // @ts-expect-error a browser build has no validator function
  builder.shareDeclare(500, 7, "tice1payout");
  // @ts-expect-error a browser build has no validator function
  builder.validatorRegister("alpha", proven, proven);
  // @ts-expect-error a browser build has no validator function
  builder.validatorUpdate("consensus", proven);
  // @ts-expect-error a browser build has no validator function
  builder.validatorResign("temporary");
}
