// What a setting is worth when its value is the wrong kind, such as "false" in a tick box.

export type Valid<T> = (value: unknown) => value is T;

export const isBoolean: Valid<boolean> = (value): value is boolean => typeof value === 'boolean';
export const isCount = (most: number): Valid<number> => (value): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= most;
export const isOneOf = <T extends string>(...choices: T[]): Valid<T> => (value): value is T => (choices as unknown[]).includes(value);

/** The first value that is the right kind, in the order given. */
export function firstValid<T>(values: unknown[], valid: Valid<T>, fallback: T): T {
  const found = values.find(valid);
  return found === undefined ? fallback : found;
}
