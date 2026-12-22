/** Checks one field and tells TypeScript its type. */
export type Check<T> = (value: unknown) => value is T;

type Shape = Record<string, Check<unknown>>;
type Fields<S extends Shape> = { [K in keyof S]: S[K] extends Check<infer T> ? T : never };

/** The message types described by a table of shapes. */
export type MessageOf<S extends Record<string, Shape>> = {
  [K in keyof S]: { type: K } & Fields<S[K]>;
}[keyof S];

/** A message that does not match docs/protocol.md exactly. */
export class BadMessage extends Error {}

/** Reads JSON text as an object with exactly the fields in shape. */
export function parseFields<S extends Shape>(text: unknown, shape: S, maxLength: number): Fields<S> {
  const fields = parseObject(text, maxLength);
  checkFields(fields, shape);
  return fields as Fields<S>;
}

/** Reads one versioned message whose type is in the table. */
export function parseMessage<S extends Record<string, Shape>>(text: unknown, shapes: S, maxLength: number): MessageOf<S> {
  const { v, type, ...fields } = parseObject(text, maxLength);
  // Object.hasOwn keeps names such as "constructor" from matching.
  if (v !== 1 || typeof type !== "string" || !Object.hasOwn(shapes, type)) {
    throw new BadMessage("unknown message");
  }
  const shape = shapes[type];
  if (shape === undefined) throw new BadMessage("unknown message");
  checkFields(fields, shape);
  return { type, ...fields } as MessageOf<S>;
}

function parseObject(text: unknown, maxLength: number): Record<string, unknown> {
  if (typeof text !== "string" || text.length > maxLength) throw new BadMessage("not a short text");
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new BadMessage("not JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new BadMessage("not an object");
  return { ...value };
}

function checkFields(fields: Record<string, unknown>, shape: Shape): void {
  const names = Object.keys(shape);
  if (Object.keys(fields).length !== names.length) throw new BadMessage("wrong fields");
  for (const name of names) {
    if (!Object.hasOwn(fields, name) || !shape[name]?.(fields[name])) throw new BadMessage(`bad field ${name}`);
  }
}

/** Accepts text that matches a pattern. */
export const textLike =
  (pattern: RegExp): Check<string> =>
  (value): value is string =>
    typeof value === "string" && pattern.test(value);

/** Accepts text from 1 to max characters. */
export const textUpTo =
  (max: number): Check<string> =>
  (value): value is string =>
    typeof value === "string" && value.length > 0 && value.length <= max;

/** Accepts whole numbers from min to max. */
export const wholeNumber =
  (min: number, max: number): Check<number> =>
  (value): value is number =>
    Number.isInteger(value) && Number(value) >= min && Number(value) <= max;

/** Accepts one of a few fixed words. */
export const oneOf =
  <T extends string>(...words: T[]): Check<T> =>
  (value): value is T =>
    words.some((word) => word === value);

/** Accepts true or false. */
export const isBoolean: Check<boolean> = (value): value is boolean => typeof value === "boolean";

/** Accepts null, or whatever check accepts. */
export const orNull =
  <T>(check: Check<T>): Check<T | null> =>
  (value): value is T | null =>
    value === null || check(value);
