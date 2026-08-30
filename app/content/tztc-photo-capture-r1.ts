import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { messagesWithEnglishFallback } from "../../lib/i18n";

export type TztcPhotoCaptureR1Messages = {
  reviewed: string;
};

export const tztcPhotoCaptureR1LocaleRegistry: Record<AzylGoLocale, TztcPhotoCaptureR1Messages> = {
  pl: { reviewed: "Sprawdziłem(-am) to pole" },
  en: { reviewed: "I checked this field" },
  uk: { reviewed: "Я перевірив(-ла) це поле" },
  ru: { reviewed: "Я проверил(а) это поле" },
  be: { reviewed: "Я праверыў(-ла) гэта поле" },
  fr: { reviewed: "J’ai vérifié ce champ" },
  ar: { reviewed: "لقد راجعت هذا الحقل" },
  "fa-AF": { reviewed: "این بخش را بررسی کردم" },
  "fa-IR": { reviewed: "این بخش را بررسی کردم" },
  ps: { reviewed: "ما دا برخه وکتله" },
  ur: { reviewed: "میں نے یہ خانہ جانچ لیا ہے" },
  so: { reviewed: "Waan hubiyey qodobkan" },
  am: { reviewed: "ይህን መስክ አረጋግጫለሁ" },
};

export function tztcPhotoCaptureR1Messages(locale: AzylGoLocale): TztcPhotoCaptureR1Messages {
  return messagesWithEnglishFallback(tztcPhotoCaptureR1LocaleRegistry, locale);
}
