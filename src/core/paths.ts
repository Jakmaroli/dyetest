/**
 * Checks for names and folders that come from outside, made once where they are read.
 * Everything built from them afterwards stays inside an allowed folder.
 */
import { resolve, sep } from "node:path";

/** Letters, digits, dot, dash and underscore. No separator, and no leading dot. */
const NAME = /^\w[\w.-]*$/;

/** `value` if it can safely be one part of a path. */
export function plainName(value: string, what: string, shape = NAME): string {
  if (!shape.test(value)) throw new Error(`Not a ${what} name: ${value}`);
  return value;
}

/** `folder` in full, refused unless it is below one of `roots`. */
export function folderInside(folder: string, roots: string[]): string {
  const full = resolve(folder);
  if (roots.some((root) => full.startsWith(`${resolve(root)}${sep}`))) return full;
  throw new Error(`Not inside ${roots.join(" or ")}: ${folder}`);
}
