import type { AzylGoLocale } from "../../lib/azylgo-locale";

export type VerifiedAccountDeletionMessages = {
  lead: string;
  retention: string;
  password: string;
  passwordHint: string;
  cancel: string;
  confirm: string;
  deleting: string;
  badPassword: string;
  sessionExpired: string;
  scopeUnavailable: string;
  unavailable: string;
};

export type UnverifiedAccountDeletionMessages = {
  expiry: string;
  open: string;
  title: string;
  lead: string;
  cancel: string;
  confirm: string;
  deleting: string;
  failed: string;
};

export const verifiedAccountDeletionMessages =
  {} as Record<AzylGoLocale, VerifiedAccountDeletionMessages>;

export const unverifiedAccountDeletionMessages =
  {} as Record<AzylGoLocale, UnverifiedAccountDeletionMessages>;
Object.assign(verifiedAccountDeletionMessages, {
  en: {
    lead: "This permanently deletes your AzylGo account, onboarding answers and uploaded documents.",
    retention: "Access ends immediately. Working copies are purged within 30 days and backups within 90 days where applicable. An identity-free security record is kept for 24 months.",
    password: "Password",
    passwordHint: "If deletion pauses, access may be blocked while the system finishes safely.",
    cancel: "Cancel",
    confirm: "Permanently delete account",
    deleting: "Deleting account.",
    badPassword: "The password is not correct. The account was not deleted.",
    sessionExpired: "Sign in again before deleting the account.",
    scopeUnavailable: "This account has linked work outside the current self-service intake and cannot be deleted here.",
    unavailable: "Deletion has not finished. Access may be paused; try again later.",
  },
  pl: {
    lead: "Ta operacja trwale usuwa konto AzylGo, odpowiedzi z formularza i przesłane dokumenty.",
    retention: "Dostęp kończy się natychmiast. Kopie robocze usuniemy w ciągu 30 dni, a kopie zapasowe w ciągu 90 dni, jeśli mają zastosowanie. Pozbawiony danych identyfikacyjnych zapis bezpieczeństwa przechowujemy przez 24 miesiące.",
    password: "Hasło",
    passwordHint: "Jeśli usuwanie zostanie przerwane, dostęp może być zablokowany do czasu bezpiecznego zakończenia procesu.",
    cancel: "Anuluj",
    confirm: "Usuń konto na stałe",
    deleting: "Usuwanie konta.",
    badPassword: "Hasło jest nieprawidłowe. Konto nie zostało usunięte.",
    sessionExpired: "Zaloguj się ponownie przed usunięciem konta.",
    scopeUnavailable: "To konto ma powiązaną pracę poza bieżącym formularzem samoobsługowym i nie można go usunąć tutaj.",
    unavailable: "Usuwanie nie zostało zakończone. Dostęp może być wstrzymany; spróbuj ponownie później.",
  },
  uk: {
    lead: "Ця дія назавжди видалить ваш обліковий запис AzylGo, відповіді в анкеті та завантажені документи.",
    retention: "Доступ припиняється негайно. Робочі копії видаляються протягом 30 днів, а резервні — протягом 90 днів, якщо це застосовно. Запис без ідентифікаційних даних зберігається 24 місяці.",
    password: "Пароль",
    passwordHint: "Якщо видалення призупиниться, доступ може бути заблоковано до безпечного завершення процесу.",
    cancel: "Скасувати",
    confirm: "Назавжди видалити обліковий запис",
    deleting: "Обліковий запис видаляється.",
    badPassword: "Пароль неправильний. Обліковий запис не видалено.",
    sessionExpired: "Увійдіть знову перед видаленням облікового запису.",
    scopeUnavailable: "Цей обліковий запис пов’язаний з роботою поза поточною самостійною анкетою, тому його не можна видалити тут.",
    unavailable: "Видалення ще не завершено. Доступ може бути призупинено; спробуйте пізніше.",
  },
});
Object.assign(verifiedAccountDeletionMessages, {
  ru: {
    lead: "Это действие навсегда удалит вашу учётную запись AzylGo, ответы анкеты и загруженные документы.",
    retention: "Доступ прекращается сразу. Рабочие копии удаляются в течение 30 дней, а резервные — в течение 90 дней, если применимо. Запись без идентифицирующих данных хранится 24 месяца.",
    password: "Пароль",
    passwordHint: "Если удаление приостановится, доступ может быть заблокирован до безопасного завершения процесса.",
    cancel: "Отмена",
    confirm: "Навсегда удалить учётную запись",
    deleting: "Учётная запись удаляется.",
    badPassword: "Неверный пароль. Учётная запись не удалена.",
    sessionExpired: "Войдите снова перед удалением учётной записи.",
    scopeUnavailable: "Эта учётная запись связана с работой вне текущей самостоятельной анкеты, поэтому её нельзя удалить здесь.",
    unavailable: "Удаление ещё не завершено. Доступ может быть приостановлен; попробуйте позже.",
  },
  be: {
    lead: "Гэта дзеянне назаўсёды выдаліць ваш уліковы запіс AzylGo, адказы анкеты і загружаныя дакументы.",
    retention: "Доступ спыняецца адразу. Рабочыя копіі выдаляюцца цягам 30 дзён, а рэзервовыя — цягам 90 дзён, калі гэта прымяняецца. Запіс без ідэнтыфікацыйных даных захоўваецца 24 месяцы.",
    password: "Пароль",
    passwordHint: "Калі выдаленне прыпыніцца, доступ можа быць заблакаваны да бяспечнага завяршэння працэсу.",
    cancel: "Скасаваць",
    confirm: "Назаўсёды выдаліць уліковы запіс",
    deleting: "Уліковы запіс выдаляецца.",
    badPassword: "Пароль няправільны. Уліковы запіс не выдалены.",
    sessionExpired: "Увайдзіце зноў перад выдаленнем уліковага запісу.",
    scopeUnavailable: "Гэты ўліковы запіс звязаны з працай па-за бягучай самастойнай анкетай, таму яго нельга выдаліць тут.",
    unavailable: "Выдаленне яшчэ не завершана. Доступ можа быць прыпынены; паспрабуйце пазней.",
  },
  fr: {
    lead: "Cette action supprime définitivement votre compte AzylGo, vos réponses au formulaire et les documents téléversés.",
    retention: "L’accès prend fin immédiatement. Les copies de travail sont supprimées sous 30 jours et les sauvegardes sous 90 jours, le cas échéant. Un relevé de sécurité sans données d’identification est conservé pendant 24 mois.",
    password: "Mot de passe",
    passwordHint: "Si la suppression est interrompue, l’accès peut être bloqué jusqu’à la fin sécurisée du processus.",
    cancel: "Annuler",
    confirm: "Supprimer définitivement le compte",
    deleting: "Suppression du compte.",
    badPassword: "Le mot de passe est incorrect. Le compte n’a pas été supprimé.",
    sessionExpired: "Reconnectez-vous avant de supprimer le compte.",
    scopeUnavailable: "Ce compte est lié à un travail hors du formulaire libre-service actuel et ne peut pas être supprimé ici.",
    unavailable: "La suppression n’est pas terminée. L’accès peut être suspendu ; réessayez plus tard.",
  },
});
Object.assign(verifiedAccountDeletionMessages, {
  ar: {
    lead: "سيؤدي هذا الإجراء إلى حذف حساب AzylGo وإجابات النموذج والمستندات المرفوعة نهائيًا.",
    retention: "ينتهي الوصول فورًا. تُحذف النسخ العاملة خلال 30 يومًا والنسخ الاحتياطية خلال 90 يومًا عند انطباق ذلك. يُحتفظ بسجل أمني بلا بيانات تعريفية لمدة 24 شهرًا.",
    password: "كلمة المرور",
    passwordHint: "إذا توقف الحذف مؤقتًا، فقد يُحجب الوصول حتى يكتمل الإجراء بأمان.",
    cancel: "إلغاء",
    confirm: "حذف الحساب نهائيًا",
    deleting: "جارٍ حذف الحساب.",
    badPassword: "كلمة المرور غير صحيحة. لم يُحذف الحساب.",
    sessionExpired: "سجّل الدخول مرة أخرى قبل حذف الحساب.",
    scopeUnavailable: "هذا الحساب مرتبط بعمل خارج النموذج الذاتي الحالي، لذلك لا يمكن حذفه هنا.",
    unavailable: "لم يكتمل الحذف بعد. قد يكون الوصول موقوفًا؛ حاول لاحقًا.",
  },
  "fa-AF": {
    lead: "این کار حساب AzylGo، پاسخ‌های فورم و اسناد بارگذاری‌شدهٔ شما را برای همیشه حذف می‌کند.",
    retention: "دسترسی فوراً پایان می‌یابد. نسخه‌های کاری تا ۳۰ روز و نسخه‌های پشتیبان، در صورت تطبیق، تا ۹۰ روز حذف می‌شوند. یک سابقهٔ امنیتی بدون معلومات هویتی برای ۲۴ ماه نگهداری می‌شود.",
    password: "رمز عبور",
    passwordHint: "اگر حذف متوقف شود، ممکن است دسترسی تا ختم امن روند بسته بماند.",
    cancel: "لغو",
    confirm: "حذف همیشگی حساب",
    deleting: "حساب در حال حذف است.",
    badPassword: "رمز عبور نادرست است. حساب حذف نشد.",
    sessionExpired: "پیش از حذف حساب دوباره وارد شوید.",
    scopeUnavailable: "این حساب به کاری بیرون از فورم فعلی خودخدمتی پیوند دارد و در اینجا حذف شده نمی‌تواند.",
    unavailable: "حذف هنوز تکمیل نشده است. ممکن است دسترسی متوقف باشد؛ بعداً دوباره کوشش کنید.",
  },
  "fa-IR": {
    lead: "این کار حساب AzylGo، پاسخ‌های فرم و مدارک بارگذاری‌شدهٔ شما را برای همیشه حذف می‌کند.",
    retention: "دسترسی فوراً پایان می‌یابد. نسخه‌های کاری ظرف ۳۰ روز و نسخه‌های پشتیبان، در صورت کاربرد، ظرف ۹۰ روز حذف می‌شوند. یک سابقهٔ امنیتی بدون اطلاعات هویتی برای ۲۴ ماه نگهداری می‌شود.",
    password: "رمز عبور",
    passwordHint: "اگر حذف متوقف شود، ممکن است دسترسی تا پایان امن فرایند مسدود بماند.",
    cancel: "لغو",
    confirm: "حذف دائمی حساب",
    deleting: "حساب در حال حذف است.",
    badPassword: "رمز عبور نادرست است. حساب حذف نشد.",
    sessionExpired: "پیش از حذف حساب دوباره وارد شوید.",
    scopeUnavailable: "این حساب به کاری خارج از فرم خودخدمتی فعلی مرتبط است و در اینجا قابل حذف نیست.",
    unavailable: "حذف هنوز کامل نشده است. ممکن است دسترسی متوقف باشد؛ بعداً دوباره تلاش کنید.",
  },
});
Object.assign(verifiedAccountDeletionMessages, {
  ps: {
    lead: "دا کار ستاسو د AzylGo حساب، د فورم ځوابونه او پورته شوي اسناد د تل لپاره ړنګوي.",
    retention: "لاسرسی سمدستي پای ته رسېږي. کاري کاپۍ تر ۳۰ ورځو او بیک‌اپونه، که اړوند وي، تر ۹۰ ورځو ړنګېږي. بې پېژندپاڼې امنیتي ثبت ۲۴ میاشتې ساتل کېږي.",
    password: "پټنوم",
    passwordHint: "که ړنګول ودرېږي، لاسرسی ښايي د خوندي بشپړېدو تر وخته بند وي.",
    cancel: "لغوه",
    confirm: "حساب د تل لپاره ړنګ کړئ",
    deleting: "حساب ړنګېږي.",
    badPassword: "پټنوم سم نه دی. حساب ونه ړنګول شو.",
    sessionExpired: "د حساب له ړنګولو مخکې بیا ننوځئ.",
    scopeUnavailable: "دا حساب له اوسني ځان‌خدمت فورم څخه بهر له کار سره تړلی دی او دلته نه شي ړنګېدای.",
    unavailable: "ړنګول لا نه دي بشپړ شوي. لاسرسی ښايي ځنډول شوی وي؛ وروسته بیا هڅه وکړئ.",
  },
  ur: {
    lead: "یہ کارروائی آپ کا AzylGo اکاؤنٹ، فارم کے جوابات اور اپ لوڈ شدہ دستاویزات مستقل طور پر حذف کر دے گی۔",
    retention: "رسائی فوراً ختم ہو جاتی ہے۔ کام کی نقول 30 دن اور بیک اپ، جہاں لاگو ہوں، 90 دن کے اندر حذف ہوتے ہیں۔ شناختی معلومات کے بغیر سکیورٹی ریکارڈ 24 ماہ رکھا جاتا ہے۔",
    password: "پاس ورڈ",
    passwordHint: "اگر حذف کرنے کا عمل رک جائے تو محفوظ تکمیل تک رسائی بند رہ سکتی ہے۔",
    cancel: "منسوخ",
    confirm: "اکاؤنٹ مستقل طور پر حذف کریں",
    deleting: "اکاؤنٹ حذف ہو رہا ہے۔",
    badPassword: "پاس ورڈ درست نہیں۔ اکاؤنٹ حذف نہیں ہوا۔",
    sessionExpired: "اکاؤنٹ حذف کرنے سے پہلے دوبارہ سائن اِن کریں۔",
    scopeUnavailable: "یہ اکاؤنٹ موجودہ سیلف سروس فارم سے باہر کے کام سے منسلک ہے اور یہاں حذف نہیں کیا جا سکتا۔",
    unavailable: "حذف کرنے کا عمل ابھی مکمل نہیں ہوا۔ رسائی رکی ہو سکتی ہے؛ بعد میں دوبارہ کوشش کریں۔",
  },
  so: {
    lead: "Tani waxay si joogto ah u tirtiraysaa akoonkaaga AzylGo, jawaabaha foomka iyo dukumentiyada aad gelisay.",
    retention: "Gelitaanku isla markiiba wuu dhammaanayaa. Nuqullada shaqada waxaa lagu tirtiraa 30 maalmood gudahood, kaydkana 90 maalmood gudahood marka ay khusayso. Diiwaan amni oo aan aqoonsi lahayn waxaa la hayaa 24 bilood.",
    password: "Erayga sirta",
    passwordHint: "Haddii tirtiristu hakato, gelitaanka waa la xannibi karaa ilaa hawshu si ammaan ah u dhammaato.",
    cancel: "Jooji",
    confirm: "Si joogto ah u tirtir akoonka",
    deleting: "Akoonka waa la tirtirayaa.",
    badPassword: "Erayga sirta ahi sax ma aha. Akoonka lama tirtirin.",
    sessionExpired: "Mar kale gal ka hor intaadan tirtirin akoonka.",
    scopeUnavailable: "Akoonkan wuxuu ku xiran yahay shaqo ka baxsan foomka iskaa-u-adeegga ee hadda, sidaas darteed halkan lagama tirtiri karo.",
    unavailable: "Tirtiristu weli ma dhammaan. Gelitaanka waa la hakin karaa; mar kale isku day goor dambe.",
  },
  am: {
    lead: "ይህ እርምጃ የAzylGo መለያዎን፣ የቅጹን መልሶች እና የሰቀሏቸውን ሰነዶች ለዘላለም ይሰርዛል።",
    retention: "መዳረሻው ወዲያውኑ ይቋረጣል። የሥራ ቅጂዎች በ30 ቀናት ውስጥ፣ ምትኬዎችም ካስፈለገ በ90 ቀናት ውስጥ ይሰረዛሉ። መለያ መረጃ የሌለው የደህንነት መዝገብ ለ24 ወራት ይቀመጣል።",
    password: "የይለፍ ቃል",
    passwordHint: "ስረዛው ከቆመ፣ ሂደቱ በደህና እስኪጠናቀቅ ድረስ መዳረሻው ሊታገድ ይችላል።",
    cancel: "ሰርዝ",
    confirm: "መለያውን ለዘላለም ሰርዝ",
    deleting: "መለያው እየተሰረዘ ነው።",
    badPassword: "የይለፍ ቃሉ ትክክል አይደለም። መለያው አልተሰረዘም።",
    sessionExpired: "መለያውን ከመሰረዝዎ በፊት እንደገና ይግቡ።",
    scopeUnavailable: "ይህ መለያ ከአሁኑ የራስ-አገልግሎት ቅጽ ውጭ ካለ ሥራ ጋር የተገናኘ ስለሆነ እዚህ ሊሰረዝ አይችልም።",
    unavailable: "ስረዛው ገና አልተጠናቀቀም። መዳረሻው ሊታገድ ይችላል፤ ቆይተው እንደገና ይሞክሩ።",
  },
});
Object.assign(unverifiedAccountDeletionMessages, {
  en: {
    expiry: "If you do not confirm your e-mail, this unverified account is deleted automatically after 7 days.",
    open: "Delete this unverified account",
    title: "Delete unverified account",
    lead: "Enter the password used during registration. This is permanent; you can register again later.",
    cancel: "Cancel",
    confirm: "Delete account",
    deleting: "Deleting.",
    failed: "We could not delete the account. Check the e-mail and password, then try again.",
  },
  pl: {
    expiry: "Jeśli nie potwierdzisz adresu e-mail, niezweryfikowane konto zostanie automatycznie usunięte po 7 dniach.",
    open: "Usuń to niezweryfikowane konto",
    title: "Usuń niezweryfikowane konto",
    lead: "Wpisz hasło użyte podczas rejestracji. To działanie jest trwałe; później możesz zarejestrować się ponownie.",
    cancel: "Anuluj",
    confirm: "Usuń konto",
    deleting: "Usuwanie.",
    failed: "Nie udało się usunąć konta. Sprawdź adres e-mail i hasło, a potem spróbuj ponownie.",
  },
  uk: {
    expiry: "Якщо ви не підтвердите e-mail, непідтверджений обліковий запис буде автоматично видалено через 7 днів.",
    open: "Видалити цей непідтверджений обліковий запис",
    title: "Видалити непідтверджений обліковий запис",
    lead: "Введіть пароль, використаний під час реєстрації. Це незворотна дія; пізніше ви зможете зареєструватися знову.",
    cancel: "Скасувати",
    confirm: "Видалити обліковий запис",
    deleting: "Видалення.",
    failed: "Не вдалося видалити обліковий запис. Перевірте e-mail і пароль та спробуйте знову.",
  },
  ru: {
    expiry: "Если вы не подтвердите e-mail, неподтверждённая учётная запись будет автоматически удалена через 7 дней.",
    open: "Удалить эту неподтверждённую учётную запись",
    title: "Удалить неподтверждённую учётную запись",
    lead: "Введите пароль, использованный при регистрации. Это необратимо; позже вы сможете зарегистрироваться снова.",
    cancel: "Отмена",
    confirm: "Удалить учётную запись",
    deleting: "Удаление.",
    failed: "Не удалось удалить учётную запись. Проверьте e-mail и пароль и попробуйте снова.",
  },
  be: {
    expiry: "Калі вы не пацвердзіце e-mail, непацверджаны ўліковы запіс будзе аўтаматычна выдалены праз 7 дзён.",
    open: "Выдаліць гэты непацверджаны ўліковы запіс",
    title: "Выдаліць непацверджаны ўліковы запіс",
    lead: "Увядзіце пароль, выкарыстаны пры рэгістрацыі. Гэта незваротна; пазней вы зможаце зарэгістравацца зноў.",
    cancel: "Скасаваць",
    confirm: "Выдаліць уліковы запіс",
    deleting: "Выдаленне.",
    failed: "Не ўдалося выдаліць уліковы запіс. Праверце e-mail і пароль і паспрабуйце зноў.",
  },
  fr: {
    expiry: "Sans confirmation de l’e-mail, ce compte non vérifié sera supprimé automatiquement après 7 jours.",
    open: "Supprimer ce compte non vérifié",
    title: "Supprimer le compte non vérifié",
    lead: "Saisissez le mot de passe utilisé lors de l’inscription. Cette action est définitive ; vous pourrez vous réinscrire plus tard.",
    cancel: "Annuler",
    confirm: "Supprimer le compte",
    deleting: "Suppression.",
    failed: "Le compte n’a pas pu être supprimé. Vérifiez l’e-mail et le mot de passe, puis réessayez.",
  },
});
Object.assign(unverifiedAccountDeletionMessages, {
  ar: {
    expiry: "إذا لم تؤكد البريد الإلكتروني، فسيُحذف هذا الحساب غير المؤكد تلقائيًا بعد 7 أيام.",
    open: "حذف هذا الحساب غير المؤكد",
    title: "حذف الحساب غير المؤكد",
    lead: "أدخل كلمة المرور المستخدمة عند التسجيل. هذا الإجراء نهائي؛ ويمكنك التسجيل مرة أخرى لاحقًا.",
    cancel: "إلغاء",
    confirm: "حذف الحساب",
    deleting: "جارٍ الحذف.",
    failed: "تعذر حذف الحساب. تحقق من البريد الإلكتروني وكلمة المرور ثم حاول مرة أخرى.",
  },
  "fa-AF": {
    expiry: "اگر ایمیل خود را تأیید نکنید، این حساب تأییدنشده پس از ۷ روز خودکار حذف می‌شود.",
    open: "حذف این حساب تأییدنشده",
    title: "حذف حساب تأییدنشده",
    lead: "رمزی را که هنگام ثبت‌نام استفاده کردید وارد کنید. این کار همیشگی است؛ بعداً می‌توانید دوباره ثبت‌نام کنید.",
    cancel: "لغو",
    confirm: "حذف حساب",
    deleting: "در حال حذف.",
    failed: "حساب حذف نشد. ایمیل و رمز را بررسی کنید و دوباره کوشش کنید.",
  },
  "fa-IR": {
    expiry: "اگر ایمیل خود را تأیید نکنید، این حساب تأییدنشده پس از ۷ روز به‌طور خودکار حذف می‌شود.",
    open: "حذف این حساب تأییدنشده",
    title: "حذف حساب تأییدنشده",
    lead: "رمزی را که هنگام ثبت‌نام استفاده کردید وارد کنید. این کار دائمی است؛ بعداً می‌توانید دوباره ثبت‌نام کنید.",
    cancel: "لغو",
    confirm: "حذف حساب",
    deleting: "در حال حذف.",
    failed: "حساب حذف نشد. ایمیل و رمز عبور را بررسی کنید و دوباره تلاش کنید.",
  },
  ps: {
    expiry: "که خپل برېښنالیک تایید نه کړئ، دا ناتایید شوی حساب به له ۷ ورځو وروسته په اوتومات ډول ړنګ شي.",
    open: "دا ناتایید شوی حساب ړنګ کړئ",
    title: "ناتایید شوی حساب ړنګ کړئ",
    lead: "هغه پټنوم ولیکئ چې د نوم‌لیکنې پر مهال مو کارولی و. دا کار دایمي دی؛ وروسته بیا نوم‌لیکنه کولی شئ.",
    cancel: "لغوه",
    confirm: "حساب ړنګ کړئ",
    deleting: "ړنګېږي.",
    failed: "حساب ړنګ نه شو. برېښنالیک او پټنوم وګورئ او بیا هڅه وکړئ.",
  },
});
Object.assign(unverifiedAccountDeletionMessages, {
  ur: {
    expiry: "اگر آپ ای میل کی تصدیق نہیں کرتے تو یہ غیر تصدیق شدہ اکاؤنٹ 7 دن بعد خودکار طور پر حذف ہو جائے گا۔",
    open: "یہ غیر تصدیق شدہ اکاؤنٹ حذف کریں",
    title: "غیر تصدیق شدہ اکاؤنٹ حذف کریں",
    lead: "رجسٹریشن کے وقت استعمال کیا گیا پاس ورڈ درج کریں۔ یہ عمل مستقل ہے؛ آپ بعد میں دوبارہ رجسٹر کر سکتے ہیں۔",
    cancel: "منسوخ کریں",
    confirm: "اکاؤنٹ حذف کریں",
    deleting: "حذف کیا جا رہا ہے۔",
    failed: "اکاؤنٹ حذف نہیں ہو سکا۔ ای میل اور پاس ورڈ چیک کریں، پھر دوبارہ کوشش کریں۔",
  },
  so: {
    expiry: "Haddii aadan xaqiijin e-mailka, akoonkan aan la xaqiijin si otomaatig ah ayaa loo tirtirayaa 7 maalmood kadib.",
    open: "Tirtir akoonkan aan la xaqiijin",
    title: "Tirtir akoon aan la xaqiijin",
    lead: "Geli erayga sirta ee aad adeegsatay markii aad isdiiwaangelisay. Tani waa joogto; mar dambe waad isdiiwaangelin kartaa.",
    cancel: "Jooji",
    confirm: "Tirtir akoonka",
    deleting: "Waa la tirtirayaa.",
    failed: "Akoonka lama tirtiri karin. Hubi e-mailka iyo erayga sirta, dabadeed mar kale isku day.",
  },
  am: {
    expiry: "ኢሜይልዎን ካላረጋገጡ፣ ይህ ያልተረጋገጠ መለያ ከ7 ቀናት በኋላ በራስ-ሰር ይሰረዛል።",
    open: "ይህን ያልተረጋገጠ መለያ ሰርዝ",
    title: "ያልተረጋገጠ መለያ ሰርዝ",
    lead: "በምዝገባ ጊዜ የተጠቀሙበትን የይለፍ ቃል ያስገቡ። ይህ ዘላቂ ነው፤ በኋላ እንደገና መመዝገብ ይችላሉ።",
    cancel: "ይቅር",
    confirm: "መለያውን ሰርዝ",
    deleting: "በመሰረዝ ላይ ነው።",
    failed: "መለያውን መሰረዝ አልተቻለም። ኢሜይሉንና የይለፍ ቃሉን ያረጋግጡ፣ ከዚያ እንደገና ይሞክሩ።",
  },
});
