/**
 * The French files must have exactly the keys of the English ones (English is
 * the source). `satisfies Translation<typeof en>` makes a missing or extra key a
 * type error.
 */
export type Translation<T> = {
  [K in keyof T]: T[K] extends string ? string : Translation<T[K]>;
};
