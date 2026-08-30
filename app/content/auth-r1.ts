import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { messagesWithEnglishFallback } from "../../lib/i18n";

export type AuthR1Mode = "sign-in" | "sign-up" | "forgot-password" | "reset-password" | "verify-email";
type Intro = { eyebrow: string; title: string; lead: string };
export type AuthR1Messages = {
  language: { label: string; title: string; lead: string; choose: string; continue: string };
  intro: Record<AuthR1Mode, Intro>;
  form: {
    email: string; emailHint: string; password: string; passwordHint: string; repeatPassword: string;
    wait: string; create: string; signIn: string; forgotPassword: string; already: string; newAccount: string; register: string;
    storageNotice: string; sendReset: string; backToSignIn: string; resetAction: string; retry: string;
    showPassword: string; hidePassword: string; continueWithGoogle: string; orUseEmail: string;
    verificationSentTitle: string; verificationSentLead: string; verificationInboxTip: string; resendVerification: string; resending: string; resent: string; changeEmail: string;
    resetSentTitle: string; resetSentLead: string; resetDoneTitle: string; resetDoneLead: string;
    verifiedTitle: string; verifiedLead: string; invalidLinkTitle: string; invalidLinkLead: string;
    errors: {
      tooMany: string; credentials: string; registration: string; signInUnavailable: string; signUpUnavailable: string;
      emailRequired: string; emailInvalid: string; passwordRequired: string; mismatch: string; shortPassword: string; longPassword: string;
      emailUnverified: string; verificationUnavailable: string; resetUnavailable: string; invalidReset: string; accountConfigure: string; socialUnavailable: string; generic: string;
    };
  };
  email: {
    verificationSubject: string; verificationIntro: string; verificationAction: string; verificationExpiry: string;
    resetSubject: string; resetIntro: string; resetAction: string; resetExpiry: string; ignore: string;
  };
};

const en: AuthR1Messages = {
  language: { label: "Language", title: "Choose your language", lead: "AzylGo will use this language from registration onward.", choose: "Choose a language", continue: "Continue" },
  intro: {
    "sign-in": { eyebrow: "SECURE ACCOUNT", title: "Sign in to AzylGo", lead: "Continue your private case work." },
    "sign-up": { eyebrow: "CREATE A SECURE ACCOUNT", title: "Create your AzylGo account", lead: "We only need your e-mail and a password now." },
    "forgot-password": { eyebrow: "ACCOUNT ACCESS", title: "Reset your password", lead: "Enter your e-mail. We will send a secure reset link." },
    "reset-password": { eyebrow: "ACCOUNT ACCESS", title: "Choose a new password", lead: "Use at least 12 characters. A passphrase is welcome." },
    "verify-email": { eyebrow: "E-MAIL VERIFICATION", title: "Confirm your e-mail", lead: "The account opens only after the e-mail address is verified." },
  },
  form: {
    email: "E-mail", emailHint: "Use the address connected to your account.", password: "Password", passwordHint: "12–128 characters; Unicode and passphrases are allowed.", repeatPassword: "Repeat password",
    wait: "Please wait…", create: "Create account", signIn: "Sign in", forgotPassword: "Forgot your password?", already: "Already have an account?", newAccount: "No account yet?", register: "Create one",
    storageNotice: "Your account is needed to store your case information securely.", sendReset: "Send reset link", backToSignIn: "Back to sign in", resetAction: "Set new password", retry: "Try again",
    showPassword: "Show password", hidePassword: "Hide password", continueWithGoogle: "Continue with Google", orUseEmail: "or use e-mail",
    verificationSentTitle: "Check your e-mail", verificationSentLead: "Open the verification link in the message. It is valid for 24 hours.", verificationInboxTip: "If you cannot see the message, check Spam or Junk. Delivery can take a few minutes.", resendVerification: "Send the link again", resending: "Sending…", resent: "A new link was requested.", changeEmail: "Use another e-mail",
    resetSentTitle: "Check your e-mail", resetSentLead: "If an account exists for this address, a reset link was sent. It is valid for 30 minutes.", resetDoneTitle: "Password changed", resetDoneLead: "All previous sessions have been signed out. You can now sign in with the new password.",
    verifiedTitle: "E-mail verified", verifiedLead: "We are preparing your secure account.", invalidLinkTitle: "This link cannot be used", invalidLinkLead: "It may be invalid, expired or already used. Request a new link.",
    errors: {
      tooMany: "Too many attempts. Try again in about {minutes} minute(s).", credentials: "We could not sign you in. Check the e-mail and password.", registration: "We could not create the account. Check the fields and try again.", signInUnavailable: "Sign-in is temporarily unavailable. Your entries remain in the form.", signUpUnavailable: "Registration is temporarily unavailable. Your entries remain in the form.",
      emailRequired: "Enter your e-mail.", emailInvalid: "Enter a valid e-mail address.", passwordRequired: "Enter your password.", mismatch: "The passwords do not match.", shortPassword: "Use at least 12 characters.", longPassword: "Use no more than 128 characters.", emailUnverified: "Verify your e-mail before signing in.", verificationUnavailable: "We could not request a verification link.", resetUnavailable: "We could not request a reset link.", invalidReset: "This reset link is invalid or expired.", accountConfigure: "Your e-mail is verified, but the account could not be prepared yet.", socialUnavailable: "This sign-in method is temporarily unavailable. Use e-mail and password or try again later.", generic: "We could not complete this action. Try again.",
    },
  },
  email: {
    verificationSubject: "Confirm your AzylGo e-mail", verificationIntro: "Confirm this e-mail address to open your AzylGo account.", verificationAction: "Open the verification link", verificationExpiry: "The link is valid for 24 hours.",
    resetSubject: "Reset your AzylGo password", resetIntro: "A password reset was requested for your AzylGo account.", resetAction: "Open the password reset link", resetExpiry: "The link is valid for 30 minutes.", ignore: "If you did not request this, ignore this message.",
  },
};

type Core = {
  language: string; choose: string; continue: string; signInTitle: string; signUpTitle: string;
  email: string; password: string; repeat: string; create: string; signIn: string; forgot: string;
  sendReset: string; resetAction: string; checkEmail: string; verified: string; invalidLink: string;
  verificationSubject: string; verificationIntro: string; resetSubject: string; resetIntro: string; ignore: string;
};

const core: Record<Exclude<AzylGoLocale, "en">, Core> = {
  pl: { language: "Język", choose: "Wybierz język", continue: "Dalej", signInTitle: "Zaloguj się do AzylGo", signUpTitle: "Utwórz konto AzylGo", email: "E-mail", password: "Hasło", repeat: "Powtórz hasło", create: "Utwórz konto", signIn: "Zaloguj się", forgot: "Nie pamiętasz hasła?", sendReset: "Wyślij link", resetAction: "Ustaw nowe hasło", checkEmail: "Sprawdź e-mail", verified: "E-mail potwierdzony", invalidLink: "Nie można użyć tego linku", verificationSubject: "Potwierdź e-mail AzylGo", verificationIntro: "Potwierdź adres, aby otworzyć konto.", resetSubject: "Zresetuj hasło AzylGo", resetIntro: "Poproszono o zmianę hasła.", ignore: "Jeśli to nie Ty, zignoruj tę wiadomość." },
  uk: { language: "Мова", choose: "Оберіть мову", continue: "Продовжити", signInTitle: "Увійти в AzylGo", signUpTitle: "Створіть акаунт AzylGo", email: "E-mail", password: "Пароль", repeat: "Повторіть пароль", create: "Створити акаунт", signIn: "Увійти", forgot: "Забули пароль?", sendReset: "Надіслати посилання", resetAction: "Установити пароль", checkEmail: "Перевірте пошту", verified: "E-mail підтверджено", invalidLink: "Посилання недійсне", verificationSubject: "Підтвердьте e-mail AzylGo", verificationIntro: "Підтвердьте адресу, щоб відкрити акаунт.", resetSubject: "Відновлення пароля AzylGo", resetIntro: "Запитано відновлення пароля.", ignore: "Якщо це були не ви, проігноруйте лист." },
  ru: { language: "Язык", choose: "Выберите язык", continue: "Продолжить", signInTitle: "Войти в AzylGo", signUpTitle: "Создайте аккаунт AzylGo", email: "E-mail", password: "Пароль", repeat: "Повторите пароль", create: "Создать аккаунт", signIn: "Войти", forgot: "Забыли пароль?", sendReset: "Отправить ссылку", resetAction: "Установить пароль", checkEmail: "Проверьте почту", verified: "E-mail подтверждён", invalidLink: "Ссылка недействительна", verificationSubject: "Подтвердите e-mail AzylGo", verificationIntro: "Подтвердите адрес, чтобы открыть аккаунт.", resetSubject: "Восстановление пароля AzylGo", resetIntro: "Запрошено восстановление пароля.", ignore: "Если это были не вы, проигнорируйте письмо." },
  be: { language: "Мова", choose: "Выберыце мову", continue: "Працягнуць", signInTitle: "Увайсці ў AzylGo", signUpTitle: "Стварыце акаўнт AzylGo", email: "E-mail", password: "Пароль", repeat: "Паўтарыце пароль", create: "Стварыць акаўнт", signIn: "Увайсці", forgot: "Забылі пароль?", sendReset: "Даслаць спасылку", resetAction: "Усталяваць пароль", checkEmail: "Праверце пошту", verified: "E-mail пацверджаны", invalidLink: "Спасылка несапраўдная", verificationSubject: "Пацвердзіце e-mail AzylGo", verificationIntro: "Пацвердзіце адрас, каб адкрыць акаўнт.", resetSubject: "Аднаўленне пароля AzylGo", resetIntro: "Запытана аднаўленне пароля.", ignore: "Калі гэта былі не вы, праігнаруйце ліст." },
  fr: { language: "Langue", choose: "Choisissez une langue", continue: "Continuer", signInTitle: "Se connecter à AzylGo", signUpTitle: "Créez votre compte AzylGo", email: "E-mail", password: "Mot de passe", repeat: "Répétez le mot de passe", create: "Créer le compte", signIn: "Se connecter", forgot: "Mot de passe oublié ?", sendReset: "Envoyer le lien", resetAction: "Définir le mot de passe", checkEmail: "Consultez votre e-mail", verified: "E-mail confirmé", invalidLink: "Lien inutilisable", verificationSubject: "Confirmez votre e-mail AzylGo", verificationIntro: "Confirmez l’adresse pour ouvrir votre compte.", resetSubject: "Réinitialisez votre mot de passe AzylGo", resetIntro: "Une réinitialisation a été demandée.", ignore: "Si vous n’êtes pas à l’origine de cette demande, ignorez ce message." },
  ar: { language: "اللغة", choose: "اختر اللغة", continue: "متابعة", signInTitle: "تسجيل الدخول إلى AzylGo", signUpTitle: "أنشئ حساب AzylGo", email: "البريد الإلكتروني", password: "كلمة المرور", repeat: "أعد كلمة المرور", create: "إنشاء الحساب", signIn: "دخول", forgot: "نسيت كلمة المرور؟", sendReset: "إرسال الرابط", resetAction: "تعيين كلمة المرور", checkEmail: "تحقق من بريدك", verified: "تم تأكيد البريد", invalidLink: "لا يمكن استخدام الرابط", verificationSubject: "أكد بريد AzylGo", verificationIntro: "أكد العنوان لفتح الحساب.", resetSubject: "إعادة تعيين كلمة مرور AzylGo", resetIntro: "طُلب تغيير كلمة المرور.", ignore: "إذا لم تطلب ذلك فتجاهل الرسالة." },
  "fa-AF": { language: "زبان", choose: "انتخاب زبان", continue: "ادامه", signInTitle: "ورود به AzylGo", signUpTitle: "حساب AzylGo بسازید", email: "ایمیل", password: "رمز", repeat: "تکرار رمز", create: "ساخت حساب", signIn: "ورود", forgot: "رمز را فراموش کرده‌اید؟", sendReset: "فرستادن پیوند", resetAction: "تعیین رمز", checkEmail: "ایمیل خود را ببینید", verified: "ایمیل تأیید شد", invalidLink: "این پیوند قابل استفاده نیست", verificationSubject: "ایمیل AzylGo را تأیید کنید", verificationIntro: "برای باز شدن حساب، ایمیل را تأیید کنید.", resetSubject: "بازنشانی رمز AzylGo", resetIntro: "درخواست بازنشانی رمز شده است.", ignore: "اگر شما درخواست نکردید، پیام را نادیده بگیرید." },
  "fa-IR": { language: "زبان", choose: "انتخاب زبان", continue: "ادامه", signInTitle: "ورود به AzylGo", signUpTitle: "حساب AzylGo بسازید", email: "ایمیل", password: "گذرواژه", repeat: "تکرار گذرواژه", create: "ساخت حساب", signIn: "ورود", forgot: "گذرواژه را فراموش کرده‌اید؟", sendReset: "ارسال پیوند", resetAction: "تعیین گذرواژه", checkEmail: "ایمیل خود را بررسی کنید", verified: "ایمیل تأیید شد", invalidLink: "این پیوند قابل استفاده نیست", verificationSubject: "ایمیل AzylGo را تأیید کنید", verificationIntro: "برای باز شدن حساب، ایمیل را تأیید کنید.", resetSubject: "بازنشانی گذرواژه AzylGo", resetIntro: "درخواست بازنشانی گذرواژه شده است.", ignore: "اگر شما درخواست نکردید، پیام را نادیده بگیرید." },
  ps: { language: "ژبه", choose: "ژبه وټاکئ", continue: "دوام", signInTitle: "AzylGo ته ننوزئ", signUpTitle: "AzylGo حساب جوړ کړئ", email: "برېښنالیک", password: "پټنوم", repeat: "پټنوم بیا ولیکئ", create: "حساب جوړ کړئ", signIn: "ننوتل", forgot: "پټنوم مو هېر دی؟", sendReset: "لینک ولېږئ", resetAction: "نوی پټنوم", checkEmail: "برېښنالیک وګورئ", verified: "برېښنالیک تایید شو", invalidLink: "دا لینک نه کارېږي", verificationSubject: "د AzylGo برېښنالیک تایید کړئ", verificationIntro: "د حساب د پرانیستلو لپاره برېښنالیک تایید کړئ.", resetSubject: "د AzylGo پټنوم بدلول", resetIntro: "د پټنوم د بدلولو غوښتنه شوې.", ignore: "که تاسو غوښتنه نه ده کړې، پیغام له پامه وغورځوئ." },
  ur: { language: "زبان", choose: "زبان منتخب کریں", continue: "جاری رکھیں", signInTitle: "AzylGo میں لاگ اِن کریں", signUpTitle: "AzylGo اکاؤنٹ بنائیں", email: "ای میل", password: "پاس ورڈ", repeat: "پاس ورڈ دوبارہ", create: "اکاؤنٹ بنائیں", signIn: "لاگ اِن", forgot: "پاس ورڈ بھول گئے؟", sendReset: "لنک بھیجیں", resetAction: "نیا پاس ورڈ", checkEmail: "اپنی ای میل دیکھیں", verified: "ای میل کی تصدیق ہوگئی", invalidLink: "یہ لنک استعمال نہیں ہوسکتا", verificationSubject: "AzylGo ای میل کی تصدیق کریں", verificationIntro: "اکاؤنٹ کھولنے کے لیے ای میل کی تصدیق کریں۔", resetSubject: "AzylGo پاس ورڈ ری سیٹ", resetIntro: "پاس ورڈ ری سیٹ کی درخواست ہوئی ہے۔", ignore: "اگر آپ نے درخواست نہیں کی تو پیغام نظرانداز کریں۔" },
  so: { language: "Luqad", choose: "Dooro luqad", continue: "Sii wad", signInTitle: "Gal AzylGo", signUpTitle: "Samee akoonka AzylGo", email: "E-mail", password: "Erayga sirta", repeat: "Ku celi erayga sirta", create: "Samee akoon", signIn: "Gal", forgot: "Ma illowday erayga sirta?", sendReset: "Dir xiriiriyaha", resetAction: "Deji eray cusub", checkEmail: "Hubi e-mailka", verified: "E-mailka waa la xaqiijiyay", invalidLink: "Xiriiriyahan lama adeegsan karo", verificationSubject: "Xaqiiji e-mailka AzylGo", verificationIntro: "Xaqiiji cinwaanka si akoonku u furmo.", resetSubject: "Dib u deji erayga sirta AzylGo", resetIntro: "Dib-u-dejin ayaa la codsaday.", ignore: "Haddii aadan codsan, iska indhatir fariintan." },
  am: { language: "ቋንቋ", choose: "ቋንቋ ይምረጡ", continue: "ቀጥል", signInTitle: "ወደ AzylGo ይግቡ", signUpTitle: "የAzylGo መለያ ይፍጠሩ", email: "ኢሜይል", password: "የይለፍ ቃል", repeat: "የይለፍ ቃሉን ይድገሙ", create: "መለያ ይፍጠሩ", signIn: "ይግቡ", forgot: "የይለፍ ቃል ረሱ?", sendReset: "አገናኝ ላክ", resetAction: "አዲስ የይለፍ ቃል", checkEmail: "ኢሜይልዎን ይመልከቱ", verified: "ኢሜይሉ ተረጋግጧል", invalidLink: "ይህ አገናኝ አይሰራም", verificationSubject: "የAzylGo ኢሜይልዎን ያረጋግጡ", verificationIntro: "መለያውን ለመክፈት ኢሜይሉን ያረጋግጡ።", resetSubject: "የAzylGo የይለፍ ቃል ዳግም ያስጀምሩ", resetIntro: "የይለፍ ቃል ለመቀየር ጥያቄ ቀርቧል።", ignore: "ካልጠየቁት መልዕክቱን ችላ ይበሉ።" },
};

type AuthBaseLocaleCopy = {
  languageLead: string;
  intro: {
    "sign-in": Pick<Intro, "eyebrow" | "lead">;
    "sign-up": Pick<Intro, "eyebrow" | "lead">;
    "forgot-password": Intro;
    "reset-password": Intro;
    "verify-email": Intro;
  };
  form: Pick<AuthR1Messages["form"],
    "emailHint" | "passwordHint" | "wait" | "already" | "newAccount" | "register" |
    "storageNotice" | "backToSignIn" | "retry" | "resetSentLead" | "resetDoneTitle" |
    "resetDoneLead" | "verifiedLead" | "invalidLinkLead">;
};

const AUTH_BASE_COPY: Record<Exclude<AzylGoLocale, "en">, AuthBaseLocaleCopy> = {
  pl: {
    languageLead: "AzylGo będzie używać tego języka od rejestracji.",
    intro: {
      "sign-in": { eyebrow: "BEZPIECZNE KONTO", lead: "Kontynuuj prywatną pracę nad swoją sprawą." },
      "sign-up": { eyebrow: "UTWÓRZ BEZPIECZNE KONTO", lead: "Na tym etapie potrzebujemy tylko e-maila i hasła." },
      "forgot-password": { eyebrow: "DOSTĘP DO KONTA", title: "Zresetuj hasło", lead: "Wpisz e-mail. Wyślemy bezpieczny link do zmiany hasła." },
      "reset-password": { eyebrow: "DOSTĘP DO KONTA", title: "Ustaw nowe hasło", lead: "Użyj co najmniej 12 znaków. Możesz użyć łatwej do zapamiętania frazy." },
      "verify-email": { eyebrow: "POTWIERDZENIE E-MAILA", title: "Potwierdź e-mail", lead: "Konto otworzy się dopiero po potwierdzeniu adresu e-mail." },
    },
    form: { emailHint: "Wpisz adres e-mail, którego chcesz używać w AzylGo.", passwordHint: "12–128 znaków. Możesz użyć łatwej do zapamiętania frazy.", wait: "Proszę czekać…", already: "Masz już konto?", newAccount: "Nie masz jeszcze konta?", register: "Utwórz konto", storageNotice: "Konto jest potrzebne, aby bezpiecznie przechowywać informacje o Twojej sprawie.", backToSignIn: "Wróć do logowania", retry: "Spróbuj ponownie", resetSentLead: "Jeśli konto istnieje dla tego adresu, wysłaliśmy link ważny przez 30 minut.", resetDoneTitle: "Hasło zmienione", resetDoneLead: "Wszystkie wcześniejsze sesje zostały wylogowane. Możesz teraz zalogować się nowym hasłem.", verifiedLead: "Przygotowujemy Twoje bezpieczne konto.", invalidLinkLead: "Link może być nieprawidłowy, wygasły albo już użyty. Poproś o nowy link." },
  },
  uk: {
    languageLead: "AzylGo використовуватиме цю мову від моменту реєстрації.",
    intro: {
      "sign-in": { eyebrow: "БЕЗПЕЧНИЙ ОБЛІКОВИЙ ЗАПИС", lead: "Продовжуйте приватну роботу над своєю справою." },
      "sign-up": { eyebrow: "СТВОРІТЬ БЕЗПЕЧНИЙ ОБЛІКОВИЙ ЗАПИС", lead: "Зараз потрібні лише ваша електронна адреса й пароль." },
      "forgot-password": { eyebrow: "ДОСТУП ДО ОБЛІКОВОГО ЗАПИСУ", title: "Відновіть пароль", lead: "Введіть електронну адресу. Ми надішлемо безпечне посилання для зміни пароля." },
      "reset-password": { eyebrow: "ДОСТУП ДО ОБЛІКОВОГО ЗАПИСУ", title: "Оберіть новий пароль", lead: "Використайте щонайменше 12 символів. Можна використати парольну фразу." },
      "verify-email": { eyebrow: "ПІДТВЕРДЖЕННЯ ЕЛЕКТРОННОЇ АДРЕСИ", title: "Підтвердьте електронну адресу", lead: "Обліковий запис відкриється лише після підтвердження електронної адреси." },
    },
    form: { emailHint: "Використайте адресу, пов’язану з вашим обліковим записом.", passwordHint: "12–128 символів; дозволені Unicode та парольні фрази.", wait: "Зачекайте…", already: "Уже маєте обліковий запис?", newAccount: "Ще немає облікового запису?", register: "Створити обліковий запис", storageNotice: "Обліковий запис потрібен для безпечного зберігання інформації про вашу справу.", backToSignIn: "Повернутися до входу", retry: "Спробувати ще раз", resetSentLead: "Якщо обліковий запис для цієї адреси існує, посилання для зміни пароля надіслано. Воно дійсне 30 хвилин.", resetDoneTitle: "Пароль змінено", resetDoneLead: "Усі попередні сеанси завершено. Тепер можна ввійти з новим паролем.", verifiedLead: "Ми готуємо ваш безпечний обліковий запис.", invalidLinkLead: "Посилання може бути недійсним, простроченим або вже використаним. Запросіть нове." },
  },
  ru: {
    languageLead: "AzylGo будет использовать этот язык с момента регистрации.",
    intro: {
      "sign-in": { eyebrow: "БЕЗОПАСНЫЙ АККАУНТ", lead: "Продолжите конфиденциальную работу над своим делом." },
      "sign-up": { eyebrow: "СОЗДАЙТЕ БЕЗОПАСНЫЙ АККАУНТ", lead: "Сейчас нужны только ваш e-mail и пароль." },
      "forgot-password": { eyebrow: "ДОСТУП К АККАУНТУ", title: "Восстановите пароль", lead: "Введите e-mail. Мы отправим безопасную ссылку для смены пароля." },
      "reset-password": { eyebrow: "ДОСТУП К АККАУНТУ", title: "Выберите новый пароль", lead: "Используйте не менее 12 символов. Можно использовать парольную фразу." },
      "verify-email": { eyebrow: "ПОДТВЕРЖДЕНИЕ E-MAIL", title: "Подтвердите e-mail", lead: "Аккаунт откроется только после подтверждения адреса e-mail." },
    },
    form: { emailHint: "Используйте адрес, связанный с вашим аккаунтом.", passwordHint: "12–128 символов; разрешены Unicode и парольные фразы.", wait: "Подождите…", already: "Уже есть аккаунт?", newAccount: "Ещё нет аккаунта?", register: "Создать аккаунт", storageNotice: "Аккаунт нужен для безопасного хранения информации о вашем деле.", backToSignIn: "Вернуться ко входу", retry: "Попробовать снова", resetSentLead: "Если аккаунт для этого адреса существует, ссылка для смены пароля отправлена. Она действует 30 минут.", resetDoneTitle: "Пароль изменён", resetDoneLead: "Все предыдущие сеансы завершены. Теперь можно войти с новым паролем.", verifiedLead: "Мы готовим ваш безопасный аккаунт.", invalidLinkLead: "Ссылка может быть недействительной, просроченной или уже использованной. Запросите новую." },
  },
  be: {
    languageLead: "AzylGo будзе выкарыстоўваць гэтую мову ад моманту рэгістрацыі.",
    intro: {
      "sign-in": { eyebrow: "БЯСПЕЧНЫ АКАЎНТ", lead: "Працягвайце прыватную працу над сваёй справай." },
      "sign-up": { eyebrow: "СТВАРЫЦЕ БЯСПЕЧНЫ АКАЎНТ", lead: "Зараз патрэбныя толькі ваш e-mail і пароль." },
      "forgot-password": { eyebrow: "ДОСТУП ДА АКАЎНТА", title: "Аднавіце пароль", lead: "Увядзіце e-mail. Мы дашлём бяспечную спасылку для змены пароля." },
      "reset-password": { eyebrow: "ДОСТУП ДА АКАЎНТА", title: "Выберыце новы пароль", lead: "Выкарыстайце не менш за 12 сімвалаў. Можна выкарыстаць парольную фразу." },
      "verify-email": { eyebrow: "ПАЦВЯРДЖЭННЕ E-MAIL", title: "Пацвердзіце e-mail", lead: "Акаўнт адкрыецца толькі пасля пацвярджэння адраса e-mail." },
    },
    form: { emailHint: "Увядзіце адрас e-mail для вашага акаўнта.", passwordHint: "12–128 сімвалаў. Можна выкарыстаць фразу, якую лёгка запомніць.", wait: "Калі ласка, пачакайце…", already: "Ужо маеце акаўнт?", newAccount: "Яшчэ няма акаўнта?", register: "Стварыць акаўнт", storageNotice: "Акаўнт патрэбны, каб бяспечна захоўваць інфармацыю пра вашу справу.", backToSignIn: "Вярнуцца да ўваходу", retry: "Паспрабаваць зноў", resetSentLead: "Калі акаўнт для гэтага адраса існуе, спасылка для змены пароля даслана. Яна дзейнічае 30 хвілін.", resetDoneTitle: "Пароль зменены", resetDoneLead: "Усе папярэднія сеансы завершаны. Цяпер можна ўвайсці з новым паролем.", verifiedLead: "Мы рыхтуем ваш бяспечны акаўнт.", invalidLinkLead: "Спасылка можа быць памылковай, пратэрмінаванай або ўжо выкарыстанай. Запытайце новую." },
  },
  fr: {
    languageLead: "AzylGo utilisera cette langue dès l’inscription.",
    intro: {
      "sign-in": { eyebrow: "COMPTE SÉCURISÉ", lead: "Poursuivez le travail confidentiel sur votre dossier." },
      "sign-up": { eyebrow: "CRÉER UN COMPTE SÉCURISÉ", lead: "Pour l’instant, seuls votre e-mail et un mot de passe sont nécessaires." },
      "forgot-password": { eyebrow: "ACCÈS AU COMPTE", title: "Réinitialisez votre mot de passe", lead: "Saisissez votre e-mail. Nous enverrons un lien sécurisé pour changer le mot de passe." },
      "reset-password": { eyebrow: "ACCÈS AU COMPTE", title: "Choisissez un nouveau mot de passe", lead: "Utilisez au moins 12 caractères. Vous pouvez utiliser une phrase secrète." },
      "verify-email": { eyebrow: "CONFIRMATION DE L’E-MAIL", title: "Confirmez votre e-mail", lead: "Le compte ne s’ouvrira qu’après confirmation de l’adresse e-mail." },
    },
    form: { emailHint: "Utilisez l’adresse associée à votre compte.", passwordHint: "12 à 128 caractères ; Unicode et phrases secrètes sont acceptés.", wait: "Veuillez patienter…", already: "Vous avez déjà un compte ?", newAccount: "Vous n’avez pas encore de compte ?", register: "Créer un compte", storageNotice: "Un compte est nécessaire pour conserver les informations de votre dossier en toute sécurité.", backToSignIn: "Retour à la connexion", retry: "Réessayer", resetSentLead: "Si un compte existe pour cette adresse, un lien de réinitialisation a été envoyé. Il reste valable 30 minutes.", resetDoneTitle: "Mot de passe modifié", resetDoneLead: "Toutes les sessions précédentes ont été fermées. Vous pouvez maintenant vous connecter avec le nouveau mot de passe.", verifiedLead: "Nous préparons votre compte sécurisé.", invalidLinkLead: "Ce lien est peut-être invalide, expiré ou déjà utilisé. Demandez-en un nouveau." },
  },
  ar: {
    languageLead: "سيستخدم AzylGo هذه اللغة بدءًا من التسجيل.",
    intro: {
      "sign-in": { eyebrow: "حساب آمن", lead: "تابع العمل على قضيتك بخصوصية." },
      "sign-up": { eyebrow: "أنشئ حسابًا آمنًا", lead: "نحتاج الآن إلى بريدك الإلكتروني وكلمة مرور فقط." },
      "forgot-password": { eyebrow: "الدخول إلى الحساب", title: "أعد تعيين كلمة المرور", lead: "أدخل بريدك الإلكتروني. سنرسل رابطًا آمنًا لتغيير كلمة المرور." },
      "reset-password": { eyebrow: "الدخول إلى الحساب", title: "اختر كلمة مرور جديدة", lead: "استخدم 12 حرفًا على الأقل. يمكنك استخدام عبارة مرور." },
      "verify-email": { eyebrow: "تأكيد البريد الإلكتروني", title: "أكد بريدك الإلكتروني", lead: "لن يُفتح الحساب إلا بعد تأكيد عنوان البريد الإلكتروني." },
    },
    form: { emailHint: "استخدم العنوان المرتبط بحسابك.", passwordHint: "من 12 إلى 128 حرفًا؛ يمكن استخدام Unicode وعبارات المرور.", wait: "يرجى الانتظار…", already: "لديك حساب بالفعل؟", newAccount: "ليس لديك حساب بعد؟", register: "إنشاء حساب", storageNotice: "يلزم الحساب لحفظ معلومات قضيتك بأمان.", backToSignIn: "العودة إلى تسجيل الدخول", retry: "المحاولة مرة أخرى", resetSentLead: "إذا كان هناك حساب لهذا العنوان، فقد أُرسل رابط لتغيير كلمة المرور صالح لمدة 30 دقيقة.", resetDoneTitle: "تم تغيير كلمة المرور", resetDoneLead: "تم إنهاء جميع الجلسات السابقة. يمكنك الآن تسجيل الدخول بكلمة المرور الجديدة.", verifiedLead: "نُعِدّ حسابك الآمن.", invalidLinkLead: "قد يكون الرابط غير صالح أو منتهي الصلاحية أو مستخدمًا من قبل. اطلب رابطًا جديدًا." },
  },
  "fa-AF": {
    languageLead: "AzylGo از زمان ثبت‌نام از این زبان استفاده می‌کند.",
    intro: {
      "sign-in": { eyebrow: "حساب مصون", lead: "کار خصوصی روی پروندهٔ خود را ادامه دهید." },
      "sign-up": { eyebrow: "یک حساب مصون بسازید", lead: "فعلاً تنها ایمیل و یک رمز عبور شما لازم است." },
      "forgot-password": { eyebrow: "دسترسی به حساب", title: "رمز عبور خود را بازنشانی کنید", lead: "ایمیل خود را وارد کنید. یک پیوند مصون برای تغییر رمز می‌فرستیم." },
      "reset-password": { eyebrow: "دسترسی به حساب", title: "یک رمز تازه انتخاب کنید", lead: "دست‌کم ۱۲ نویسه استفاده کنید. می‌توانید از عبارت رمز استفاده کنید." },
      "verify-email": { eyebrow: "تأیید ایمیل", title: "ایمیل خود را تأیید کنید", lead: "حساب تنها پس از تأیید نشانی ایمیل باز می‌شود." },
    },
    form: { emailHint: "نشانی پیوندشده با حساب خود را استفاده کنید.", passwordHint: "از ۱۲ تا ۱۲۸ نویسه؛ Unicode و عبارت‌های رمز مجاز است.", wait: "لطفاً منتظر بمانید…", already: "از قبل حساب دارید؟", newAccount: "هنوز حساب ندارید؟", register: "ساخت حساب", storageNotice: "برای نگهداری مصون اطلاعات پروندهٔ شما، حساب لازم است.", backToSignIn: "بازگشت به ورود", retry: "دوباره کوشش کنید", resetSentLead: "اگر برای این نشانی حسابی باشد، پیوند بازنشانی فرستاده شده و تا ۳۰ دقیقه اعتبار دارد.", resetDoneTitle: "رمز عبور تغییر کرد", resetDoneLead: "همهٔ نشست‌های قبلی پایان یافت. اکنون می‌توانید با رمز تازه وارد شوید.", verifiedLead: "حساب مصون شما را آماده می‌کنیم.", invalidLinkLead: "این پیوند ممکن است نادرست، منقضی یا قبلاً استفاده شده باشد. پیوند تازه بخواهید." },
  },
  "fa-IR": {
    languageLead: "AzylGo از زمان ثبت‌نام از این زبان استفاده خواهد کرد.",
    intro: {
      "sign-in": { eyebrow: "حساب امن", lead: "کار خصوصی روی پروندهٔ خود را ادامه دهید." },
      "sign-up": { eyebrow: "یک حساب امن بسازید", lead: "فعلاً فقط ایمیل و یک گذرواژه لازم داریم." },
      "forgot-password": { eyebrow: "دسترسی به حساب", title: "گذرواژهٔ خود را بازنشانی کنید", lead: "ایمیل خود را وارد کنید. یک پیوند امن برای تغییر گذرواژه می‌فرستیم." },
      "reset-password": { eyebrow: "دسترسی به حساب", title: "یک گذرواژهٔ تازه انتخاب کنید", lead: "دست‌کم ۱۲ نویسه استفاده کنید. می‌توانید از عبارت عبور استفاده کنید." },
      "verify-email": { eyebrow: "تأیید ایمیل", title: "ایمیل خود را تأیید کنید", lead: "حساب تنها پس از تأیید نشانی ایمیل باز می‌شود." },
    },
    form: { emailHint: "نشانی مرتبط با حساب خود را وارد کنید.", passwordHint: "از ۱۲ تا ۱۲۸ نویسه؛ Unicode و عبارت‌های عبور مجاز هستند.", wait: "لطفاً منتظر بمانید…", already: "از قبل حساب دارید؟", newAccount: "هنوز حساب ندارید؟", register: "ساخت حساب", storageNotice: "برای نگهداری امن اطلاعات پروندهٔ شما، داشتن حساب لازم است.", backToSignIn: "بازگشت به ورود", retry: "دوباره تلاش کنید", resetSentLead: "اگر برای این نشانی حسابی وجود داشته باشد، پیوند بازنشانی ارسال شده و تا ۳۰ دقیقه معتبر است.", resetDoneTitle: "گذرواژه تغییر کرد", resetDoneLead: "همهٔ نشست‌های قبلی پایان یافتند. اکنون می‌توانید با گذرواژهٔ تازه وارد شوید.", verifiedLead: "حساب امن شما را آماده می‌کنیم.", invalidLinkLead: "این پیوند ممکن است نامعتبر، منقضی یا قبلاً استفاده شده باشد. پیوند تازه‌ای درخواست کنید." },
  },
  ps: {
    languageLead: "AzylGo به له نوم‌لیکنې وروسته همدا ژبه کاروي.",
    intro: {
      "sign-in": { eyebrow: "خوندي حساب", lead: "پر خپلې قضیې شخصي کار ته دوام ورکړئ." },
      "sign-up": { eyebrow: "خوندي حساب جوړ کړئ", lead: "اوس یوازې ستاسو برېښنالیک او پټنوم ته اړتیا لرو." },
      "forgot-password": { eyebrow: "حساب ته لاسرسی", title: "خپل پټنوم بدل کړئ", lead: "خپل برېښنالیک ولیکئ. د پټنوم بدلولو خوندي لینک به درولېږو." },
      "reset-password": { eyebrow: "حساب ته لاسرسی", title: "نوی پټنوم وټاکئ", lead: "لږ تر لږه ۱۲ توري وکاروئ. اوږده پټه جمله هم کارولی شئ." },
      "verify-email": { eyebrow: "د برېښنالیک تایید", title: "خپل برېښنالیک تایید کړئ", lead: "حساب یوازې د برېښنالیک له تایید وروسته پرانیستل کېږي." },
    },
    form: { emailHint: "له خپل حساب سره تړلی برېښنالیک وکاروئ.", passwordHint: "له ۱۲ تر ۱۲۸ تورو؛ Unicode او اوږدې پټې جملې منل کېږي.", wait: "لطفاً انتظار وکړئ…", already: "له مخکې حساب لرئ؟", newAccount: "تر اوسه حساب نه لرئ؟", register: "حساب جوړ کړئ", storageNotice: "ستاسو د قضیې د معلوماتو د خوندي ساتلو لپاره حساب اړین دی.", backToSignIn: "بېرته ننوتلو ته", retry: "بیا هڅه وکړئ", resetSentLead: "که د دې پتې لپاره حساب موجود وي، د پټنوم بدلولو لینک لېږل شوی او ۳۰ دقیقې اعتبار لري.", resetDoneTitle: "پټنوم بدل شو", resetDoneLead: "ټولې پخوانۍ ناستې پای ته ورسېدې. اوس په نوي پټنوم ننوتلی شئ.", verifiedLead: "ستاسو خوندي حساب چمتو کوو.", invalidLinkLead: "دا لینک ښايي ناسم، پای ته رسېدلی یا مخکې کارول شوی وي. نوی لینک وغواړئ." },
  },
  ur: {
    languageLead: "AzylGo رجسٹریشن کے بعد یہی زبان استعمال کرے گا۔",
    intro: {
      "sign-in": { eyebrow: "محفوظ اکاؤنٹ", lead: "اپنے کیس پر نجی طور پر کام جاری رکھیں۔" },
      "sign-up": { eyebrow: "محفوظ اکاؤنٹ بنائیں", lead: "ابھی ہمیں صرف آپ کی ای میل اور پاس ورڈ درکار ہیں۔" },
      "forgot-password": { eyebrow: "اکاؤنٹ تک رسائی", title: "اپنا پاس ورڈ ری سیٹ کریں", lead: "اپنی ای میل درج کریں۔ ہم پاس ورڈ بدلنے کے لیے محفوظ لنک بھیجیں گے۔" },
      "reset-password": { eyebrow: "اکاؤنٹ تک رسائی", title: "نیا پاس ورڈ منتخب کریں", lead: "کم از کم 12 حروف استعمال کریں۔ آپ پاس فریز بھی استعمال کر سکتے ہیں۔" },
      "verify-email": { eyebrow: "ای میل کی تصدیق", title: "اپنی ای میل کی تصدیق کریں", lead: "اکاؤنٹ ای میل پتے کی تصدیق کے بعد ہی کھلے گا۔" },
    },
    form: { emailHint: "اپنے اکاؤنٹ سے منسلک پتہ استعمال کریں۔", passwordHint: "12 سے 128 حروف؛ Unicode اور پاس فریز قابل قبول ہیں۔", wait: "براہ کرم انتظار کریں…", already: "کیا آپ کا اکاؤنٹ پہلے سے ہے؟", newAccount: "ابھی اکاؤنٹ نہیں ہے؟", register: "اکاؤنٹ بنائیں", storageNotice: "آپ کے کیس کی معلومات محفوظ رکھنے کے لیے اکاؤنٹ ضروری ہے۔", backToSignIn: "لاگ اِن پر واپس", retry: "دوبارہ کوشش کریں", resetSentLead: "اگر اس پتے کا اکاؤنٹ موجود ہے تو پاس ورڈ بدلنے کا لنک بھیج دیا گیا ہے۔ یہ 30 منٹ تک کارآمد ہے۔", resetDoneTitle: "پاس ورڈ تبدیل ہوگیا", resetDoneLead: "تمام پچھلے سیشن ختم کر دیے گئے ہیں۔ اب آپ نئے پاس ورڈ سے لاگ اِن کر سکتے ہیں۔", verifiedLead: "ہم آپ کا محفوظ اکاؤنٹ تیار کر رہے ہیں۔", invalidLinkLead: "یہ لنک غلط، زائد المیعاد یا پہلے استعمال شدہ ہو سکتا ہے۔ نیا لنک طلب کریں۔" },
  },
  so: {
    languageLead: "AzylGo wuxuu luqaddan adeegsan doonaa laga bilaabo isdiiwaangelinta.",
    intro: {
      "sign-in": { eyebrow: "AKOON AMMAAN AH", lead: "Si gaar ah u sii wad shaqada kiiskaaga." },
      "sign-up": { eyebrow: "SAMEE AKOON AMMAAN AH", lead: "Hadda waxaan u baahan nahay oo keliya e-mailkaaga iyo eray sir ah." },
      "forgot-password": { eyebrow: "HELITAANKA AKOONKA", title: "Dib u deji eraygaaga sirta", lead: "Geli e-mailkaaga. Waxaan kuu diri doonnaa xiriiriye ammaan ah oo erayga sirta lagu beddelo." },
      "reset-password": { eyebrow: "HELITAANKA AKOONKA", title: "Dooro eray sir cusub", lead: "Isticmaal ugu yaraan 12 xaraf. Weedh sir ahna waad adeegsan kartaa." },
      "verify-email": { eyebrow: "XAQIIJINTA E-MAILKA", title: "Xaqiiji e-mailkaaga", lead: "Akoonku wuxuu furmayaa oo keliya marka cinwaanka e-mailka la xaqiijiyo." },
    },
    form: { emailHint: "Isticmaal cinwaanka ku xiran akoonkaaga.", passwordHint: "12–128 xaraf; Unicode iyo weedho sir ah waa la oggol yahay.", wait: "Fadlan sug…", already: "Akoon ma leedahay?", newAccount: "Weli akoon ma lihid?", register: "Samee akoon", storageNotice: "Akoon ayaa loo baahan yahay si xogta kiiskaaga ammaan loogu kaydiyo.", backToSignIn: "Ku noqo gelitaanka", retry: "Mar kale isku day", resetSentLead: "Haddii akoon cinwaankan ku jiraa jiro, xiriiriye beddelka erayga sirta ayaa la diray. Wuxuu shaqaynayaa 30 daqiiqo.", resetDoneTitle: "Erayga sirta waa la beddelay", resetDoneLead: "Dhammaan fadhiyadii hore waa la xiray. Hadda waxaad ku geli kartaa erayga sirta cusub.", verifiedLead: "Waxaan diyaarinaynaa akoonkaaga ammaanka ah.", invalidLinkLead: "Xiriiriyuhu wuu qaldami karaa, wuu dhici karaa ama horay ayaa loo adeegsaday. Codso mid cusub." },
  },
  am: {
    languageLead: "AzylGo ከምዝገባ ጀምሮ ይህን ቋንቋ ይጠቀማል።",
    intro: {
      "sign-in": { eyebrow: "ደህንነቱ የተጠበቀ መለያ", lead: "በጉዳይዎ ላይ የግል ሥራዎን ይቀጥሉ።" },
      "sign-up": { eyebrow: "ደህንነቱ የተጠበቀ መለያ ይፍጠሩ", lead: "አሁን የሚያስፈልገን ኢሜይልዎና የይለፍ ቃል ብቻ ነው።" },
      "forgot-password": { eyebrow: "የመለያ መዳረሻ", title: "የይለፍ ቃልዎን ዳግም ያስጀምሩ", lead: "ኢሜይልዎን ያስገቡ። የይለፍ ቃሉን ለመቀየር ደህንነቱ የተጠበቀ አገናኝ እንልካለን።" },
      "reset-password": { eyebrow: "የመለያ መዳረሻ", title: "አዲስ የይለፍ ቃል ይምረጡ", lead: "ቢያንስ 12 ቁምፊዎችን ይጠቀሙ። ረጅም የይለፍ ሐረግም መጠቀም ይችላሉ።" },
      "verify-email": { eyebrow: "የኢሜይል ማረጋገጫ", title: "ኢሜይልዎን ያረጋግጡ", lead: "መለያው የሚከፈተው የኢሜይል አድራሻው ከተረጋገጠ በኋላ ብቻ ነው።" },
    },
    form: { emailHint: "ከመለያዎ ጋር የተገናኘውን አድራሻ ይጠቀሙ።", passwordHint: "12–128 ቁምፊዎች፤ Unicode እና ረጅም የይለፍ ሐረጎች ይፈቀዳሉ።", wait: "እባክዎ ይጠብቁ…", already: "አስቀድመው መለያ አለዎት?", newAccount: "ገና መለያ የለዎትም?", register: "መለያ ይፍጠሩ", storageNotice: "የጉዳይዎን መረጃ በደህና ለማስቀመጥ መለያ ያስፈልጋል።", backToSignIn: "ወደ መግቢያ ተመለስ", retry: "እንደገና ይሞክሩ", resetSentLead: "ለዚህ አድራሻ መለያ ካለ፣ ለ30 ደቂቃ የሚያገለግል የይለፍ ቃል መቀየሪያ አገናኝ ተልኳል።", resetDoneTitle: "የይለፍ ቃሉ ተቀይሯል", resetDoneLead: "ሁሉም የቀድሞ ክፍለ ጊዜዎች ተዘግተዋል። አሁን በአዲሱ የይለፍ ቃል መግባት ይችላሉ።", verifiedLead: "ደህንነቱ የተጠበቀ መለያዎን እያዘጋጀን ነው።", invalidLinkLead: "አገናኙ ልክ ያልሆነ፣ ጊዜው ያለፈ ወይም አስቀድሞ የተጠቀሙበት ሊሆን ይችላል። አዲስ አገናኝ ይጠይቁ።" },
  },
};

type AuthFlowLocaleCopy = {
  form: Pick<AuthR1Messages["form"],
    "showPassword" | "hidePassword" | "continueWithGoogle" | "orUseEmail" |
    "verificationSentLead" | "verificationInboxTip" | "resendVerification" | "resending" | "resent" | "changeEmail">;
  socialUnavailable: string;
  email: Pick<AuthR1Messages["email"], "verificationAction" | "verificationExpiry" | "resetAction" | "resetExpiry">;
};

const AUTH_FLOW_COPY: Record<Exclude<AzylGoLocale, "en">, AuthFlowLocaleCopy> = {
  pl: {
    form: { showPassword: "Pokaż hasło", hidePassword: "Ukryj hasło", continueWithGoogle: "Kontynuuj z Google", orUseEmail: "lub użyj e-maila", verificationSentLead: "Otwórz link potwierdzający z wiadomości. Link jest ważny przez 24 godziny.", verificationInboxTip: "Nie widzisz wiadomości? Sprawdź Spam lub Oferty. Dostarczenie może potrwać kilka minut.", resendVerification: "Wyślij link ponownie", resending: "Wysyłanie…", resent: "Poprosiliśmy o nowy link.", changeEmail: "Użyj innego e-maila" },
    socialUnavailable: "Nie udało się rozpocząć logowania tą metodą. Użyj e-maila i hasła albo spróbuj później.",
    email: { verificationAction: "Potwierdź adres e-mail", verificationExpiry: "Link jest ważny przez 24 godziny.", resetAction: "Otwórz link do zmiany hasła", resetExpiry: "Link jest ważny przez 30 minut." },
  },
  uk: {
    form: { showPassword: "Показати пароль", hidePassword: "Сховати пароль", continueWithGoogle: "Продовжити з Google", orUseEmail: "або скористайтеся e-mail", verificationSentLead: "Відкрийте посилання для підтвердження в листі. Воно дійсне 24 години.", verificationInboxTip: "Якщо листа немає, перевірте папку «Спам». Доставка може тривати кілька хвилин.", resendVerification: "Надіслати посилання ще раз", resending: "Надсилання…", resent: "Ми запросили нове посилання.", changeEmail: "Використати інший e-mail" },
    socialUnavailable: "Не вдалося почати вхід цим способом. Скористайтеся e-mail і паролем або спробуйте пізніше.",
    email: { verificationAction: "Підтвердити e-mail", verificationExpiry: "Посилання дійсне 24 години.", resetAction: "Відкрити посилання для зміни пароля", resetExpiry: "Посилання дійсне 30 хвилин." },
  },
  ru: {
    form: { showPassword: "Показать пароль", hidePassword: "Скрыть пароль", continueWithGoogle: "Продолжить с Google", orUseEmail: "или используйте e-mail", verificationSentLead: "Откройте ссылку подтверждения в письме. Она действует 24 часа.", verificationInboxTip: "Если письма нет, проверьте папку «Спам». Доставка может занять несколько минут.", resendVerification: "Отправить ссылку ещё раз", resending: "Отправляем…", resent: "Мы запросили новую ссылку.", changeEmail: "Использовать другой e-mail" },
    socialUnavailable: "Не удалось начать вход этим способом. Используйте e-mail и пароль или попробуйте позже.",
    email: { verificationAction: "Подтвердить e-mail", verificationExpiry: "Ссылка действует 24 часа.", resetAction: "Открыть ссылку для смены пароля", resetExpiry: "Ссылка действует 30 минут." },
  },
  be: {
    form: { showPassword: "Паказаць пароль", hidePassword: "Схаваць пароль", continueWithGoogle: "Працягнуць з Google", orUseEmail: "або выкарыстайце e-mail", verificationSentLead: "Адкрыйце спасылку для пацвярджэння ў лісце. Яна дзейнічае 24 гадзіны.", verificationInboxTip: "Калі ліста няма, праверце папку «Спам». Дастаўка можа заняць некалькі хвілін.", resendVerification: "Даслаць спасылку яшчэ раз", resending: "Адпраўляем…", resent: "Мы запыталі новую спасылку.", changeEmail: "Выкарыстаць іншы e-mail" },
    socialUnavailable: "Не ўдалося пачаць уваход гэтым спосабам. Выкарыстайце e-mail і пароль або паспрабуйце пазней.",
    email: { verificationAction: "Пацвердзіць e-mail", verificationExpiry: "Спасылка дзейнічае 24 гадзіны.", resetAction: "Адкрыць спасылку для змены пароля", resetExpiry: "Спасылка дзейнічае 30 хвілін." },
  },
  fr: {
    form: { showPassword: "Afficher le mot de passe", hidePassword: "Masquer le mot de passe", continueWithGoogle: "Continuer avec Google", orUseEmail: "ou utilisez votre e-mail", verificationSentLead: "Ouvrez le lien de confirmation dans le message. Il reste valable pendant 24 heures.", verificationInboxTip: "Si vous ne voyez pas le message, vérifiez les courriers indésirables. L’envoi peut prendre quelques minutes.", resendVerification: "Renvoyer le lien", resending: "Envoi…", resent: "Nous avons demandé un nouveau lien.", changeEmail: "Utiliser un autre e-mail" },
    socialUnavailable: "Impossible de commencer la connexion de cette façon. Utilisez votre e-mail et votre mot de passe ou réessayez plus tard.",
    email: { verificationAction: "Confirmer l’adresse e-mail", verificationExpiry: "Le lien reste valable pendant 24 heures.", resetAction: "Ouvrir le lien pour changer le mot de passe", resetExpiry: "Le lien reste valable pendant 30 minutes." },
  },
  ar: {
    form: { showPassword: "إظهار كلمة المرور", hidePassword: "إخفاء كلمة المرور", continueWithGoogle: "المتابعة باستخدام Google", orUseEmail: "أو استخدم البريد الإلكتروني", verificationSentLead: "افتح رابط التأكيد في الرسالة. الرابط صالح لمدة 24 ساعة.", verificationInboxTip: "إذا لم تجد الرسالة، فتحقق من مجلد الرسائل غير المرغوب فيها. قد يستغرق وصولها بضع دقائق.", resendVerification: "إرسال الرابط مرة أخرى", resending: "جارٍ الإرسال…", resent: "طلبنا رابطًا جديدًا.", changeEmail: "استخدام بريد إلكتروني آخر" },
    socialUnavailable: "تعذر بدء تسجيل الدخول بهذه الطريقة. استخدم البريد الإلكتروني وكلمة المرور أو حاول لاحقًا.",
    email: { verificationAction: "تأكيد عنوان البريد الإلكتروني", verificationExpiry: "الرابط صالح لمدة 24 ساعة.", resetAction: "فتح رابط تغيير كلمة المرور", resetExpiry: "الرابط صالح لمدة 30 دقيقة." },
  },
  "fa-AF": {
    form: { showPassword: "نمایش رمز عبور", hidePassword: "پنهان کردن رمز عبور", continueWithGoogle: "ادامه با Google", orUseEmail: "یا از ایمیل استفاده کنید", verificationSentLead: "پیوند تأیید را در پیام باز کنید. این پیوند تا ۲۴ ساعت اعتبار دارد.", verificationInboxTip: "اگر پیام را نمی‌بینید، پوشهٔ هرزنامه را بررسی کنید. رسیدن پیام ممکن است چند دقیقه زمان ببرد.", resendVerification: "فرستادن دوبارهٔ پیوند", resending: "در حال فرستادن…", resent: "پیوند تازه درخواست شد.", changeEmail: "استفاده از ایمیل دیگر" },
    socialUnavailable: "ورود با این روش آغاز نشد. از ایمیل و رمز عبور استفاده کنید یا بعداً دوباره کوشش کنید.",
    email: { verificationAction: "تأیید نشانی ایمیل", verificationExpiry: "پیوند تا ۲۴ ساعت اعتبار دارد.", resetAction: "باز کردن پیوند تغییر رمز عبور", resetExpiry: "پیوند تا ۳۰ دقیقه اعتبار دارد." },
  },
  "fa-IR": {
    form: { showPassword: "نمایش گذرواژه", hidePassword: "پنهان کردن گذرواژه", continueWithGoogle: "ادامه با Google", orUseEmail: "یا از ایمیل استفاده کنید", verificationSentLead: "پیوند تأیید را در پیام باز کنید. این پیوند تا ۲۴ ساعت معتبر است.", verificationInboxTip: "اگر پیام را نمی‌بینید، پوشهٔ هرزنامه را بررسی کنید. رسیدن پیام ممکن است چند دقیقه طول بکشد.", resendVerification: "ارسال دوبارهٔ پیوند", resending: "در حال ارسال…", resent: "پیوند تازه درخواست شد.", changeEmail: "استفاده از ایمیل دیگر" },
    socialUnavailable: "ورود با این روش آغاز نشد. از ایمیل و گذرواژه استفاده کنید یا بعداً دوباره تلاش کنید.",
    email: { verificationAction: "تأیید نشانی ایمیل", verificationExpiry: "پیوند تا ۲۴ ساعت معتبر است.", resetAction: "باز کردن پیوند تغییر گذرواژه", resetExpiry: "پیوند تا ۳۰ دقیقه معتبر است." },
  },
  ps: {
    form: { showPassword: "پټنوم وښایئ", hidePassword: "پټنوم پټ کړئ", continueWithGoogle: "د Google له لارې دوام", orUseEmail: "یا برېښنالیک وکاروئ", verificationSentLead: "په پیغام کې د تایید لینک پرانیزئ. لینک ۲۴ ساعته اعتبار لري.", verificationInboxTip: "که پیغام نه وینئ، د سپیم پوښۍ وګورئ. رسېدل یې څو دقیقې وخت نیولی شي.", resendVerification: "لینک بیا ولېږئ", resending: "لېږل کېږي…", resent: "نوی لینک وغوښتل شو.", changeEmail: "بل برېښنالیک وکاروئ" },
    socialUnavailable: "په دې لاره ننوتل پیل نه شول. برېښنالیک او پټنوم وکاروئ یا وروسته بیا هڅه وکړئ.",
    email: { verificationAction: "برېښنالیک تایید کړئ", verificationExpiry: "لینک ۲۴ ساعته اعتبار لري.", resetAction: "د پټنوم بدلولو لینک پرانیزئ", resetExpiry: "لینک ۳۰ دقیقې اعتبار لري." },
  },
  ur: {
    form: { showPassword: "پاس ورڈ دکھائیں", hidePassword: "پاس ورڈ چھپائیں", continueWithGoogle: "Google کے ساتھ جاری رکھیں", orUseEmail: "یا ای میل استعمال کریں", verificationSentLead: "پیغام میں تصدیقی لنک کھولیں۔ لنک 24 گھنٹے تک کارآمد ہے۔", verificationInboxTip: "اگر پیغام نظر نہ آئے تو اسپیم فولڈر دیکھیں۔ پیغام پہنچنے میں چند منٹ لگ سکتے ہیں۔", resendVerification: "لنک دوبارہ بھیجیں", resending: "بھیجا جا رہا ہے…", resent: "نیا لنک طلب کر دیا گیا ہے۔", changeEmail: "دوسری ای میل استعمال کریں" },
    socialUnavailable: "اس طریقے سے سائن اِن شروع نہیں ہو سکا۔ ای میل اور پاس ورڈ استعمال کریں یا بعد میں دوبارہ کوشش کریں۔",
    email: { verificationAction: "ای میل پتے کی تصدیق کریں", verificationExpiry: "لنک 24 گھنٹے تک کارآمد ہے۔", resetAction: "پاس ورڈ بدلنے کا لنک کھولیں", resetExpiry: "لنک 30 منٹ تک کارآمد ہے۔" },
  },
  so: {
    form: { showPassword: "Muuji erayga sirta", hidePassword: "Qari erayga sirta", continueWithGoogle: "Ku sii wad Google", orUseEmail: "ama isticmaal e-mail", verificationSentLead: "Fur xiriiriyaha xaqiijinta ee farriinta. Wuxuu shaqaynayaa 24 saacadood.", verificationInboxTip: "Haddii aadan arkin farriinta, eeg galka Spam. Soo gaadhistu waxay qaadan kartaa dhowr daqiiqo.", resendVerification: "Mar kale dir xiriiriyaha", resending: "Waa la dirayaa…", resent: "Xiriiriye cusub ayaa la codsaday.", changeEmail: "Isticmaal e-mail kale" },
    socialUnavailable: "Gelitaanka habkan lama bilaabi karin. Isticmaal e-mail iyo erayga sirta ama mar dambe isku day.",
    email: { verificationAction: "Xaqiiji cinwaanka e-mailka", verificationExpiry: "Xiriiriyuhu wuxuu shaqaynayaa 24 saacadood.", resetAction: "Fur xiriiriyaha beddelka erayga sirta", resetExpiry: "Xiriiriyuhu wuxuu shaqaynayaa 30 daqiiqo." },
  },
  am: {
    form: { showPassword: "የይለፍ ቃል አሳይ", hidePassword: "የይለፍ ቃል ደብቅ", continueWithGoogle: "በGoogle ይቀጥሉ", orUseEmail: "ወይም ኢሜይል ይጠቀሙ", verificationSentLead: "በመልዕክቱ ውስጥ ያለውን የማረጋገጫ አገናኝ ይክፈቱ። አገናኙ ለ24 ሰዓት ያገለግላል።", verificationInboxTip: "መልዕክቱን ካላዩ የSpam አቃፊዎን ይመልከቱ። መድረሱ ጥቂት ደቂቃዎች ሊወስድ ይችላል።", resendVerification: "አገናኙን እንደገና ላክ", resending: "በመላክ ላይ…", resent: "አዲስ አገናኝ ተጠይቋል።", changeEmail: "ሌላ ኢሜይል ይጠቀሙ" },
    socialUnavailable: "በዚህ ዘዴ መግባት አልተጀመረም። ኢሜይልና የይለፍ ቃል ይጠቀሙ ወይም ቆይተው ይሞክሩ።",
    email: { verificationAction: "የኢሜይል አድራሻውን ያረጋግጡ", verificationExpiry: "አገናኙ ለ24 ሰዓት ያገለግላል።", resetAction: "የይለፍ ቃል መቀየሪያ አገናኙን ይክፈቱ", resetExpiry: "አገናኙ ለ30 ደቂቃ ያገለግላል።" },
  },
};

type AuthErrorLocaleCopy = Omit<AuthR1Messages["form"]["errors"], "socialUnavailable">;

const AUTH_ERROR_COPY: Record<Exclude<AzylGoLocale, "en">, AuthErrorLocaleCopy> = {
  pl: {
    tooMany: "Zbyt wiele prób. Spróbuj ponownie za około {minutes} min.",
    credentials: "Nie udało się zalogować. Sprawdź e-mail i hasło.",
    registration: "Nie udało się utworzyć konta. Sprawdź pola i spróbuj ponownie.",
    signInUnavailable: "Logowanie jest chwilowo niedostępne. Wpisane dane pozostały w formularzu.",
    signUpUnavailable: "Rejestracja jest chwilowo niedostępna. Wpisane dane pozostały w formularzu.",
    emailRequired: "Wpisz adres e-mail.",
    emailInvalid: "Wpisz prawidłowy adres e-mail.",
    passwordRequired: "Wpisz hasło.",
    mismatch: "Hasła nie są takie same.",
    shortPassword: "Użyj co najmniej 12 znaków.",
    longPassword: "Użyj nie więcej niż 128 znaków.",
    emailUnverified: "Potwierdź adres e-mail przed zalogowaniem.",
    verificationUnavailable: "Nie udało się poprosić o link potwierdzający.",
    resetUnavailable: "Nie udało się poprosić o link do zmiany hasła.",
    invalidReset: "Ten link do zmiany hasła jest nieprawidłowy albo wygasł.",
    accountConfigure: "E-mail jest potwierdzony, ale konto nie jest jeszcze gotowe.",
    generic: "Nie udało się wykonać tej czynności. Spróbuj ponownie.",
  },
  uk: {
    tooMany: "Забагато спроб. Спробуйте ще раз приблизно через {minutes} хв.",
    credentials: "Не вдалося увійти. Перевірте e-mail і пароль.",
    registration: "Не вдалося створити акаунт. Перевірте поля й спробуйте ще раз.",
    signInUnavailable: "Вхід тимчасово недоступний. Введені дані залишилися у формі.",
    signUpUnavailable: "Реєстрація тимчасово недоступна. Введені дані залишилися у формі.",
    emailRequired: "Введіть e-mail.",
    emailInvalid: "Введіть правильну адресу e-mail.",
    passwordRequired: "Введіть пароль.",
    mismatch: "Паролі не збігаються.",
    shortPassword: "Використайте щонайменше 12 символів.",
    longPassword: "Використайте не більше 128 символів.",
    emailUnverified: "Підтвердьте e-mail перед входом.",
    verificationUnavailable: "Не вдалося запросити посилання для підтвердження.",
    resetUnavailable: "Не вдалося запросити посилання для зміни пароля.",
    invalidReset: "Це посилання для зміни пароля недійсне або прострочене.",
    accountConfigure: "E-mail підтверджено, але акаунт ще не готовий.",
    generic: "Не вдалося виконати дію. Спробуйте ще раз.",
  },
  ru: {
    tooMany: "Слишком много попыток. Попробуйте снова примерно через {minutes} мин.",
    credentials: "Не удалось войти. Проверьте e-mail и пароль.",
    registration: "Не удалось создать аккаунт. Проверьте поля и попробуйте снова.",
    signInUnavailable: "Вход временно недоступен. Введённые данные остались в форме.",
    signUpUnavailable: "Регистрация временно недоступна. Введённые данные остались в форме.",
    emailRequired: "Введите e-mail.",
    emailInvalid: "Введите правильный адрес e-mail.",
    passwordRequired: "Введите пароль.",
    mismatch: "Пароли не совпадают.",
    shortPassword: "Используйте не менее 12 символов.",
    longPassword: "Используйте не более 128 символов.",
    emailUnverified: "Подтвердите e-mail перед входом.",
    verificationUnavailable: "Не удалось запросить ссылку подтверждения.",
    resetUnavailable: "Не удалось запросить ссылку для смены пароля.",
    invalidReset: "Эта ссылка для смены пароля недействительна или истекла.",
    accountConfigure: "E-mail подтверждён, но аккаунт ещё не готов.",
    generic: "Не удалось выполнить действие. Попробуйте снова.",
  },
  be: {
    tooMany: "Занадта шмат спроб. Паспрабуйце зноў прыкладна праз {minutes} хв.",
    credentials: "Не ўдалося ўвайсці. Праверце e-mail і пароль.",
    registration: "Не ўдалося стварыць акаўнт. Праверце палі і паспрабуйце зноў.",
    signInUnavailable: "Уваход часова недаступны. Уведзеныя даныя засталіся ў форме.",
    signUpUnavailable: "Рэгістрацыя часова недаступная. Уведзеныя даныя засталіся ў форме.",
    emailRequired: "Увядзіце e-mail.",
    emailInvalid: "Увядзіце правільны адрас e-mail.",
    passwordRequired: "Увядзіце пароль.",
    mismatch: "Паролі не супадаюць.",
    shortPassword: "Выкарыстайце не менш за 12 сімвалаў.",
    longPassword: "Выкарыстайце не больш за 128 сімвалаў.",
    emailUnverified: "Пацвердзіце e-mail перад уваходам.",
    verificationUnavailable: "Не ўдалося запытаць спасылку для пацвярджэння.",
    resetUnavailable: "Не ўдалося запытаць спасылку для змены пароля.",
    invalidReset: "Гэтая спасылка для змены пароля несапраўдная або пратэрмінаваная.",
    accountConfigure: "E-mail пацверджаны, але акаўнт яшчэ не гатовы.",
    generic: "Не ўдалося выканаць дзеянне. Паспрабуйце зноў.",
  },
  fr: {
    tooMany: "Trop de tentatives. Réessayez dans environ {minutes} min.",
    credentials: "Connexion impossible. Vérifiez l’e-mail et le mot de passe.",
    registration: "Impossible de créer le compte. Vérifiez les champs et réessayez.",
    signInUnavailable: "La connexion est temporairement indisponible. Vos saisies restent dans le formulaire.",
    signUpUnavailable: "L’inscription est temporairement indisponible. Vos saisies restent dans le formulaire.",
    emailRequired: "Saisissez votre e-mail.",
    emailInvalid: "Saisissez une adresse e-mail valide.",
    passwordRequired: "Saisissez votre mot de passe.",
    mismatch: "Les mots de passe ne correspondent pas.",
    shortPassword: "Utilisez au moins 12 caractères.",
    longPassword: "N’utilisez pas plus de 128 caractères.",
    emailUnverified: "Confirmez votre e-mail avant de vous connecter.",
    verificationUnavailable: "Impossible de demander un lien de confirmation.",
    resetUnavailable: "Impossible de demander un lien de changement de mot de passe.",
    invalidReset: "Ce lien de changement de mot de passe est invalide ou expiré.",
    accountConfigure: "L’e-mail est confirmé, mais le compte n’est pas encore prêt.",
    generic: "Impossible d’effectuer cette action. Réessayez.",
  },
  ar: {
    tooMany: "عدد المحاولات كبير جدًا. حاول مجددًا بعد نحو {minutes} دقيقة.",
    credentials: "تعذر تسجيل الدخول. تحقق من البريد الإلكتروني وكلمة المرور.",
    registration: "تعذر إنشاء الحساب. تحقق من الحقول وحاول مجددًا.",
    signInUnavailable: "تسجيل الدخول غير متاح مؤقتًا. بقيت بياناتك في النموذج.",
    signUpUnavailable: "التسجيل غير متاح مؤقتًا. بقيت بياناتك في النموذج.",
    emailRequired: "أدخل بريدك الإلكتروني.",
    emailInvalid: "أدخل عنوان بريد إلكتروني صالحًا.",
    passwordRequired: "أدخل كلمة المرور.",
    mismatch: "كلمتا المرور غير متطابقتين.",
    shortPassword: "استخدم 12 حرفًا على الأقل.",
    longPassword: "لا تستخدم أكثر من 128 حرفًا.",
    emailUnverified: "أكد بريدك الإلكتروني قبل تسجيل الدخول.",
    verificationUnavailable: "تعذر طلب رابط التأكيد.",
    resetUnavailable: "تعذر طلب رابط تغيير كلمة المرور.",
    invalidReset: "رابط تغيير كلمة المرور غير صالح أو انتهت صلاحيته.",
    accountConfigure: "تم تأكيد البريد الإلكتروني، لكن الحساب ليس جاهزًا بعد.",
    generic: "تعذر إتمام هذا الإجراء. حاول مجددًا.",
  },
  "fa-AF": {
    tooMany: "کوشش‌ها بسیار زیاد است. تقریباً پس از {minutes} دقیقه دوباره کوشش کنید.",
    credentials: "ورود انجام نشد. ایمیل و رمز عبور را بررسی کنید.",
    registration: "حساب ساخته نشد. بخش‌ها را بررسی کرده و دوباره کوشش کنید.",
    signInUnavailable: "ورود موقتاً در دسترس نیست. نوشته‌های شما در فورم باقی مانده است.",
    signUpUnavailable: "ثبت‌نام موقتاً در دسترس نیست. نوشته‌های شما در فورم باقی مانده است.",
    emailRequired: "ایمیل خود را وارد کنید.",
    emailInvalid: "یک نشانی ایمیل معتبر وارد کنید.",
    passwordRequired: "رمز عبور خود را وارد کنید.",
    mismatch: "رمزها یکسان نیستند.",
    shortPassword: "دست‌کم ۱۲ نویسه استفاده کنید.",
    longPassword: "بیش از ۱۲۸ نویسه استفاده نکنید.",
    emailUnverified: "پیش از ورود، ایمیل خود را تأیید کنید.",
    verificationUnavailable: "درخواست پیوند تأیید انجام نشد.",
    resetUnavailable: "درخواست پیوند تغییر رمز انجام نشد.",
    invalidReset: "این پیوند تغییر رمز نادرست یا منقضی شده است.",
    accountConfigure: "ایمیل تأیید شده، اما حساب هنوز آماده نیست.",
    generic: "این کار انجام نشد. دوباره کوشش کنید.",
  },
  "fa-IR": {
    tooMany: "تعداد تلاش‌ها بیش از حد است. حدود {minutes} دقیقه دیگر دوباره تلاش کنید.",
    credentials: "ورود انجام نشد. ایمیل و گذرواژه را بررسی کنید.",
    registration: "حساب ساخته نشد. فیلدها را بررسی کنید و دوباره تلاش کنید.",
    signInUnavailable: "ورود موقتاً در دسترس نیست. داده‌های شما در فرم باقی مانده است.",
    signUpUnavailable: "ثبت‌نام موقتاً در دسترس نیست. داده‌های شما در فرم باقی مانده است.",
    emailRequired: "ایمیل خود را وارد کنید.",
    emailInvalid: "یک نشانی ایمیل معتبر وارد کنید.",
    passwordRequired: "گذرواژهٔ خود را وارد کنید.",
    mismatch: "گذرواژه‌ها یکسان نیستند.",
    shortPassword: "دست‌کم ۱۲ نویسه استفاده کنید.",
    longPassword: "بیش از ۱۲۸ نویسه استفاده نکنید.",
    emailUnverified: "پیش از ورود، ایمیل خود را تأیید کنید.",
    verificationUnavailable: "درخواست پیوند تأیید انجام نشد.",
    resetUnavailable: "درخواست پیوند تغییر گذرواژه انجام نشد.",
    invalidReset: "این پیوند تغییر گذرواژه نامعتبر یا منقضی شده است.",
    accountConfigure: "ایمیل تأیید شده، اما حساب هنوز آماده نیست.",
    generic: "این کار انجام نشد. دوباره تلاش کنید.",
  },
  ps: {
    tooMany: "ډېرې هڅې وشوې. نږدې {minutes} دقیقې وروسته بیا هڅه وکړئ.",
    credentials: "ننوتل ونه شول. برېښنالیک او پټنوم وګورئ.",
    registration: "حساب جوړ نه شو. برخې وګورئ او بیا هڅه وکړئ.",
    signInUnavailable: "ننوتل لنډمهاله نه شته. ستاسو لیکنې په فورمه کې پاتې دي.",
    signUpUnavailable: "نوم‌لیکنه لنډمهاله نه شته. ستاسو لیکنې په فورمه کې پاتې دي.",
    emailRequired: "خپل برېښنالیک ولیکئ.",
    emailInvalid: "سم برېښنالیک ولیکئ.",
    passwordRequired: "خپل پټنوم ولیکئ.",
    mismatch: "پټنومونه یو شان نه دي.",
    shortPassword: "لږ تر لږه ۱۲ توري وکاروئ.",
    longPassword: "له ۱۲۸ څخه ډېر توري مه کاروئ.",
    emailUnverified: "له ننوتلو مخکې برېښنالیک تایید کړئ.",
    verificationUnavailable: "د تایید لینک غوښتنه ونه شوه.",
    resetUnavailable: "د پټنوم بدلولو لینک غوښتنه ونه شوه.",
    invalidReset: "د پټنوم بدلولو دا لینک ناسم یا پای ته رسېدلی دی.",
    accountConfigure: "برېښنالیک تایید شو، خو حساب لا چمتو نه دی.",
    generic: "دا کار بشپړ نه شو. بیا هڅه وکړئ.",
  },
  ur: {
    tooMany: "بہت زیادہ کوششیں ہوئیں۔ تقریباً {minutes} منٹ بعد دوبارہ کوشش کریں۔",
    credentials: "لاگ اِن نہیں ہو سکا۔ ای میل اور پاس ورڈ دیکھیں۔",
    registration: "اکاؤنٹ نہیں بن سکا۔ خانے دیکھیں اور دوبارہ کوشش کریں۔",
    signInUnavailable: "لاگ اِن عارضی طور پر دستیاب نہیں۔ آپ کی معلومات فارم میں موجود ہیں۔",
    signUpUnavailable: "رجسٹریشن عارضی طور پر دستیاب نہیں۔ آپ کی معلومات فارم میں موجود ہیں۔",
    emailRequired: "اپنی ای میل درج کریں۔",
    emailInvalid: "درست ای میل پتہ درج کریں۔",
    passwordRequired: "اپنا پاس ورڈ درج کریں۔",
    mismatch: "پاس ورڈ ایک جیسے نہیں ہیں۔",
    shortPassword: "کم از کم 12 حروف استعمال کریں۔",
    longPassword: "128 سے زیادہ حروف استعمال نہ کریں۔",
    emailUnverified: "لاگ اِن کرنے سے پہلے ای میل کی تصدیق کریں۔",
    verificationUnavailable: "تصدیقی لنک کی درخواست نہیں ہو سکی۔",
    resetUnavailable: "پاس ورڈ بدلنے کے لنک کی درخواست نہیں ہو سکی۔",
    invalidReset: "پاس ورڈ بدلنے کا یہ لنک غلط ہے یا اس کی مدت ختم ہو چکی ہے۔",
    accountConfigure: "ای میل کی تصدیق ہو گئی، لیکن اکاؤنٹ ابھی تیار نہیں۔",
    generic: "یہ کارروائی مکمل نہیں ہو سکی۔ دوبارہ کوشش کریں۔",
  },
  so: {
    tooMany: "Isku dayo badan ayaa dhacay. Mar kale isku day qiyaastii {minutes} daqiiqo kadib.",
    credentials: "Gelitaanku ma suurtagelin. Hubi e-mailka iyo erayga sirta.",
    registration: "Akoonka lama samayn. Hubi meelaha oo mar kale isku day.",
    signInUnavailable: "Gelitaanku si ku-meel-gaar ah uma shaqaynayo. Wixii aad qortay waxay ku jiraan foomka.",
    signUpUnavailable: "Isdiiwaangelintu si ku-meel-gaar ah uma shaqaynayso. Wixii aad qortay waxay ku jiraan foomka.",
    emailRequired: "Geli e-mailkaaga.",
    emailInvalid: "Geli cinwaan e-mail oo sax ah.",
    passwordRequired: "Geli eraygaaga sirta.",
    mismatch: "Erayada sirta ahi isma laha.",
    shortPassword: "Isticmaal ugu yaraan 12 xaraf.",
    longPassword: "Ha isticmaalin wax ka badan 128 xaraf.",
    emailUnverified: "Xaqiiji e-mailkaaga ka hor intaadan gelin.",
    verificationUnavailable: "Xiriiriyaha xaqiijinta lama codsan karin.",
    resetUnavailable: "Xiriiriyaha beddelka erayga sirta lama codsan karin.",
    invalidReset: "Xiriiriyahan beddelka erayga sirta waa khalad ama wuu dhacay.",
    accountConfigure: "E-mailka waa la xaqiijiyay, laakiin akoonku weli diyaar ma aha.",
    generic: "Tallaabadan lama dhamaystirin. Mar kale isku day.",
  },
  am: {
    tooMany: "በጣም ብዙ ሙከራዎች ተደርገዋል። ከ{minutes} ደቂቃ ገደማ በኋላ እንደገና ይሞክሩ።",
    credentials: "መግባት አልተቻለም። ኢሜይሉንና የይለፍ ቃሉን ያረጋግጡ።",
    registration: "መለያውን መፍጠር አልተቻለም። መስኮቹን ያረጋግጡና እንደገና ይሞክሩ።",
    signInUnavailable: "መግባት ለጊዜው አይገኝም። ያስገቡት መረጃ በቅጹ ውስጥ አለ።",
    signUpUnavailable: "ምዝገባ ለጊዜው አይገኝም። ያስገቡት መረጃ በቅጹ ውስጥ አለ።",
    emailRequired: "ኢሜይልዎን ያስገቡ።",
    emailInvalid: "ትክክለኛ የኢሜይል አድራሻ ያስገቡ።",
    passwordRequired: "የይለፍ ቃልዎን ያስገቡ።",
    mismatch: "የይለፍ ቃሎቹ አይዛመዱም።",
    shortPassword: "ቢያንስ 12 ቁምፊዎችን ይጠቀሙ።",
    longPassword: "ከ128 ቁምፊዎች በላይ አይጠቀሙ።",
    emailUnverified: "ከመግባትዎ በፊት ኢሜይልዎን ያረጋግጡ።",
    verificationUnavailable: "የማረጋገጫ አገናኝ መጠየቅ አልተቻለም።",
    resetUnavailable: "የይለፍ ቃል መቀየሪያ አገናኝ መጠየቅ አልተቻለም።",
    invalidReset: "ይህ የይለፍ ቃል መቀየሪያ አገናኝ ልክ አይደለም ወይም ጊዜው አልፏል።",
    accountConfigure: "ኢሜይሉ ተረጋግጧል፣ ግን መለያው ገና ዝግጁ አይደለም።",
    generic: "ይህን ተግባር ማጠናቀቅ አልተቻለም። እንደገና ይሞክሩ።",
  },
};

function localized(locale: Exclude<AzylGoLocale, "en">, value: Core): AuthR1Messages {
  const base = AUTH_BASE_COPY[locale];
  const flow = AUTH_FLOW_COPY[locale];
  const errors = AUTH_ERROR_COPY[locale];
  return {
    language: { label: value.language, title: value.choose, lead: base.languageLead, choose: value.choose, continue: value.continue },
    intro: {
      "sign-in": { eyebrow: base.intro["sign-in"].eyebrow, title: value.signInTitle, lead: base.intro["sign-in"].lead },
      "sign-up": { eyebrow: base.intro["sign-up"].eyebrow, title: value.signUpTitle, lead: base.intro["sign-up"].lead },
      "forgot-password": base.intro["forgot-password"],
      "reset-password": base.intro["reset-password"],
      "verify-email": base.intro["verify-email"],
    },
    form: {
      email: value.email,
      emailHint: base.form.emailHint,
      password: value.password,
      passwordHint: base.form.passwordHint,
      repeatPassword: value.repeat,
      wait: base.form.wait,
      create: value.create,
      signIn: value.signIn,
      forgotPassword: value.forgot,
      already: base.form.already,
      newAccount: base.form.newAccount,
      register: base.form.register,
      storageNotice: base.form.storageNotice,
      sendReset: value.sendReset,
      backToSignIn: base.form.backToSignIn,
      resetAction: value.resetAction,
      retry: base.form.retry,
      showPassword: flow.form.showPassword,
      hidePassword: flow.form.hidePassword,
      continueWithGoogle: flow.form.continueWithGoogle,
      orUseEmail: flow.form.orUseEmail,
      verificationSentTitle: value.checkEmail,
      verificationSentLead: flow.form.verificationSentLead,
      verificationInboxTip: flow.form.verificationInboxTip,
      resendVerification: flow.form.resendVerification,
      resending: flow.form.resending,
      resent: flow.form.resent,
      changeEmail: flow.form.changeEmail,
      resetSentTitle: value.checkEmail,
      resetSentLead: base.form.resetSentLead,
      resetDoneTitle: base.form.resetDoneTitle,
      resetDoneLead: base.form.resetDoneLead,
      verifiedTitle: value.verified,
      verifiedLead: base.form.verifiedLead,
      invalidLinkTitle: value.invalidLink,
      invalidLinkLead: base.form.invalidLinkLead,
      errors: {
        tooMany: errors.tooMany,
        credentials: errors.credentials,
        registration: errors.registration,
        signInUnavailable: errors.signInUnavailable,
        signUpUnavailable: errors.signUpUnavailable,
        emailRequired: errors.emailRequired,
        emailInvalid: errors.emailInvalid,
        passwordRequired: errors.passwordRequired,
        mismatch: errors.mismatch,
        shortPassword: errors.shortPassword,
        longPassword: errors.longPassword,
        emailUnverified: errors.emailUnverified,
        verificationUnavailable: errors.verificationUnavailable,
        resetUnavailable: errors.resetUnavailable,
        invalidReset: errors.invalidReset,
        accountConfigure: errors.accountConfigure,
        socialUnavailable: flow.socialUnavailable,
        generic: errors.generic,
      },
    },
    email: {
      verificationSubject: value.verificationSubject,
      verificationIntro: value.verificationIntro,
      verificationAction: flow.email.verificationAction,
      verificationExpiry: flow.email.verificationExpiry,
      resetSubject: value.resetSubject,
      resetIntro: value.resetIntro,
      resetAction: flow.email.resetAction,
      resetExpiry: flow.email.resetExpiry,
      ignore: value.ignore,
    },
  };
}

export const authR1LocaleRegistry: Record<AzylGoLocale, AuthR1Messages> = {
  en,
  pl: localized("pl", core.pl),
  uk: localized("uk", core.uk),
  ru: localized("ru", core.ru),
  be: localized("be", core.be),
  fr: localized("fr", core.fr),
  ar: localized("ar", core.ar),
  "fa-AF": localized("fa-AF", core["fa-AF"]),
  "fa-IR": localized("fa-IR", core["fa-IR"]),
  ps: localized("ps", core.ps),
  ur: localized("ur", core.ur),
  so: localized("so", core.so),
  am: localized("am", core.am)
};

export function authR1Messages(locale: AzylGoLocale) {
  return messagesWithEnglishFallback(authR1LocaleRegistry, locale);
}
