import {
  AZYLGO_FALLBACK_LOCALE,
  resolveAzylGoLocale,
  type AzylGoLocale,
} from "../../lib/azylgo-locale";

export const NOTIFICATION_TEMPLATE_KEYS = [
  "case_update",
  "action_required",
  "export_ready",
  "security_notice",
] as const;

export type NotificationTemplateKey = (typeof NOTIFICATION_TEMPLATE_KEYS)[number];
export type NotificationEmailMessage = Readonly<{ subject: string; text: string }>;
export type NotificationEmailCatalog = Readonly<
  Record<NotificationTemplateKey, NotificationEmailMessage>
>;

export function isNotificationTemplateKey(value: unknown): value is NotificationTemplateKey {
  return typeof value === "string"
    && (NOTIFICATION_TEMPLATE_KEYS as readonly string[]).includes(value);
}

export const NOTIFICATION_EMAIL_UNTRANSLATED_ENGLISH_WHITELIST = [] as const;

export const notificationEmailCatalogRegistry = {
  pl: {
    case_update: {
      subject: "Aktualizacja w AzylGo",
      text: "W bezpiecznym koncie AzylGo jest dostępna aktualizacja.",
    },
    action_required: {
      subject: "Wymagane działanie w AzylGo",
      text: "Zaloguj się bezpośrednio do AzylGo, aby sprawdzić wymagane działanie.",
    },
    export_ready: {
      subject: "Eksport AzylGo jest gotowy",
      text: "Eksport jest dostępny po zalogowaniu się bezpośrednio do AzylGo.",
    },
    security_notice: {
      subject: "Powiadomienie bezpieczeństwa AzylGo",
      text: "Zaloguj się bezpośrednio do AzylGo, aby sprawdzić powiadomienie bezpieczeństwa.",
    },
  },
  en: {
    case_update: {
      subject: "AzylGo update",
      text: "An update is available in your secure AzylGo account.",
    },
    action_required: {
      subject: "Action required in AzylGo",
      text: "Sign in directly to AzylGo to review the required action.",
    },
    export_ready: {
      subject: "Your AzylGo export is ready",
      text: "Your export is available after signing in directly to AzylGo.",
    },
    security_notice: {
      subject: "AzylGo security notice",
      text: "Sign in directly to AzylGo to review the security notice.",
    },
  },
  uk: {
    case_update: {
      subject: "Оновлення в AzylGo",
      text: "У вашому захищеному обліковому записі AzylGo доступне оновлення.",
    },
    action_required: {
      subject: "Потрібна дія в AzylGo",
      text: "Увійдіть безпосередньо до AzylGo, щоб переглянути потрібну дію.",
    },
    export_ready: {
      subject: "Ваш експорт AzylGo готовий",
      text: "Експорт буде доступний після безпосереднього входу до AzylGo.",
    },
    security_notice: {
      subject: "Сповіщення безпеки AzylGo",
      text: "Увійдіть безпосередньо до AzylGo, щоб переглянути сповіщення безпеки.",
    },
  },
  ru: {
    case_update: {
      subject: "Обновление в AzylGo",
      text: "В вашей защищённой учётной записи AzylGo доступно обновление.",
    },
    action_required: {
      subject: "Требуется действие в AzylGo",
      text: "Войдите непосредственно в AzylGo, чтобы проверить требуемое действие.",
    },
    export_ready: {
      subject: "Ваш экспорт AzylGo готов",
      text: "Экспорт доступен после непосредственного входа в AzylGo.",
    },
    security_notice: {
      subject: "Уведомление безопасности AzylGo",
      text: "Войдите непосредственно в AzylGo, чтобы проверить уведомление безопасности.",
    },
  },
  be: {
    case_update: {
      subject: "Абнаўленне ў AzylGo",
      text: "У вашым абароненым уліковым запісе AzylGo даступна абнаўленне.",
    },
    action_required: {
      subject: "Патрабуецца дзеянне ў AzylGo",
      text: "Увайдзіце непасрэдна ў AzylGo, каб праверыць патрэбнае дзеянне.",
    },
    export_ready: {
      subject: "Ваш экспарт AzylGo гатовы",
      text: "Экспарт даступны пасля непасрэднага ўваходу ў AzylGo.",
    },
    security_notice: {
      subject: "Апавяшчэнне бяспекі AzylGo",
      text: "Увайдзіце непасрэдна ў AzylGo, каб праверыць апавяшчэнне бяспекі.",
    },
  },
  fr: {
    case_update: {
      subject: "Mise à jour dans AzylGo",
      text: "Une mise à jour est disponible dans votre compte AzylGo sécurisé.",
    },
    action_required: {
      subject: "Action requise dans AzylGo",
      text: "Connectez-vous directement à AzylGo pour consulter l’action requise.",
    },
    export_ready: {
      subject: "Votre export AzylGo est prêt",
      text: "Votre export est disponible après une connexion directe à AzylGo.",
    },
    security_notice: {
      subject: "Avis de sécurité AzylGo",
      text: "Connectez-vous directement à AzylGo pour consulter l’avis de sécurité.",
    },
  },
  ar: {
    case_update: {
      subject: "تحديث في AzylGo",
      text: "يتوفر تحديث في حسابك الآمن على AzylGo.",
    },
    action_required: {
      subject: "إجراء مطلوب في AzylGo",
      text: "سجّل الدخول مباشرةً إلى AzylGo لمراجعة الإجراء المطلوب.",
    },
    export_ready: {
      subject: "ملف التصدير من AzylGo جاهز",
      text: "يتوفر ملف التصدير بعد تسجيل الدخول مباشرةً إلى AzylGo.",
    },
    security_notice: {
      subject: "إشعار أمني من AzylGo",
      text: "سجّل الدخول مباشرةً إلى AzylGo لمراجعة الإشعار الأمني.",
    },
  },
  "fa-AF": {
    case_update: {
      subject: "به‌روزرسانی در AzylGo",
      text: "یک به‌روزرسانی در حساب امن AzylGo شما موجود است.",
    },
    action_required: {
      subject: "اقدام لازم در AzylGo",
      text: "برای بررسی اقدام لازم، مستقیماً به AzylGo وارد شوید.",
    },
    export_ready: {
      subject: "فایل برون‌برد AzylGo شما آماده است",
      text: "فایل برون‌برد پس از ورود مستقیم به AzylGo در دسترس است.",
    },
    security_notice: {
      subject: "اطلاعیهٔ امنیتی AzylGo",
      text: "برای بررسی اطلاعیهٔ امنیتی، مستقیماً به AzylGo وارد شوید.",
    },
  },
  "fa-IR": {
    case_update: {
      subject: "به‌روزرسانی در AzylGo",
      text: "یک به‌روزرسانی در حساب امن AzylGo شما در دسترس است.",
    },
    action_required: {
      subject: "اقدام لازم در AzylGo",
      text: "برای بررسی اقدام لازم، مستقیماً وارد AzylGo شوید.",
    },
    export_ready: {
      subject: "خروجی AzylGo شما آماده است",
      text: "خروجی پس از ورود مستقیم به AzylGo در دسترس است.",
    },
    security_notice: {
      subject: "اعلان امنیتی AzylGo",
      text: "برای بررسی اعلان امنیتی، مستقیماً وارد AzylGo شوید.",
    },
  },
  ps: {
    case_update: {
      subject: "په AzylGo کې تازه معلومات",
      text: "ستاسو په خوندي AzylGo حساب کې تازه معلومات شته.",
    },
    action_required: {
      subject: "په AzylGo کې اقدام ته اړتیا ده",
      text: "د اړین اقدام د کتلو لپاره په مستقیم ډول AzylGo ته ننوځئ.",
    },
    export_ready: {
      subject: "ستاسو د AzylGo صادر شوی فایل چمتو دی",
      text: "صادر شوی فایل AzylGo ته له مستقیم ننوتلو وروسته ترلاسه کېدای شي.",
    },
    security_notice: {
      subject: "د AzylGo امنیتي خبرتیا",
      text: "د امنیتي خبرتیا د کتلو لپاره په مستقیم ډول AzylGo ته ننوځئ.",
    },
  },
  ur: {
    case_update: {
      subject: "AzylGo میں تازہ معلومات",
      text: "آپ کے محفوظ AzylGo اکاؤنٹ میں تازہ معلومات دستیاب ہیں۔",
    },
    action_required: {
      subject: "AzylGo میں کارروائی درکار ہے",
      text: "درکار کارروائی دیکھنے کے لیے براہِ راست AzylGo میں سائن اِن کریں۔",
    },
    export_ready: {
      subject: "آپ کی AzylGo برآمد تیار ہے",
      text: "برآمد براہِ راست AzylGo میں سائن اِن کرنے کے بعد دستیاب ہے۔",
    },
    security_notice: {
      subject: "AzylGo سیکیورٹی اطلاع",
      text: "سیکیورٹی اطلاع دیکھنے کے لیے براہِ راست AzylGo میں سائن اِن کریں۔",
    },
  },
  so: {
    case_update: {
      subject: "Cusboonaysiin ka jira AzylGo",
      text: "Cusboonaysiin ayaa ku jira koontadaada AzylGo ee ammaan ah.",
    },
    action_required: {
      subject: "Tallaabo ayaa looga baahan yahay AzylGo",
      text: "Si toos ah u gal AzylGo si aad u eegto tallaabada loo baahan yahay.",
    },
    export_ready: {
      subject: "Dhoofintaada AzylGo waa diyaar",
      text: "Dhoofintu waxay diyaar tahay markaad si toos ah u gasho AzylGo.",
    },
    security_notice: {
      subject: "Ogeysiis amni oo AzylGo ah",
      text: "Si toos ah u gal AzylGo si aad u eegto ogeysiiska amniga.",
    },
  },
  am: {
    case_update: {
      subject: "በAzylGo ላይ ዝማኔ",
      text: "በደህንነቱ በተጠበቀው የAzylGo መለያዎ ውስጥ ዝማኔ አለ።",
    },
    action_required: {
      subject: "በAzylGo ላይ እርምጃ ያስፈልጋል",
      text: "የሚያስፈልገውን እርምጃ ለማየት በቀጥታ ወደ AzylGo ይግቡ።",
    },
    export_ready: {
      subject: "የAzylGo ወጪ ፋይልዎ ዝግጁ ነው",
      text: "ወደ AzylGo በቀጥታ ከገቡ በኋላ የወጪ ፋይሉ ይገኛል።",
    },
    security_notice: {
      subject: "የAzylGo ደህንነት ማሳወቂያ",
      text: "የደህንነት ማሳወቂያውን ለማየት በቀጥታ ወደ AzylGo ይግቡ።",
    },
  },
} as const satisfies Record<AzylGoLocale, NotificationEmailCatalog>;

export function notificationEmailMessages(locale: unknown): NotificationEmailCatalog {
  return notificationEmailCatalogRegistry[resolveAzylGoLocale(locale)];
}

export function notificationEmailFallback(): NotificationEmailCatalog {
  return notificationEmailCatalogRegistry[AZYLGO_FALLBACK_LOCALE];
}
