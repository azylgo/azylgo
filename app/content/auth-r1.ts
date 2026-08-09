import type { AzylGoLocale } from "../../lib/azylgo-locale";

export type AuthR1Mode = "sign-in" | "sign-up" | "forgot-password" | "reset-password" | "verify-email";
type Intro = { eyebrow: string; title: string; lead: string };
export type AuthR1Messages = {
  language: { label: string; title: string; lead: string; choose: string; continue: string };
  intro: Record<AuthR1Mode, Intro>;
  form: {
    email: string; emailHint: string; password: string; passwordHint: string; repeatPassword: string;
    wait: string; create: string; signIn: string; forgotPassword: string; already: string; newAccount: string; register: string;
    storageNotice: string; sendReset: string; backToSignIn: string; resetAction: string; retry: string;
    verificationSentTitle: string; verificationSentLead: string; resendVerification: string; resending: string; resent: string; changeEmail: string;
    resetSentTitle: string; resetSentLead: string; resetDoneTitle: string; resetDoneLead: string;
    verifiedTitle: string; verifiedLead: string; invalidLinkTitle: string; invalidLinkLead: string;
    errors: {
      tooMany: string; credentials: string; registration: string; signInUnavailable: string; signUpUnavailable: string;
      emailRequired: string; emailInvalid: string; passwordRequired: string; mismatch: string; shortPassword: string; longPassword: string;
      emailUnverified: string; verificationUnavailable: string; resetUnavailable: string; invalidReset: string; accountConfigure: string; generic: string;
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
    verificationSentTitle: "Check your e-mail", verificationSentLead: "We sent a verification link if this address can be registered. Open it within 24 hours.", resendVerification: "Send the link again", resending: "Sending…", resent: "A new link was requested.", changeEmail: "Use another e-mail",
    resetSentTitle: "Check your e-mail", resetSentLead: "If an account exists for this address, a reset link was sent. It is valid for 30 minutes.", resetDoneTitle: "Password changed", resetDoneLead: "All previous sessions have been signed out. You can now sign in with the new password.",
    verifiedTitle: "E-mail verified", verifiedLead: "We are preparing your secure account.", invalidLinkTitle: "This link cannot be used", invalidLinkLead: "It may be invalid, expired or already used. Request a new link.",
    errors: {
      tooMany: "Too many attempts. Try again in about {minutes} minute(s).", credentials: "We could not sign you in. Check the e-mail and password.", registration: "We could not create the account. Check the fields and try again.", signInUnavailable: "Sign-in is temporarily unavailable. Your entries remain in the form.", signUpUnavailable: "Registration is temporarily unavailable. Your entries remain in the form.",
      emailRequired: "Enter your e-mail.", emailInvalid: "Enter a valid e-mail address.", passwordRequired: "Enter your password.", mismatch: "The passwords do not match.", shortPassword: "Use at least 12 characters.", longPassword: "Use no more than 128 characters.", emailUnverified: "Verify your e-mail before signing in.", verificationUnavailable: "We could not request a verification link.", resetUnavailable: "We could not request a reset link.", invalidReset: "This reset link is invalid or expired.", accountConfigure: "Your e-mail is verified, but the account could not be prepared yet.", generic: "We could not complete this action. Try again.",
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

const FORM_OVERRIDES: Partial<Record<Exclude<AzylGoLocale, "en">, Partial<AuthR1Messages["form"]>>> = {
  pl: {
    emailHint: "Wpisz adres e-mail, kt\u00f3rego chcesz u\u017cywa\u0107 w AzylGo.",
    passwordHint: "12\u2013128 znak\u00f3w. Mo\u017cesz u\u017cy\u0107 \u0142atwej do zapami\u0119tania frazy.",
    wait: "Prosz\u0119 czeka\u0107\u2026",
    already: "Masz ju\u017c konto?",
    newAccount: "Nie masz jeszcze konta?",
    register: "Utw\u00f3rz konto",
    backToSignIn: "Wr\u00f3\u0107 do logowania",
    retry: "Spr\u00f3buj ponownie",
    verificationSentLead: "Wys\u0142ali\u015bmy link potwierdzaj\u0105cy. Otw\u00f3rz go w ci\u0105gu 24 godzin.",
    resendVerification: "Wy\u015blij link ponownie",
    resending: "Wysy\u0142anie\u2026",
    resent: "Nowy link zosta\u0142 wys\u0142any.",
    changeEmail: "U\u017cyj innego e-maila",
    resetSentLead: "Je\u015bli konto istnieje, wys\u0142ali\u015bmy link wa\u017cny przez 30 minut.",
    resetDoneTitle: "Has\u0142o zmienione",
    resetDoneLead: "Mo\u017cesz teraz zalogowa\u0107 si\u0119 nowym has\u0142em.",
    invalidLinkLead: "Link jest nieprawid\u0142owy, wygas\u0142 albo zosta\u0142 ju\u017c u\u017cyty.",
  },
  be: {
    emailHint: "\u0423\u0432\u044f\u0434\u0437\u0456\u0446\u0435 \u0430\u0434\u0440\u0430\u0441 e-mail \u0434\u043b\u044f \u0432\u0430\u0448\u0430\u0433\u0430 \u0430\u043a\u0430\u045e\u043d\u0442\u0430.",
    passwordHint: "12\u2013128 \u0441\u0456\u043c\u0432\u0430\u043b\u0430\u045e. \u041c\u043e\u0436\u043d\u0430 \u0432\u044b\u043a\u0430\u0440\u044b\u0441\u0442\u0430\u0446\u044c \u0444\u0440\u0430\u0437\u0443, \u044f\u043a\u0443\u044e \u043b\u0451\u0433\u043a\u0430 \u0437\u0430\u043f\u043e\u043c\u043d\u0456\u0446\u044c.",
    wait: "\u041a\u0430\u043b\u0456 \u043b\u0430\u0441\u043a\u0430, \u043f\u0430\u0447\u0430\u043a\u0430\u0439\u0446\u0435\u2026",
    already: "\u0423\u0436\u043e \u043c\u0430\u0435\u0446\u0435 \u0430\u043a\u0430\u045e\u043d\u0442?",
    newAccount: "\u042f\u0448\u0447\u044d \u043d\u044f\u043c\u0430 \u0430\u043a\u0430\u045e\u043d\u0442\u0430?",
    register: "\u0421\u0442\u0432\u0430\u0440\u044b\u0446\u044c \u0430\u043a\u0430\u045e\u043d\u0442",
    backToSignIn: "\u0412\u044f\u0440\u043d\u0443\u0446\u0446\u0430 \u0434\u0430 \u045e\u0432\u0430\u0445\u043e\u0434\u0443",
    retry: "\u041f\u0430\u0441\u043f\u0440\u0430\u0431\u0430\u0432\u0430\u0446\u044c \u0437\u043d\u043e\u045e",
    verificationSentLead: "\u041c\u044b \u0434\u0430\u0441\u043b\u0430\u043b\u0456 \u0441\u043f\u0430\u0441\u044b\u043b\u043a\u0443 \u0434\u043b\u044f \u043f\u0430\u0446\u0432\u044f\u0440\u0434\u0436\u044d\u043d\u043d\u044f. \u0410\u0434\u043a\u0440\u044b\u0439\u0446\u0435 \u044f\u0435 \u0446\u044f\u0433\u0430\u043c 24 \u0433\u0430\u0434\u0437\u0456\u043d.",
    resendVerification: "\u0414\u0430\u0441\u043b\u0430\u0446\u044c \u0441\u043f\u0430\u0441\u044b\u043b\u043a\u0443 \u0437\u043d\u043e\u045e",
    resending: "\u0410\u0434\u043f\u0440\u0430\u045e\u043a\u0430\u2026",
    resent: "\u041d\u043e\u0432\u0430\u044f \u0441\u043f\u0430\u0441\u044b\u043b\u043a\u0430 \u0430\u0434\u043f\u0440\u0430\u045e\u043b\u0435\u043d\u0430.",
    changeEmail: "\u0412\u044b\u043a\u0430\u0440\u044b\u0441\u0442\u0430\u0446\u044c \u0456\u043d\u0448\u044b e-mail",
    resetSentLead: "\u041a\u0430\u043b\u0456 \u0430\u043a\u0430\u045e\u043d\u0442 \u0456\u0441\u043d\u0443\u0435, \u043c\u044b \u0434\u0430\u0441\u043b\u0430\u043b\u0456 \u0441\u043f\u0430\u0441\u044b\u043b\u043a\u0443, \u0441\u0430\u043f\u0440\u0430\u045e\u0434\u043d\u0443\u044e 30 \u0445\u0432\u0456\u043b\u0456\u043d.",
    resetDoneTitle: "\u041f\u0430\u0440\u043e\u043b\u044c \u0437\u043c\u0435\u043d\u0435\u043d\u044b",
    resetDoneLead: "\u0426\u044f\u043f\u0435\u0440 \u043c\u043e\u0436\u043d\u0430 \u045e\u0432\u0430\u0439\u0441\u0446\u0456 \u0437 \u043d\u043e\u0432\u044b\u043c \u043f\u0430\u0440\u043e\u043b\u0435\u043c.",
    invalidLinkLead: "\u0421\u043f\u0430\u0441\u044b\u043b\u043a\u0430 \u043f\u0430\u043c\u044b\u043b\u043a\u043e\u0432\u0430\u044f, \u043f\u0440\u0430\u0442\u044d\u0440\u043c\u0456\u043d\u0430\u0432\u0430\u043d\u0430\u044f \u0430\u0431\u043e \u045e\u0436\u043e \u0432\u044b\u043a\u0430\u0440\u044b\u0441\u0442\u0430\u043d\u0430\u044f.",
  },
};

function localized(locale: Exclude<AzylGoLocale, "en">, value: Core): AuthR1Messages {
  return {
    ...en,
    language: { ...en.language, label: value.language, title: value.choose, choose: value.choose, continue: value.continue },
    intro: {
      ...en.intro,
      "sign-in": { ...en.intro["sign-in"], title: value.signInTitle },
      "sign-up": { ...en.intro["sign-up"], title: value.signUpTitle },
    },
    form: {
      ...en.form,
      email: value.email,
      password: value.password,
      repeatPassword: value.repeat,
      create: value.create,
      signIn: value.signIn,
      forgotPassword: value.forgot,
      sendReset: value.sendReset,
      resetAction: value.resetAction,
      verificationSentTitle: value.checkEmail,
      resetSentTitle: value.checkEmail,
      verifiedTitle: value.verified,
      invalidLinkTitle: value.invalidLink,
      ...(FORM_OVERRIDES[locale] ?? {}),
    },
    email: {
      ...en.email,
      verificationSubject: value.verificationSubject,
      verificationIntro: value.verificationIntro,
      resetSubject: value.resetSubject,
      resetIntro: value.resetIntro,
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
  return authR1LocaleRegistry[locale];
}
