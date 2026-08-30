import type { AzylGoLocale } from "../../lib/azylgo-locale";
import {
  AZYLGO_CAPABILITY_LOCALES,
  supportsAzylGoCapability,
} from "../../lib/i18n-capabilities";
import { messagesWithEnglishFallback } from "../../lib/i18n";

export const LIFE_TO_LAW_LOCALES = AZYLGO_CAPABILITY_LOCALES.lifeToLaw;
export type LifeToLawLocale = (typeof LIFE_TO_LAW_LOCALES)[number];

export function isLifeToLawLocale(locale: AzylGoLocale): locale is LifeToLawLocale {
  return supportsAzylGoCapability("lifeToLaw", locale);
}

type BoundaryMessages = { eyebrow: string; title: string; lead: string; documents: string };

export const lifeToLawBoundaryLocaleRegistry = {
  pl: { eyebrow: "JĘZYK TEJ ŚCIEŻKI", title: "Nie przełączymy Cię po cichu na inny język.", lead: "Ta prowadzona ścieżka jest obecnie dostępna po polsku, angielsku, ukraińsku i rosyjsku. Możesz zmienić język albo dodać dokumenty teraz.", documents: "Dodaj dokumenty" },
  en: { eyebrow: "THIS PATH'S LANGUAGE", title: "We will not silently switch you to another language.", lead: "This guided path is currently available in Polish, English, Ukrainian, and Russian. You can change language or add documents now.", documents: "Add documents" },
  uk: { eyebrow: "МОВА ЦЬОГО ШЛЯХУ", title: "Ми не будемо непомітно перемикати вас на іншу мову.", lead: "Цей покроковий шлях зараз доступний польською, англійською, українською та російською. Ви можете змінити мову або додати документи.", documents: "Додати документи" },
  ru: { eyebrow: "ЯЗЫК ЭТОГО ПУТИ", title: "Мы не будем незаметно переключать вас на другой язык.", lead: "Этот пошаговый путь сейчас доступен на польском, английском, украинском и русском. Можно сменить язык или добавить документы.", documents: "Добавить документы" },
  be: { eyebrow: "МОВА ГЭТАГА ШЛЯХУ", title: "Мы не будзем непрыкметна пераключаць вас на іншую мову.", lead: "Гэты пакрокавы шлях цяпер даступны па-польску, па-англійску, па-ўкраінску і па-руску. Вы можаце змяніць мову або дадаць дакументы.", documents: "Дадаць дакументы" },
  fr: { eyebrow: "LANGUE DE CE PARCOURS", title: "Nous ne vous ferons pas changer de langue sans vous prévenir.", lead: "Ce parcours guidé est actuellement disponible en polonais, anglais, ukrainien et russe. Vous pouvez changer de langue ou ajouter des documents maintenant.", documents: "Ajouter des documents" },
  ar: { eyebrow: "لغة هذا المسار", title: "لن نغيّر لغتك بصمت.", lead: "هذا المسار الإرشادي متاح حالياً بالبولندية والإنجليزية والأوكرانية والروسية. يمكنك تغيير اللغة أو إضافة الوثائق الآن.", documents: "أضف الوثائق" },
  "fa-AF": { eyebrow: "زبان این مسیر", title: "ما زبان شما را بدون آگاهی تغییر نمی‌دهیم.", lead: "این مسیر راهنمایی‌شده اکنون به پولندی، انگلیسی، اوکراینی و روسی موجود است. می‌توانید زبان را تغییر دهید یا اکنون اسناد را اضافه کنید.", documents: "افزودن اسناد" },
  "fa-IR": { eyebrow: "زبان این مسیر", title: "زبان شما را بدون اطلاع تغییر نمی‌دهیم.", lead: "این مسیر راهنما اکنون به زبان‌های لهستانی، انگلیسی، اوکراینی و روسی در دسترس است. می‌توانید زبان را تغییر دهید یا مدارک را اضافه کنید.", documents: "افزودن مدارک" },
  ps: { eyebrow: "د دې لارې ژبه", title: "موږ به ستاسو ژبه په پټه بدله نه کړو.", lead: "دا لارښود شوی بهیر اوس په پولنډي، انګلیسي، اوکرایني او روسي ژبو شته. ژبه بدلولی شئ یا اوس اسناد ورزیاتولی شئ.", documents: "اسناد ورزیات کړئ" },
  ur: { eyebrow: "اس راستے کی زبان", title: "ہم خاموشی سے آپ کی زبان تبدیل نہیں کریں گے۔", lead: "یہ رہنمائی والا راستہ فی الحال پولش، انگریزی، یوکرینی اور روسی میں دستیاب ہے۔ آپ زبان بدل سکتے ہیں یا ابھی دستاویزات شامل کر سکتے ہیں۔", documents: "دستاویزات شامل کریں" },
  so: { eyebrow: "LUQADDA JIDKAN", title: "Si qarsoodi ah kuuguma beddeli doonno luqad kale.", lead: "Jidkan hagidda leh hadda waxa lagu heli karaa Boolish, Ingiriisi, Yukreeniyaan iyo Ruush. Waxaad beddeli kartaa luqadda ama hadda ku dari kartaa dukumenti.", documents: "Ku dar dukumenti" },
  am: { eyebrow: "የዚህ መንገድ ቋንቋ", title: "ሳናሳውቅዎ ወደ ሌላ ቋንቋ አንቀይርዎትም።", lead: "ይህ የሚመራ መንገድ አሁን በፖላንድኛ፣ በእንግሊዝኛ፣ በዩክሬንኛና በሩሲያኛ ይገኛል። ቋንቋውን መቀየር ወይም ሰነዶችን አሁን ማከል ይችላሉ።", documents: "ሰነዶችን ያክሉ" },
} as const satisfies Record<AzylGoLocale, BoundaryMessages>;

export function lifeToLawBoundaryMessages(locale: AzylGoLocale): BoundaryMessages {
  return messagesWithEnglishFallback(lifeToLawBoundaryLocaleRegistry, locale);
}
