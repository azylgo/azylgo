import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { messagesWithEnglishFallback } from "../../lib/i18n";

export type AccountLoadingR1Messages = {
  status: string;
};

export const accountLoadingR1LocaleRegistry: Record<AzylGoLocale, AccountLoadingR1Messages> = {
  pl: { status: "Ładowanie" },
  en: { status: "Loading" },
  uk: { status: "Завантаження" },
  ru: { status: "Загрузка" },
  be: { status: "Загрузка" },
  fr: { status: "Chargement" },
  ar: { status: "جارٍ التحميل" },
  "fa-AF": { status: "در حال بارگذاری" },
  "fa-IR": { status: "در حال بارگذاری" },
  ps: { status: "بارېږي" },
  ur: { status: "لوڈ ہو رہا ہے" },
  so: { status: "Waa la soo rarayaa" },
  am: { status: "በመጫን ላይ" },
};

export function accountLoadingR1Messages(locale: AzylGoLocale): AccountLoadingR1Messages {
  return messagesWithEnglishFallback(accountLoadingR1LocaleRegistry, locale);
}
