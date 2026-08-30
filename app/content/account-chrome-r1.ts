import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { messagesWithEnglishFallback } from "../../lib/i18n";

export type AccountChromeR1Messages = {
  skipLink: string;
  languageLabel: string;
  languageSaving: string;
  languageSaveFailed: string;
  deletionPendingTitle: string;
  deletionPendingLead: string;
};

export const accountChromeR1Messages = {
  en: {
    skipLink: "Skip to main content",
    languageLabel: "Interface language",
    languageSaving: "Saving language",
    languageSaveFailed: "We could not save the language. Try again.",
    deletionPendingTitle: "Account access has ended",
    deletionPendingLead: "Safe deletion of the account data is being completed. This may take some time.",
  },
  pl: {
    skipLink: "Przejdź do głównej treści",
    languageLabel: "Język interfejsu",
    languageSaving: "Zapisywanie języka",
    languageSaveFailed: "Nie udało się zapisać języka. Spróbuj ponownie.",
    deletionPendingTitle: "Dostęp do konta został zakończony",
    deletionPendingLead: "Trwa bezpieczne usuwanie danych konta. Może to zająć trochę czasu.",
  },
  uk: {
    skipLink: "Перейти до основного вмісту",
    languageLabel: "Мова інтерфейсу",
    languageSaving: "Збереження мови",
    languageSaveFailed: "Не вдалося зберегти мову. Спробуйте ще раз.",
    deletionPendingTitle: "Доступ до облікового запису завершено",
    deletionPendingLead: "Завершується безпечне видалення даних облікового запису. Це може зайняти деякий час.",
  },
  ru: {
    skipLink: "Перейти к основному содержанию",
    languageLabel: "Язык интерфейса",
    languageSaving: "Сохранение языка",
    languageSaveFailed: "Не удалось сохранить язык. Попробуйте ещё раз.",
    deletionPendingTitle: "Доступ к аккаунту прекращён",
    deletionPendingLead: "Завершается безопасное удаление данных аккаунта. Это может занять некоторое время.",
  },
  be: {
    skipLink: "Перайсці да асноўнага змесціва",
    languageLabel: "Мова інтэрфейсу",
    languageSaving: "Захаванне мовы",
    languageSaveFailed: "Не ўдалося захаваць мову. Паспрабуйце яшчэ раз.",
    deletionPendingTitle: "Доступ да ўліковага запісу спынены",
    deletionPendingLead: "Завяршаецца бяспечнае выдаленне даных уліковага запісу. Гэта можа заняць некаторы час.",
  },
  fr: {
    skipLink: "Aller au contenu principal",
    languageLabel: "Langue de l’interface",
    languageSaving: "Enregistrement de la langue",
    languageSaveFailed: "Impossible d’enregistrer la langue. Réessayez.",
    deletionPendingTitle: "L’accès au compte est terminé",
    deletionPendingLead: "La suppression sécurisée des données du compte est en cours de finalisation. Cela peut prendre un certain temps.",
  },
  ar: {
    skipLink: "الانتقال إلى المحتوى الرئيسي",
    languageLabel: "لغة الواجهة",
    languageSaving: "جارٍ حفظ اللغة",
    languageSaveFailed: "تعذّر حفظ اللغة. حاول مرة أخرى.",
    deletionPendingTitle: "انتهى الوصول إلى الحساب",
    deletionPendingLead: "جارٍ إكمال الحذف الآمن لبيانات الحساب. قد يستغرق ذلك بعض الوقت.",
  },
  "fa-AF": {
    skipLink: "رفتن به محتوای اصلی",
    languageLabel: "زبان رابط کاربری",
    languageSaving: "در حال ذخیره زبان",
    languageSaveFailed: "زبان ذخیره نشد. دوباره کوشش کنید.",
    deletionPendingTitle: "دسترسی به حساب پایان یافته است",
    deletionPendingLead: "حذف مصون معلومات حساب در حال تکمیل است. این کار ممکن است کمی وقت بگیرد.",
  },
  "fa-IR": {
    skipLink: "رفتن به محتوای اصلی",
    languageLabel: "زبان رابط کاربری",
    languageSaving: "در حال ذخیره زبان",
    languageSaveFailed: "زبان ذخیره نشد. دوباره تلاش کنید.",
    deletionPendingTitle: "دسترسی به حساب پایان یافته است",
    deletionPendingLead: "حذف امن داده‌های حساب در حال تکمیل است. ممکن است کمی زمان ببرد.",
  },
  ps: {
    skipLink: "اصلي منځپانګې ته لاړ شئ",
    languageLabel: "د کارن‌مخ ژبه",
    languageSaving: "ژبه خوندي کېږي",
    languageSaveFailed: "ژبه خوندي نه شوه. بیا هڅه وکړئ.",
    deletionPendingTitle: "حساب ته لاسرسی پای ته رسېدلی",
    deletionPendingLead: "د حساب د معلوماتو خوندي ړنګول بشپړېږي. دا ښايي لږ وخت ونیسي.",
  },
  ur: {
    skipLink: "مرکزی مواد پر جائیں",
    languageLabel: "انٹرفیس کی زبان",
    languageSaving: "زبان محفوظ کی جا رہی ہے",
    languageSaveFailed: "زبان محفوظ نہیں ہو سکی۔ دوبارہ کوشش کریں۔",
    deletionPendingTitle: "اکاؤنٹ تک رسائی ختم ہو گئی ہے",
    deletionPendingLead: "اکاؤنٹ کے ڈیٹا کو محفوظ طریقے سے حذف کرنے کا عمل مکمل کیا جا رہا ہے۔ اس میں کچھ وقت لگ سکتا ہے۔",
  },
  so: {
    skipLink: "U gudub nuxurka ugu muhiimsan",
    languageLabel: "Luqadda adeegga",
    languageSaving: "Kaydinta luqadda",
    languageSaveFailed: "Luqadda lama kaydin karin. Mar kale isku day.",
    deletionPendingTitle: "Gelitaanka akoonka waa dhammaaday",
    deletionPendingLead: "Tirtiridda ammaan ah ee xogta akoonka ayaa la dhammaystirayaa. Waxay qaadan kartaa waqti.",
  },
  am: {
    skipLink: "ወደ ዋናው ይዘት ይሂዱ",
    languageLabel: "የበይነገጽ ቋንቋ",
    languageSaving: "ቋንቋውን በማስቀመጥ ላይ",
    languageSaveFailed: "ቋንቋውን ማስቀመጥ አልተቻለም። እንደገና ይሞክሩ።",
    deletionPendingTitle: "የመለያው መዳረሻ ተቋርጧል",
    deletionPendingLead: "የመለያው ውሂብ በደህና የመሰረዝ ሂደት እየተጠናቀቀ ነው። ይህ የተወሰነ ጊዜ ሊወስድ ይችላል።",
  },
} satisfies Record<AzylGoLocale, AccountChromeR1Messages>;

export function accountChromeMessages(locale: AzylGoLocale) {
  return messagesWithEnglishFallback(accountChromeR1Messages, locale);
}
