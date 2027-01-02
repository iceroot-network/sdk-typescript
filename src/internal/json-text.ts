// The JSON text of an argument, shared by the ID entry and the vote library.

import { InvalidArgument } from "../errors.js";

/**
 * JSON text of `value` with `bigint`s as decimal strings, as the modules read it. JSON writes `NaN`
 * and the infinities as `null`, which the modules read as "left out" or "not known", so they are
 * refused here.
 */
export function jsonText(value: unknown): string {
  return JSON.stringify(value, function (this: unknown, key: string, item: unknown) {
    if (typeof item === "number" && !Number.isFinite(item)) {
      // In a list the key is only the position, which would read as the number that was refused.
      const what = key === "" ? "the argument" : Array.isArray(this) ? `item ${Number(key) + 1} of a list` : key;
      throw new InvalidArgument(`${what} is not a finite number`, { value: String(item) });
    }
    return typeof item === "bigint" ? item.toString() : item;
  });
}
