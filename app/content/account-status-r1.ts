import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { messagesWithEnglishFallback } from "../../lib/i18n";

export type AccountStatusR1Messages = {
  unavailableEyebrow: string;
  unavailableTitle: string;
  unavailableLead: string;
  retry: string;
  backHome: string;
  closedEyebrow: string;
  closedTitle: string;
  closedLead: string;
  signIn: string;
  register: string;
};

export const accountStatusR1LocaleRegistry = {
  pl: {
    unavailableEyebrow: "KONTO CHWILOWO NIEDOSTĘPNE",
    unavailableTitle: "Nie udało się otworzyć bezpiecznego konta.",
    unavailableLead: "Twoje dane nie zostały wyświetlone ani zmienione. Spróbuj ponownie.",
    retry: "Spróbuj ponownie",
    backHome: "Wróć na stronę główną",
    closedEyebrow: "KONTO AZYLGO",
    closedTitle: "Zaloguj się, aby otworzyć swoje konto.",
    closedLead: "Konto chroni informacje o Twojej sprawie, dokumenty, terminy i dostępy. Publiczne informacje pozostają dostępne bez logowania.",
    signIn: "Zaloguj się",
    register: "Utwórz konto",
  },
  en: {
    unavailableEyebrow: "ACCOUNT TEMPORARILY UNAVAILABLE",
    unavailableTitle: "We could not open your secure account.",
    unavailableLead: "Your data was not displayed or changed. Please try again.",
    retry: "Try again",
    backHome: "Back to home",
    closedEyebrow: "AZYLGO ACCOUNT",
    closedTitle: "Sign in to open your account.",
    closedLead: "Your account keeps your case information, documents, deadlines, and access protected. Public information remains available without signing in.",
    signIn: "Sign in",
    register: "Create account",
  },
  uk: {
    unavailableEyebrow: "ОБЛІКОВИЙ ЗАПИС ТИМЧАСОВО НЕДОСТУПНИЙ",
    unavailableTitle: "Не вдалося відкрити ваш безпечний обліковий запис.",
    unavailableLead: "Ваші дані не було показано або змінено. Спробуйте ще раз.",
    retry: "Спробувати ще раз",
    backHome: "На головну",
    closedEyebrow: "ОБЛІКОВИЙ ЗАПИС AZYLGO",
    closedTitle: "Увійдіть, щоб відкрити свій обліковий запис.",
    closedLead: "Обліковий запис захищає інформацію про вашу справу, документи, строки та доступ. Публічна інформація залишається доступною без входу.",
    signIn: "Увійти",
    register: "Створити обліковий запис",
  },
  ru: {
    unavailableEyebrow: "АККАУНТ ВРЕМЕННО НЕДОСТУПЕН",
    unavailableTitle: "Не удалось открыть ваш безопасный аккаунт.",
    unavailableLead: "Ваши данные не были показаны или изменены. Попробуйте снова.",
    retry: "Попробовать снова",
    backHome: "На главную",
    closedEyebrow: "АККАУНТ AZYLGO",
    closedTitle: "Войдите, чтобы открыть свой аккаунт.",
    closedLead: "Аккаунт защищает информацию о вашем деле, документы, сроки и доступ. Публичная информация остаётся доступной без входа.",
    signIn: "Войти",
    register: "Создать аккаунт",
  },
  be: {
    unavailableEyebrow: "АКАЎНТ ЧАСОВА НЕДАСТУПНЫ",
    unavailableTitle: "Не ўдалося адкрыць ваш бяспечны акаўнт.",
    unavailableLead: "Вашы даныя не былі паказаны або зменены. Паспрабуйце зноў.",
    retry: "Паспрабаваць зноў",
    backHome: "На галоўную",
    closedEyebrow: "АКАЎНТ AZYLGO",
    closedTitle: "Увайдзіце, каб адкрыць свой акаўнт.",
    closedLead: "Акаўнт абараняе інфармацыю пра вашу справу, дакументы, тэрміны і доступ. Публічная інфармацыя застаецца даступнай без уваходу.",
    signIn: "Увайсці",
    register: "Стварыць акаўнт",
  },
  fr: {
    unavailableEyebrow: "COMPTE TEMPORAIREMENT INDISPONIBLE",
    unavailableTitle: "Impossible d’ouvrir votre compte sécurisé.",
    unavailableLead: "Vos données n’ont été ni affichées ni modifiées. Veuillez réessayer.",
    retry: "Réessayer",
    backHome: "Retour à l’accueil",
    closedEyebrow: "COMPTE AZYLGO",
    closedTitle: "Connectez-vous pour ouvrir votre compte.",
    closedLead: "Votre compte protège les informations de votre dossier, vos documents, vos échéances et vos accès. Les informations publiques restent accessibles sans connexion.",
    signIn: "Se connecter",
    register: "Créer un compte",
  },
  ar: {
    unavailableEyebrow: "الحساب غير متاح مؤقتًا",
    unavailableTitle: "تعذر فتح حسابك الآمن.",
    unavailableLead: "لم تُعرض بياناتك ولم تتغير. حاول مرة أخرى.",
    retry: "المحاولة مرة أخرى",
    backHome: "العودة إلى الصفحة الرئيسية",
    closedEyebrow: "حساب AZYLGO",
    closedTitle: "سجّل الدخول لفتح حسابك.",
    closedLead: "يحمي حسابك معلومات قضيتك ووثائقك ومواعيدك وصلاحيات الوصول. تبقى المعلومات العامة متاحة من دون تسجيل الدخول.",
    signIn: "تسجيل الدخول",
    register: "إنشاء حساب",
  },
  "fa-AF": {
    unavailableEyebrow: "حساب موقتاً در دسترس نیست",
    unavailableTitle: "حساب مصون شما باز نشد.",
    unavailableLead: "اطلاعات شما نمایش داده نشد و تغییر نکرد. دوباره کوشش کنید.",
    retry: "دوباره کوشش کنید",
    backHome: "بازگشت به صفحهٔ اصلی",
    closedEyebrow: "حساب AZYLGO",
    closedTitle: "برای باز کردن حساب خود وارد شوید.",
    closedLead: "حساب شما اطلاعات پرونده، اسناد، مهلت‌ها و دسترسی‌ها را مصون نگه می‌دارد. اطلاعات عمومی بدون ورود نیز در دسترس است.",
    signIn: "ورود",
    register: "ساخت حساب",
  },
  "fa-IR": {
    unavailableEyebrow: "حساب موقتاً در دسترس نیست",
    unavailableTitle: "حساب امن شما باز نشد.",
    unavailableLead: "اطلاعات شما نمایش داده نشد و تغییری نکرد. دوباره تلاش کنید.",
    retry: "دوباره تلاش کنید",
    backHome: "بازگشت به صفحهٔ اصلی",
    closedEyebrow: "حساب AZYLGO",
    closedTitle: "برای باز کردن حساب خود وارد شوید.",
    closedLead: "حساب شما اطلاعات پرونده، مدارک، مهلت‌ها و دسترسی‌ها را امن نگه می‌دارد. اطلاعات عمومی بدون ورود نیز در دسترس است.",
    signIn: "ورود",
    register: "ساخت حساب",
  },
  ps: {
    unavailableEyebrow: "حساب لنډمهاله نه شته",
    unavailableTitle: "ستاسو خوندي حساب پرانیستل نه شو.",
    unavailableLead: "ستاسو معلومات نه دي ښودل شوي او نه دي بدل شوي. بیا هڅه وکړئ.",
    retry: "بیا هڅه وکړئ",
    backHome: "کورپاڼې ته ستنېدل",
    closedEyebrow: "د AZYLGO حساب",
    closedTitle: "د خپل حساب د پرانیستلو لپاره ننوزئ.",
    closedLead: "ستاسو حساب د قضیې معلومات، اسناد، نېټې او لاسرسي خوندي ساتي. عامه معلومات له ننوتلو پرته هم شته.",
    signIn: "ننوتل",
    register: "حساب جوړ کړئ",
  },
  ur: {
    unavailableEyebrow: "اکاؤنٹ عارضی طور پر دستیاب نہیں",
    unavailableTitle: "آپ کا محفوظ اکاؤنٹ نہیں کھل سکا۔",
    unavailableLead: "آپ کا ڈیٹا نہ دکھایا گیا ہے اور نہ تبدیل ہوا ہے۔ دوبارہ کوشش کریں۔",
    retry: "دوبارہ کوشش کریں",
    backHome: "ہوم پر واپس",
    closedEyebrow: "AZYLGO اکاؤنٹ",
    closedTitle: "اپنا اکاؤنٹ کھولنے کے لیے لاگ اِن کریں۔",
    closedLead: "آپ کا اکاؤنٹ کیس کی معلومات، دستاویزات، آخری تاریخیں اور رسائی محفوظ رکھتا ہے۔ عوامی معلومات لاگ اِن کے بغیر بھی دستیاب رہتی ہیں۔",
    signIn: "لاگ اِن",
    register: "اکاؤنٹ بنائیں",
  },
  so: {
    unavailableEyebrow: "AKOONKA SI KU-MEEL-GAAR AH LAMA HELI KARO",
    unavailableTitle: "Akoonkaaga ammaanka ah lama furi karin.",
    unavailableLead: "Xogtaada lama soo bandhigin lamana beddelin. Mar kale isku day.",
    retry: "Mar kale isku day",
    backHome: "Ku noqo bogga hore",
    closedEyebrow: "AKOONKA AZYLGO",
    closedTitle: "Gal si aad u furto akoonkaaga.",
    closedLead: "Akoonkaagu wuxuu ilaaliyaa xogta kiiskaaga, dukumentiyada, waqtiyada kama dambaysta ah iyo gelitaanka. Macluumaadka guud weli waa la heli karaa adigoon gelin.",
    signIn: "Gal",
    register: "Samee akoon",
  },
  am: {
    unavailableEyebrow: "መለያው ለጊዜው አይገኝም",
    unavailableTitle: "ደህንነቱ የተጠበቀ መለያዎን መክፈት አልተቻለም።",
    unavailableLead: "ውሂብዎ አልታየም ወይም አልተቀየረም። እንደገና ይሞክሩ።",
    retry: "እንደገና ይሞክሩ",
    backHome: "ወደ መነሻ ተመለስ",
    closedEyebrow: "የAZYLGO መለያ",
    closedTitle: "መለያዎን ለመክፈት ይግቡ።",
    closedLead: "መለያዎ የጉዳይዎን መረጃ፣ ሰነዶች፣ ቀነ-ገደቦች እና መዳረሻ ይጠብቃል። የሕዝብ መረጃ ሳይገቡም ይገኛል።",
    signIn: "ይግቡ",
    register: "መለያ ይፍጠሩ",
  },
} as const satisfies Record<AzylGoLocale, AccountStatusR1Messages>;

export function accountStatusR1Messages(locale: AzylGoLocale): AccountStatusR1Messages {
  return messagesWithEnglishFallback(accountStatusR1LocaleRegistry, locale);
}
