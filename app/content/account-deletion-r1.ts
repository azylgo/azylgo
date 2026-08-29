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
    retention: "Access ends immediately after the request is accepted. We begin removing the account and intake data covered by self-service deletion, but we do not currently promise a fixed time for physical deletion from every system.",
    password: "Password or Google account e-mail",
    passwordHint: "Enter your password. If you sign in only with Google, enter the e-mail address of your Google account.",
    cancel: "Cancel",
    confirm: "Permanently delete account",
    deleting: "Deleting account.",
    badPassword: "The password or Google account e-mail is not correct. The account was not deleted.",
    sessionExpired: "Sign in again before deleting the account.",
    scopeUnavailable: "This account has linked work outside the current self-service intake and cannot be deleted here.",
    unavailable: "Deletion has not finished. Access may be paused; try again later.",
  },
  pl: {
    lead: "Ta operacja trwale usuwa konto AzylGo, odpowiedzi z formularza i przesłane dokumenty.",
    retention: "Dostęp kończy się natychmiast po przyjęciu żądania. Rozpoczynamy usuwanie danych konta i formularza objętych samoobsługą, ale obecnie nie gwarantujemy stałego terminu ich fizycznego usunięcia ze wszystkich systemów.",
    password: "Hasło lub e-mail konta Google",
    passwordHint: "Wpisz hasło. Jeśli logujesz się wyłącznie przez Google, wpisz adres e-mail swojego konta Google.",
    cancel: "Anuluj",
    confirm: "Usuń konto na stałe",
    deleting: "Usuwanie konta.",
    badPassword: "Hasło lub e-mail konta Google jest nieprawidłowy. Konto nie zostało usunięte.",
    sessionExpired: "Zaloguj się ponownie przed usunięciem konta.",
    scopeUnavailable: "To konto ma powiązaną pracę poza bieżącym formularzem samoobsługowym i nie można go usunąć tutaj.",
    unavailable: "Usuwanie nie zostało zakończone. Dostęp może być wstrzymany; spróbuj ponownie później.",
  },
  uk: {
    lead: "Ця дія назавжди видалить ваш обліковий запис AzylGo, відповіді в анкеті та завантажені документи.",
    retention: "Доступ припиняється одразу після прийняття запиту. Ми починаємо видаляти дані облікового запису та анкети, охоплені самостійним видаленням, але наразі не гарантуємо фіксований строк їх фізичного видалення з усіх систем.",
    password: "Пароль або e-mail облікового запису Google",
    passwordHint: "Введіть пароль. Якщо ви входите лише через Google, введіть e-mail свого облікового запису Google.",
    cancel: "Скасувати",
    confirm: "Назавжди видалити обліковий запис",
    deleting: "Обліковий запис видаляється.",
    badPassword: "Пароль або e-mail облікового запису Google неправильний. Обліковий запис не видалено.",
    sessionExpired: "Увійдіть знову перед видаленням облікового запису.",
    scopeUnavailable: "Цей обліковий запис пов’язаний з роботою поза поточною самостійною анкетою, тому його не можна видалити тут.",
    unavailable: "Видалення ще не завершено. Доступ може бути призупинено; спробуйте пізніше.",
  },
});
Object.assign(verifiedAccountDeletionMessages, {
  ru: {
    lead: "Это действие навсегда удалит вашу учётную запись AzylGo, ответы анкеты и загруженные документы.",
    retention: "Доступ прекращается сразу после принятия запроса. Мы начинаем удалять данные аккаунта и анкеты, охваченные самообслуживанием, но сейчас не гарантируем фиксированный срок их физического удаления из всех систем.",
    password: "Пароль или e-mail аккаунта Google",
    passwordHint: "Введите пароль. Если вы входите только через Google, введите e-mail своего аккаунта Google.",
    cancel: "Отмена",
    confirm: "Навсегда удалить учётную запись",
    deleting: "Учётная запись удаляется.",
    badPassword: "Пароль или e-mail аккаунта Google неверен. Учётная запись не удалена.",
    sessionExpired: "Войдите снова перед удалением учётной записи.",
    scopeUnavailable: "Эта учётная запись связана с работой вне текущей самостоятельной анкеты, поэтому её нельзя удалить здесь.",
    unavailable: "Удаление ещё не завершено. Доступ может быть приостановлен; попробуйте позже.",
  },
  be: {
    lead: "Гэта дзеянне назаўсёды выдаліць ваш уліковы запіс AzylGo, адказы анкеты і загружаныя дакументы.",
    retention: "Доступ спыняецца адразу пасля прыняцця запыту. Мы пачынаем выдаляць даныя акаўнта і анкеты, ахопленыя самастойным выдаленнем, але пакуль не гарантуем фіксаваны тэрмін іх фізічнага выдалення з усіх сістэм.",
    password: "Пароль або e-mail акаўнта Google",
    passwordHint: "Увядзіце пароль. Калі вы ўваходзіце толькі праз Google, увядзіце e-mail свайго акаўнта Google.",
    cancel: "Скасаваць",
    confirm: "Назаўсёды выдаліць уліковы запіс",
    deleting: "Уліковы запіс выдаляецца.",
    badPassword: "Пароль або e-mail акаўнта Google няправільны. Уліковы запіс не выдалены.",
    sessionExpired: "Увайдзіце зноў перад выдаленнем уліковага запісу.",
    scopeUnavailable: "Гэты ўліковы запіс звязаны з працай па-за бягучай самастойнай анкетай, таму яго нельга выдаліць тут.",
    unavailable: "Выдаленне яшчэ не завершана. Доступ можа быць прыпынены; паспрабуйце пазней.",
  },
  fr: {
    lead: "Cette action supprime définitivement votre compte AzylGo, vos réponses au formulaire et les documents téléversés.",
    retention: "L’accès prend fin dès l’acceptation de la demande. Nous commençons à supprimer les données du compte et du formulaire couvertes par la suppression en libre-service, mais nous ne garantissons actuellement aucun délai fixe pour leur suppression physique de tous les systèmes.",
    password: "Mot de passe ou e-mail du compte Google",
    passwordHint: "Saisissez votre mot de passe. Si vous vous connectez uniquement avec Google, saisissez l’e-mail de votre compte Google.",
    cancel: "Annuler",
    confirm: "Supprimer définitivement le compte",
    deleting: "Suppression du compte.",
    badPassword: "Le mot de passe ou l’e-mail du compte Google est incorrect. Le compte n’a pas été supprimé.",
    sessionExpired: "Reconnectez-vous avant de supprimer le compte.",
    scopeUnavailable: "Ce compte est lié à un travail hors du formulaire libre-service actuel et ne peut pas être supprimé ici.",
    unavailable: "La suppression n’est pas terminée. L’accès peut être suspendu ; réessayez plus tard.",
  },
});
Object.assign(verifiedAccountDeletionMessages, {
  ar: {
    lead: "سيؤدي هذا الإجراء إلى حذف حساب AzylGo وإجابات النموذج والمستندات المرفوعة نهائيًا.",
    retention: "ينتهي الوصول فور قبول الطلب. نبدأ حذف بيانات الحساب والنموذج التي يشملها الحذف الذاتي، لكننا لا نَعِد حاليًا بمدة ثابتة لحذفها ماديًا من جميع الأنظمة.",
    password: "كلمة المرور أو بريد حساب Google",
    passwordHint: "أدخل كلمة المرور. إذا كنت تسجل الدخول عبر Google فقط، فأدخل بريد حسابك على Google.",
    cancel: "إلغاء",
    confirm: "حذف الحساب نهائيًا",
    deleting: "جارٍ حذف الحساب.",
    badPassword: "كلمة المرور أو بريد حساب Google غير صحيح. لم يُحذف الحساب.",
    sessionExpired: "سجّل الدخول مرة أخرى قبل حذف الحساب.",
    scopeUnavailable: "هذا الحساب مرتبط بعمل خارج النموذج الذاتي الحالي، لذلك لا يمكن حذفه هنا.",
    unavailable: "لم يكتمل الحذف بعد. قد يكون الوصول موقوفًا؛ حاول لاحقًا.",
  },
  "fa-AF": {
    lead: "این کار حساب AzylGo، پاسخ‌های فورم و اسناد بارگذاری‌شدهٔ شما را برای همیشه حذف می‌کند.",
    retention: "دسترسی پس از پذیرش درخواست فوراً پایان می‌یابد. حذف داده‌های حساب و فورم شامل حذف خودخدمتی را آغاز می‌کنیم، اما در حال حاضر زمان ثابتی برای حذف فزیکی آن‌ها از همه سیستم‌ها تضمین نمی‌کنیم.",
    password: "رمز عبور یا ایمیل حساب Google",
    passwordHint: "رمز عبور را وارد کنید. اگر فقط با Google وارد می‌شوید، ایمیل حساب Google خود را وارد کنید.",
    cancel: "لغو",
    confirm: "حذف همیشگی حساب",
    deleting: "حساب در حال حذف است.",
    badPassword: "رمز عبور یا ایمیل حساب Google نادرست است. حساب حذف نشد.",
    sessionExpired: "پیش از حذف حساب دوباره وارد شوید.",
    scopeUnavailable: "این حساب به کاری بیرون از فورم فعلی خودخدمتی پیوند دارد و در اینجا حذف شده نمی‌تواند.",
    unavailable: "حذف هنوز تکمیل نشده است. ممکن است دسترسی متوقف باشد؛ بعداً دوباره کوشش کنید.",
  },
  "fa-IR": {
    lead: "این کار حساب AzylGo، پاسخ‌های فرم و مدارک بارگذاری‌شدهٔ شما را برای همیشه حذف می‌کند.",
    retention: "دسترسی بلافاصله پس از پذیرش درخواست پایان می‌یابد. حذف داده‌های حساب و فرم تحت پوشش حذف خودخدمتی را آغاز می‌کنیم، اما در حال حاضر زمان ثابتی برای حذف فیزیکی آن‌ها از همه سامانه‌ها تضمین نمی‌کنیم.",
    password: "رمز عبور یا ایمیل حساب Google",
    passwordHint: "رمز عبور را وارد کنید. اگر فقط با Google وارد می‌شوید، ایمیل حساب Google خود را وارد کنید.",
    cancel: "لغو",
    confirm: "حذف دائمی حساب",
    deleting: "حساب در حال حذف است.",
    badPassword: "رمز عبور یا ایمیل حساب Google نادرست است. حساب حذف نشد.",
    sessionExpired: "پیش از حذف حساب دوباره وارد شوید.",
    scopeUnavailable: "این حساب به کاری خارج از فرم خودخدمتی فعلی مرتبط است و در اینجا قابل حذف نیست.",
    unavailable: "حذف هنوز کامل نشده است. ممکن است دسترسی متوقف باشد؛ بعداً دوباره تلاش کنید.",
  },
});
Object.assign(verifiedAccountDeletionMessages, {
  ps: {
    lead: "دا کار ستاسو د AzylGo حساب، د فورم ځوابونه او پورته شوي اسناد د تل لپاره ړنګوي.",
    retention: "لاسرسی د غوښتنې له منلو سره سم پای ته رسېږي. موږ د حساب او فورم د هغو معلوماتو ړنګول پیلوو چې ځان‌خدمت ړنګول یې پوښي، خو اوس مهال له ټولو سیسټمونو څخه د هغوی د فزیکي ړنګولو لپاره ټاکلې موده نه تضمینوو.",
    password: "پټنوم یا د Google حساب برېښنالیک",
    passwordHint: "پټنوم ولیکئ. که یوازې د Google له لارې ننوځئ، د خپل Google حساب برېښنالیک ولیکئ.",
    cancel: "لغوه",
    confirm: "حساب د تل لپاره ړنګ کړئ",
    deleting: "حساب ړنګېږي.",
    badPassword: "پټنوم یا د Google حساب برېښنالیک سم نه دی. حساب ونه ړنګول شو.",
    sessionExpired: "د حساب له ړنګولو مخکې بیا ننوځئ.",
    scopeUnavailable: "دا حساب له اوسني ځان‌خدمت فورم څخه بهر له کار سره تړلی دی او دلته نه شي ړنګېدای.",
    unavailable: "ړنګول لا نه دي بشپړ شوي. لاسرسی ښايي ځنډول شوی وي؛ وروسته بیا هڅه وکړئ.",
  },
  ur: {
    lead: "یہ کارروائی آپ کا AzylGo اکاؤنٹ، فارم کے جوابات اور اپ لوڈ شدہ دستاویزات مستقل طور پر حذف کر دے گی۔",
    retention: "درخواست قبول ہوتے ہی رسائی ختم ہو جاتی ہے۔ ہم اکاؤنٹ اور فارم کے اس ڈیٹا کو حذف کرنا شروع کرتے ہیں جس کا خود خدمتی حذف احاطہ کرتا ہے، لیکن فی الحال تمام نظاموں سے اس کے مکمل مادی حذف کے لیے کوئی مقررہ مدت کی ضمانت نہیں دیتے۔",
    password: "پاس ورڈ یا Google اکاؤنٹ ای میل",
    passwordHint: "پاس ورڈ درج کریں۔ اگر صرف Google سے سائن ان کرتے ہیں تو اپنے Google اکاؤنٹ کا ای میل درج کریں۔",
    cancel: "منسوخ",
    confirm: "اکاؤنٹ مستقل طور پر حذف کریں",
    deleting: "اکاؤنٹ حذف ہو رہا ہے۔",
    badPassword: "پاس ورڈ یا Google اکاؤنٹ ای میل درست نہیں۔ اکاؤنٹ حذف نہیں ہوا۔",
    sessionExpired: "اکاؤنٹ حذف کرنے سے پہلے دوبارہ سائن اِن کریں۔",
    scopeUnavailable: "یہ اکاؤنٹ موجودہ سیلف سروس فارم سے باہر کے کام سے منسلک ہے اور یہاں حذف نہیں کیا جا سکتا۔",
    unavailable: "حذف کرنے کا عمل ابھی مکمل نہیں ہوا۔ رسائی رکی ہو سکتی ہے؛ بعد میں دوبارہ کوشش کریں۔",
  },
  so: {
    lead: "Tani waxay si joogto ah u tirtiraysaa akoonkaaga AzylGo, jawaabaha foomka iyo dukumentiyada aad gelisay.",
    retention: "Gelitaanku wuu dhammaanayaa marka codsiga la aqbalo. Waxaan bilaabaynaa tirtiridda xogta akoonka iyo foomka ee tirtiridda iskaa-u-adeeggu daboolayo, laakiin hadda ma ballanqaadno waqti go’an oo xogta jir ahaan looga tirtiro dhammaan nidaamyada.",
    password: "Erayga sirta ama iimaylka akoonka Google",
    passwordHint: "Geli erayga sirta. Haddii aad Google oo keliya ku gasho, geli iimaylka akoonkaaga Google.",
    cancel: "Jooji",
    confirm: "Si joogto ah u tirtir akoonka",
    deleting: "Akoonka waa la tirtirayaa.",
    badPassword: "Erayga sirta ama iimaylka akoonka Google sax ma aha. Akoonka lama tirtirin.",
    sessionExpired: "Mar kale gal ka hor intaadan tirtirin akoonka.",
    scopeUnavailable: "Akoonkan wuxuu ku xiran yahay shaqo ka baxsan foomka iskaa-u-adeegga ee hadda, sidaas darteed halkan lagama tirtiri karo.",
    unavailable: "Tirtiristu weli ma dhammaan. Gelitaanka waa la hakin karaa; mar kale isku day goor dambe.",
  },
  am: {
    lead: "ይህ እርምጃ የAzylGo መለያዎን፣ የቅጹን መልሶች እና የሰቀሏቸውን ሰነዶች ለዘላለም ይሰርዛል።",
    retention: "ጥያቄው ሲቀበል መዳረሻው ወዲያውኑ ይቋረጣል። በራስ-አገዝ ስረዛ የሚሸፈኑትን የመለያና የቅጽ ውሂቦች መሰረዝ እንጀምራለን፣ ነገር ግን ከሁሉም ስርዓቶች በአካል ለመሰረዝ የተወሰነ ጊዜ አሁን ቃል አንገባም።",
    password: "የይለፍ ቃል ወይም የGoogle መለያ ኢሜይል",
    passwordHint: "የይለፍ ቃልዎን ያስገቡ። በGoogle ብቻ ከገቡ የGoogle መለያዎን ኢሜይል ያስገቡ።",
    cancel: "ሰርዝ",
    confirm: "መለያውን ለዘላለም ሰርዝ",
    deleting: "መለያው እየተሰረዘ ነው።",
    badPassword: "የይለፍ ቃሉ ወይም የGoogle መለያ ኢሜይል ትክክል አይደለም። መለያው አልተሰረዘም።",
    sessionExpired: "መለያውን ከመሰረዝዎ በፊት እንደገና ይግቡ።",
    scopeUnavailable: "ይህ መለያ ከአሁኑ የራስ-አገልግሎት ቅጽ ውጭ ካለ ሥራ ጋር የተገናኘ ስለሆነ እዚህ ሊሰረዝ አይችልም።",
    unavailable: "ስረዛው ገና አልተጠናቀቀም። መዳረሻው ሊታገድ ይችላል፤ ቆይተው እንደገና ይሞክሩ።",
  },
});
Object.assign(unverifiedAccountDeletionMessages, {
  en: {
    expiry: "If you do not confirm your e-mail, the account remains unverified. You can delete it here now.",
    open: "Delete this unverified account",
    title: "Delete unverified account",
    lead: "Enter the password used during registration. This is permanent; you can register again later.",
    cancel: "Cancel",
    confirm: "Delete account",
    deleting: "Deleting.",
    failed: "We could not delete the account. Check the e-mail and password, then try again.",
  },
  pl: {
    expiry: "Dopóki nie potwierdzisz adresu e-mail, konto pozostaje niezweryfikowane. Możesz usunąć je tutaj już teraz.",
    open: "Usuń to niezweryfikowane konto",
    title: "Usuń niezweryfikowane konto",
    lead: "Wpisz hasło użyte podczas rejestracji. To działanie jest trwałe; później możesz zarejestrować się ponownie.",
    cancel: "Anuluj",
    confirm: "Usuń konto",
    deleting: "Usuwanie.",
    failed: "Nie udało się usunąć konta. Sprawdź adres e-mail i hasło, a potem spróbuj ponownie.",
  },
  uk: {
    expiry: "Поки ви не підтвердите e-mail, обліковий запис залишається непідтвердженим. Ви можете видалити його тут зараз.",
    open: "Видалити цей непідтверджений обліковий запис",
    title: "Видалити непідтверджений обліковий запис",
    lead: "Введіть пароль, використаний під час реєстрації. Це незворотна дія; пізніше ви зможете зареєструватися знову.",
    cancel: "Скасувати",
    confirm: "Видалити обліковий запис",
    deleting: "Видалення.",
    failed: "Не вдалося видалити обліковий запис. Перевірте e-mail і пароль та спробуйте знову.",
  },
  ru: {
    expiry: "Пока вы не подтвердите e-mail, учётная запись остаётся неподтверждённой. Вы можете удалить её здесь сейчас.",
    open: "Удалить эту неподтверждённую учётную запись",
    title: "Удалить неподтверждённую учётную запись",
    lead: "Введите пароль, использованный при регистрации. Это необратимо; позже вы сможете зарегистрироваться снова.",
    cancel: "Отмена",
    confirm: "Удалить учётную запись",
    deleting: "Удаление.",
    failed: "Не удалось удалить учётную запись. Проверьте e-mail и пароль и попробуйте снова.",
  },
  be: {
    expiry: "Пакуль вы не пацвердзіце e-mail, уліковы запіс застаецца непацверджаным. Вы можаце выдаліць яго тут зараз.",
    open: "Выдаліць гэты непацверджаны ўліковы запіс",
    title: "Выдаліць непацверджаны ўліковы запіс",
    lead: "Увядзіце пароль, выкарыстаны пры рэгістрацыі. Гэта незваротна; пазней вы зможаце зарэгістравацца зноў.",
    cancel: "Скасаваць",
    confirm: "Выдаліць уліковы запіс",
    deleting: "Выдаленне.",
    failed: "Не ўдалося выдаліць уліковы запіс. Праверце e-mail і пароль і паспрабуйце зноў.",
  },
  fr: {
    expiry: "Tant que vous ne confirmez pas l’e-mail, le compte reste non vérifié. Vous pouvez le supprimer ici dès maintenant.",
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
    expiry: "يبقى الحساب غير مؤكد إلى أن تؤكد بريدك الإلكتروني. يمكنك حذفه هنا الآن.",
    open: "حذف هذا الحساب غير المؤكد",
    title: "حذف الحساب غير المؤكد",
    lead: "أدخل كلمة المرور المستخدمة عند التسجيل. هذا الإجراء نهائي؛ ويمكنك التسجيل مرة أخرى لاحقًا.",
    cancel: "إلغاء",
    confirm: "حذف الحساب",
    deleting: "جارٍ الحذف.",
    failed: "تعذر حذف الحساب. تحقق من البريد الإلكتروني وكلمة المرور ثم حاول مرة أخرى.",
  },
  "fa-AF": {
    expiry: "تا زمانی که ایمیل را تأیید نکنید، حساب تأییدنشده می‌ماند. می‌توانید همین حالا آن را اینجا حذف کنید.",
    open: "حذف این حساب تأییدنشده",
    title: "حذف حساب تأییدنشده",
    lead: "رمزی را که هنگام ثبت‌نام استفاده کردید وارد کنید. این کار همیشگی است؛ بعداً می‌توانید دوباره ثبت‌نام کنید.",
    cancel: "لغو",
    confirm: "حذف حساب",
    deleting: "در حال حذف.",
    failed: "حساب حذف نشد. ایمیل و رمز را بررسی کنید و دوباره کوشش کنید.",
  },
  "fa-IR": {
    expiry: "تا زمانی که ایمیل را تأیید نکنید، حساب تأییدنشده می‌ماند. می‌توانید همین حالا آن را اینجا حذف کنید.",
    open: "حذف این حساب تأییدنشده",
    title: "حذف حساب تأییدنشده",
    lead: "رمزی را که هنگام ثبت‌نام استفاده کردید وارد کنید. این کار دائمی است؛ بعداً می‌توانید دوباره ثبت‌نام کنید.",
    cancel: "لغو",
    confirm: "حذف حساب",
    deleting: "در حال حذف.",
    failed: "حساب حذف نشد. ایمیل و رمز عبور را بررسی کنید و دوباره تلاش کنید.",
  },
  ps: {
    expiry: "تر څو چې برېښنالیک تایید نه کړئ، حساب ناتایید شوی پاتې کېږي. تاسو یې همدا اوس دلته ړنګولی شئ.",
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
    expiry: "جب تک آپ ای میل کی تصدیق نہیں کرتے، اکاؤنٹ غیر تصدیق شدہ رہتا ہے۔ آپ اسے ابھی یہاں حذف کر سکتے ہیں۔",
    open: "یہ غیر تصدیق شدہ اکاؤنٹ حذف کریں",
    title: "غیر تصدیق شدہ اکاؤنٹ حذف کریں",
    lead: "رجسٹریشن کے وقت استعمال کیا گیا پاس ورڈ درج کریں۔ یہ عمل مستقل ہے؛ آپ بعد میں دوبارہ رجسٹر کر سکتے ہیں۔",
    cancel: "منسوخ کریں",
    confirm: "اکاؤنٹ حذف کریں",
    deleting: "حذف کیا جا رہا ہے۔",
    failed: "اکاؤنٹ حذف نہیں ہو سکا۔ ای میل اور پاس ورڈ چیک کریں، پھر دوبارہ کوشش کریں۔",
  },
  so: {
    expiry: "Ilaa aad xaqiijiso iimaylka, akoonku wuxuu ahaanayaa mid aan la xaqiijin. Hadda ayaad halkan ka tirtiri kartaa.",
    open: "Tirtir akoonkan aan la xaqiijin",
    title: "Tirtir akoon aan la xaqiijin",
    lead: "Geli erayga sirta ee aad adeegsatay markii aad isdiiwaangelisay. Tani waa joogto; mar dambe waad isdiiwaangelin kartaa.",
    cancel: "Jooji",
    confirm: "Tirtir akoonka",
    deleting: "Waa la tirtirayaa.",
    failed: "Akoonka lama tirtiri karin. Hubi e-mailka iyo erayga sirta, dabadeed mar kale isku day.",
  },
  am: {
    expiry: "ኢሜይልዎን እስኪያረጋግጡ ድረስ መለያው ያልተረጋገጠ ሆኖ ይቆያል። አሁን እዚህ ሊሰርዙት ይችላሉ።",
    open: "ይህን ያልተረጋገጠ መለያ ሰርዝ",
    title: "ያልተረጋገጠ መለያ ሰርዝ",
    lead: "በምዝገባ ጊዜ የተጠቀሙበትን የይለፍ ቃል ያስገቡ። ይህ ዘላቂ ነው፤ በኋላ እንደገና መመዝገብ ይችላሉ።",
    cancel: "ይቅር",
    confirm: "መለያውን ሰርዝ",
    deleting: "በመሰረዝ ላይ ነው።",
    failed: "መለያውን መሰረዝ አልተቻለም። ኢሜይሉንና የይለፍ ቃሉን ያረጋግጡ፣ ከዚያ እንደገና ይሞክሩ።",
  },
});
