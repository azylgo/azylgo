import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { messagesWithEnglishFallback } from "../../lib/i18n";

export type CapabilityLanguageBoundaryMessages = {
  eyebrow: string;
  title: string;
  lead: string;
  availableLanguages: string;
  backAccount: string;
  changeLanguage: string;
};

export const capabilityLanguageBoundaryLocaleRegistry = {
  pl: {
    eyebrow: "DOSTĘPNOŚĆ JĘZYKOWA",
    title: "Ta funkcja nie została jeszcze sprawdzona w wybranym przez Ciebie języku.",
    lead: "AzylGo nie przełączy języka bez informacji. Dostępne języki tej funkcji są wymienione poniżej.",
    availableLanguages: "Dostępne języki",
    backAccount: "Wróć do konta",
    changeLanguage: "Zmień język",
  },
  en: {
    eyebrow: "LANGUAGE AVAILABILITY",
    title: "This feature has not yet been verified in your selected language.",
    lead: "AzylGo will not switch languages without telling you. The languages available for this feature are listed below.",
    availableLanguages: "Available languages",
    backAccount: "Back to account",
    changeLanguage: "Change language",
  },
  uk: {
    eyebrow: "ДОСТУПНІСТЬ МОВ",
    title: "Цю функцію ще не перевірено вибраною вами мовою.",
    lead: "AzylGo не перемикатиме мову без попередження. Доступні для цієї функції мови наведено нижче.",
    availableLanguages: "Доступні мови",
    backAccount: "Повернутися до облікового запису",
    changeLanguage: "Змінити мову",
  },
  ru: {
    eyebrow: "ДОСТУПНОСТЬ ЯЗЫКОВ",
    title: "Эта функция ещё не проверена на выбранном вами языке.",
    lead: "AzylGo не переключит язык без предупреждения. Доступные для этой функции языки перечислены ниже.",
    availableLanguages: "Доступные языки",
    backAccount: "Вернуться к аккаунту",
    changeLanguage: "Изменить язык",
  },
  be: {
    eyebrow: "МОЎНАЯ ДАСТУПНАСЦЬ",
    title: "Гэтая функцыя яшчэ не праверана на выбранай вамі мове.",
    lead: "AzylGo не пераключыць мову без папярэджання. Даступныя для гэтай функцыі мовы пералічаны ніжэй.",
    availableLanguages: "Даступныя мовы",
    backAccount: "Вярнуцца да акаўнта",
    changeLanguage: "Змяніць мову",
  },
  fr: {
    eyebrow: "DISPONIBILITÉ LINGUISTIQUE",
    title: "Cette fonctionnalité n’a pas encore été vérifiée dans la langue que vous avez choisie.",
    lead: "AzylGo ne changera pas de langue sans vous prévenir. Les langues disponibles pour cette fonctionnalité sont indiquées ci-dessous.",
    availableLanguages: "Langues disponibles",
    backAccount: "Retour au compte",
    changeLanguage: "Changer de langue",
  },
  ar: {
    eyebrow: "توفر اللغة",
    title: "لم يتم التحقق من هذه الميزة بعد بلغتك المختارة.",
    lead: "لن يغيّر AzylGo اللغة من دون إخبارك. اللغات المتاحة لهذه الميزة مذكورة أدناه.",
    availableLanguages: "اللغات المتاحة",
    backAccount: "العودة إلى الحساب",
    changeLanguage: "تغيير اللغة",
  },
  "fa-AF": {
    eyebrow: "دسترسی زبانی",
    title: "این قابلیت هنوز به زبان انتخابی شما بررسی نشده است.",
    lead: "AzylGo زبان را بدون آگاهی شما تغییر نمی‌دهد. زبان‌های موجود برای این قابلیت در پایین فهرست شده‌اند.",
    availableLanguages: "زبان‌های موجود",
    backAccount: "بازگشت به حساب",
    changeLanguage: "تغییر زبان",
  },
  "fa-IR": {
    eyebrow: "دسترسی زبانی",
    title: "این قابلیت هنوز به زبان انتخابی شما بررسی و تأیید نشده است.",
    lead: "AzylGo زبان را بدون اطلاع شما تغییر نمی‌دهد. زبان‌های در دسترس برای این قابلیت در ادامه فهرست شده‌اند.",
    availableLanguages: "زبان‌های در دسترس",
    backAccount: "بازگشت به حساب",
    changeLanguage: "تغییر زبان",
  },
  ps: {
    eyebrow: "د ژبې شتون",
    title: "دا ځانګړنه لا تر اوسه ستاسو په ټاکلې ژبه نه ده کتل شوې.",
    lead: "AzylGo به ستاسو له خبرولو پرته ژبه نه بدلوي. د دې ځانګړنې شته ژبې لاندې لیکل شوې دي.",
    availableLanguages: "شته ژبې",
    backAccount: "حساب ته ستنېدل",
    changeLanguage: "ژبه بدلول",
  },
  ur: {
    eyebrow: "زبان کی دستیابی",
    title: "اس فیچر کی ابھی آپ کی منتخب زبان میں جانچ نہیں ہوئی۔",
    lead: "AzylGo آپ کو بتائے بغیر زبان تبدیل نہیں کرے گا۔ اس فیچر کے لیے دستیاب زبانیں نیچے درج ہیں۔",
    availableLanguages: "دستیاب زبانیں",
    backAccount: "اکاؤنٹ پر واپس",
    changeLanguage: "زبان تبدیل کریں",
  },
  so: {
    eyebrow: "HELITAANKA LUQADDA",
    title: "Shaqadan weli laguma hubin luqadda aad dooratay.",
    lead: "AzylGo luqadda si qarsoodi ah kuuguma beddeli doono. Luqadaha ay shaqadani ku diyaarsan tahay ayaa hoos ku qoran.",
    availableLanguages: "Luqadaha la heli karo",
    backAccount: "Ku noqo akoonka",
    changeLanguage: "Beddel luqadda",
  },
  am: {
    eyebrow: "የቋንቋ ተደራሽነት",
    title: "ይህ ባህሪ በመረጡት ቋንቋ ገና አልተረጋገጠም።",
    lead: "AzylGo ሳያሳውቅዎ ቋንቋ አይቀይርም። ለዚህ ባህሪ የሚገኙት ቋንቋዎች ከታች ተዘርዝረዋል።",
    availableLanguages: "የሚገኙ ቋንቋዎች",
    backAccount: "ወደ መለያ ተመለስ",
    changeLanguage: "ቋንቋ ይቀይሩ",
  },
} as const satisfies Record<AzylGoLocale, CapabilityLanguageBoundaryMessages>;

export function capabilityLanguageBoundaryMessages(
  locale: AzylGoLocale,
): CapabilityLanguageBoundaryMessages {
  return messagesWithEnglishFallback(capabilityLanguageBoundaryLocaleRegistry, locale);
}
