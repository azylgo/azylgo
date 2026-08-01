import { pl } from "./pl";

type DeepStrings<T> = {
  [Key in keyof T]: T[Key] extends string
    ? string
    : T[Key] extends readonly (infer Item)[]
      ? readonly DeepStrings<Item>[]
      : DeepStrings<T[Key]>;
};

export type MessageSchema = DeepStrings<typeof pl>;
export type Locale = "pl";

const languagePacks: Record<Locale, MessageSchema> = { pl };

export function getMessages(locale: Locale = "pl"): MessageSchema {
  return languagePacks[locale];
}

export const availableLocales = Object.keys(languagePacks) as Locale[];

