import Link from "next/link";
import type { PortalDashboard, PortalProfile } from "../../db/portal";
import type { V118WorkspaceState } from "../../db/v118";
import type { V118Locale } from "../../lib/v118-locale";
import styles from "./Cabinet.module.css";

const localeNames: Record<V118Locale, string> = { pl: "Polski", ru: "Русский", uk: "Українська", ar: "العربية", fa: "دری / فارسی", ps: "پښتو", ur: "اردو" };

type CabinetCopy = {
  situation: string; greeting: string; overview: string; next: string; nextTitle: string; nextText: string;
  documents: string; documentsText: string; cases: string; urgent: string; noUrgent: string;
  nearest: string; none: string; deadlineNote: string; newLetter: string; travelAction: string; situationAction: string;
  deadlines: string; deadlinesTitle: string; deadlinesIntro: string; noDeadlines: string; noDeadlinesText: string;
  addDocument: string; verified: string; needsCheck: string; travel: string; travelTitle: string; travelIntro: string; openTravel: string;
  profile: string; profileIntro: string; identity: string; birthDate: string; nationality: string; location: string; procedure: string;
  identifier: string; noIdentifier: string; mySituation: string; situationText: string; access: string; accessText: string;
  complete: string; completeText: string; notifications: string; notificationsText: string; language: string; security: string; securityText: string;
  atLiberty: string; detained: string; unknown: string; inProcedure: string; outsideProcedure: string;
};

const copy: Record<V118Locale, CabinetCopy> = {
  pl: {
    situation: "Twoja sytuacja", greeting: "Dzień dobry", overview: "W jednym miejscu widzisz to, co teraz ważne. Nie musisz znać nazw formularzy.",
    next: "Następny krok", nextTitle: "Napisz, co się wydarzyło", nextText: "AzylGo zada tylko potrzebne pytania i przygotuje właściwy wynik.",
    documents: "Dokumenty", documentsText: "Dodaj całe pismo i kopertę.", cases: "Sprawy", urgent: "wymaga szybkiej reakcji", noUrgent: "Brak oznaczonych pilnych spraw",
    nearest: "Najbliższy termin", none: "Brak", deadlineNote: "Pokazujemy konkretną datę tylko, gdy ma źródło.",
    newLetter: "Mam nowe pismo", travelAction: "Muszę dojechać", situationAction: "Zmieniła się moja sytuacja",
    deadlines: "Terminy", deadlinesTitle: "Co i do kiedy", deadlinesIntro: "Data dokumentu nie jest automatycznie datą doręczenia. Niepewne terminy oznaczamy do sprawdzenia.",
    noDeadlines: "Nie ma jeszcze potwierdzonych terminów.", noDeadlinesText: "Dodaj wszystkie strony pisma i kopertę. Jeśli daty odbioru nie da się ustalić, AzylGo zapyta o nią.",
    addDocument: "Dodaj dokument", verified: "Termin sprawdzony", needsCheck: "Wymaga sprawdzenia",
    travel: "Podróż", travelTitle: "Zaplanuj drogę krok po kroku", travelIntro: "Ten sam prosty planer jest dostępny tutaj i publicznie — bez zakładania konta.", openTravel: "Otwórz planer w osobnym oknie",
    profile: "Profil", profileIntro: "Twoje dane, dostęp i ustawienia w jednym miejscu.", identity: "Dane z profilu", birthDate: "Data urodzenia", nationality: "Obywatelstwo", location: "Miejsce pobytu", procedure: "Procedura", identifier: "Identyfikator", noIdentifier: "Brak numeru",
    mySituation: "Moja sytuacja", situationText: "Adres, pobyt, rodzina i etap postępowania", access: "Dostęp do sprawy", accessText: "Pełnomocnik, prawnik i osoby pomagające",
    complete: "Uzupełnij informacje", completeText: "Dodaj to, czego wcześniej nie było", notifications: "Powiadomienia", notificationsText: "Terminy i ważne zmiany bez ujawniania danych w treści",
    language: "Język", security: "Bezpieczeństwo", securityText: "Twoja sesja jest chroniona",
    atLiberty: "Na wolności", detained: "W detencji", unknown: "Nie wiem", inProcedure: "W procedurze", outsideProcedure: "Poza procedurą",
  },
  ru: {
    situation: "Ваша ситуация", greeting: "Здравствуйте", overview: "Здесь только то, что важно сейчас. Вам не нужно знать названия бланков.",
    next: "Следующий шаг", nextTitle: "Расскажите, что произошло", nextText: "AzylGo задаст только нужные вопросы и подготовит подходящий результат.",
    documents: "Документы", documentsText: "Загрузите все страницы письма и конверт.", cases: "Дела", urgent: "требует быстрой реакции", noUrgent: "Срочных дел сейчас нет",
    nearest: "Ближайший срок", none: "Нет", deadlineNote: "Мы показываем точную дату только при наличии источника.",
    newLetter: "Я получил письмо", travelAction: "Мне нужно доехать", situationAction: "Моя ситуация изменилась",
    deadlines: "Сроки", deadlinesTitle: "Что и до какой даты", deadlinesIntro: "Дата документа не всегда является датой получения. Непроверенные сроки отмечены отдельно.",
    noDeadlines: "Подтверждённых сроков пока нет.", noDeadlinesText: "Загрузите все страницы письма и конверт. Если дату получения нельзя определить, AzylGo спросит её.",
    addDocument: "Добавить документ", verified: "Срок проверен", needsCheck: "Нужно проверить",
    travel: "Поездка", travelTitle: "Постройте путь шаг за шагом", travelIntro: "Этот простой планировщик доступен здесь и публично — без регистрации.", openTravel: "Открыть планировщик отдельно",
    profile: "Профиль", profileIntro: "Ваши данные, доступ и настройки в одном месте.", identity: "Данные профиля", birthDate: "Дата рождения", nationality: "Гражданство", location: "Где вы находитесь", procedure: "Процедура", identifier: "Идентификатор", noIdentifier: "Номера нет",
    mySituation: "Моя ситуация", situationText: "Адрес, пребывание, семья и этап процедуры", access: "Доступ к делу", accessText: "Представитель, юрист и помощники",
    complete: "Дополнить информацию", completeText: "Добавьте то, чего раньше не было", notifications: "Уведомления", notificationsText: "Сроки и важные изменения без личных данных в тексте",
    language: "Язык", security: "Безопасность", securityText: "Ваша сессия защищена",
    atLiberty: "На свободе", detained: "В детенции", unknown: "Не знаю", inProcedure: "В процедуре", outsideProcedure: "Вне процедуры",
  },
  uk: {
    situation: "Ваша ситуація", greeting: "Вітаємо", overview: "Тут лише те, що важливо зараз. Вам не потрібно знати назви бланків.",
    next: "Наступний крок", nextTitle: "Розкажіть, що сталося", nextText: "AzylGo поставить лише потрібні запитання та підготує належний результат.",
    documents: "Документи", documentsText: "Додайте всі сторінки листа й конверт.", cases: "Справи", urgent: "потребує швидкої реакції", noUrgent: "Термінових справ немає",
    nearest: "Найближчий строк", none: "Немає", deadlineNote: "Точну дату показуємо лише тоді, коли є джерело.",
    newLetter: "Я отримав лист", travelAction: "Мені треба доїхати", situationAction: "Моя ситуація змінилася",
    deadlines: "Строки", deadlinesTitle: "Що і до якої дати", deadlinesIntro: "Дата документа не завжди є датою отримання. Неперевірені строки позначаємо окремо.",
    noDeadlines: "Підтверджених строків поки немає.", noDeadlinesText: "Додайте всі сторінки листа й конверт. Якщо дату отримання не видно, AzylGo запитає її.",
    addDocument: "Додати документ", verified: "Строк перевірено", needsCheck: "Треба перевірити",
    travel: "Подорож", travelTitle: "Сплануйте шлях крок за кроком", travelIntro: "Цей простий планувальник доступний тут і публічно — без реєстрації.", openTravel: "Відкрити планувальник окремо",
    profile: "Профіль", profileIntro: "Ваші дані, доступ і налаштування в одному місці.", identity: "Дані профілю", birthDate: "Дата народження", nationality: "Громадянство", location: "Місце перебування", procedure: "Процедура", identifier: "Ідентифікатор", noIdentifier: "Номера немає",
    mySituation: "Моя ситуація", situationText: "Адреса, перебування, родина й етап процедури", access: "Доступ до справи", accessText: "Представник, юрист і помічники",
    complete: "Доповнити інформацію", completeText: "Додайте те, чого раніше не було", notifications: "Сповіщення", notificationsText: "Строки й важливі зміни без особистих даних у тексті",
    language: "Мова", security: "Безпека", securityText: "Ваш сеанс захищено",
    atLiberty: "На волі", detained: "У детенції", unknown: "Не знаю", inProcedure: "У процедурі", outsideProcedure: "Поза процедурою",
  },
  ar: {
    situation: "وضعك", greeting: "مرحبًا", overview: "هنا ترى فقط ما هو مهم الآن. لا تحتاج إلى معرفة أسماء النماذج.",
    next: "الخطوة التالية", nextTitle: "أخبرنا بما حدث", nextText: "سيطرح AzylGo الأسئلة الضرورية فقط ويجهز النتيجة المناسبة.",
    documents: "المستندات", documentsText: "أضف جميع صفحات الرسالة والمغلف.", cases: "القضايا", urgent: "تحتاج إلى رد سريع", noUrgent: "لا توجد قضايا عاجلة",
    nearest: "أقرب موعد", none: "لا يوجد", deadlineNote: "نعرض تاريخًا محددًا فقط عندما يكون له مصدر.",
    newLetter: "وصلتني رسالة", travelAction: "أحتاج إلى الوصول", situationAction: "تغير وضعي",
    deadlines: "المواعيد", deadlinesTitle: "ماذا ومتى", deadlinesIntro: "تاريخ المستند ليس دائمًا تاريخ الاستلام. نضع علامة على المواعيد غير المؤكدة.",
    noDeadlines: "لا توجد مواعيد مؤكدة بعد.", noDeadlinesText: "أضف كل صفحات الرسالة والمغلف. إذا تعذر تحديد تاريخ الاستلام فسيسأل عنه AzylGo.",
    addDocument: "إضافة مستند", verified: "تم التحقق من الموعد", needsCheck: "يحتاج إلى تحقق",
    travel: "الرحلة", travelTitle: "خطط لطريقك خطوة بخطوة", travelIntro: "المخطط البسيط نفسه متاح هنا وللجميع من دون إنشاء حساب.", openTravel: "فتح المخطط في نافذة مستقلة",
    profile: "الملف", profileIntro: "بياناتك وصلاحياتك وإعداداتك في مكان واحد.", identity: "بيانات الملف", birthDate: "تاريخ الميلاد", nationality: "الجنسية", location: "مكان الإقامة", procedure: "الإجراء", identifier: "المعرّف", noIdentifier: "لا يوجد رقم",
    mySituation: "وضعي", situationText: "العنوان والإقامة والأسرة ومرحلة الإجراء", access: "الوصول إلى القضية", accessText: "الممثل والمحامي والأشخاص المساعدون",
    complete: "إكمال المعلومات", completeText: "أضف ما لم يكن موجودًا من قبل", notifications: "الإشعارات", notificationsText: "المواعيد والتغييرات المهمة دون بيانات شخصية في النص",
    language: "اللغة", security: "الأمان", securityText: "جلستك محمية",
    atLiberty: "خارج الاحتجاز", detained: "في الاحتجاز", unknown: "لا أعرف", inProcedure: "ضمن الإجراء", outsideProcedure: "خارج الإجراء",
  },
  fa: {
    situation: "وضعیت شما", greeting: "سلام", overview: "اینجا فقط چیزهایی را می‌بینید که اکنون مهم است. لازم نیست نام فورم‌ها را بدانید.",
    next: "گام بعدی", nextTitle: "بگویید چه اتفاقی افتاده", nextText: "AzylGo فقط پرسش‌های لازم را می‌پرسد و نتیجه مناسب را آماده می‌کند.",
    documents: "مدارک", documentsText: "همه صفحه‌های نامه و پاکت را اضافه کنید.", cases: "پرونده‌ها", urgent: "به اقدام سریع نیاز دارد", noUrgent: "پرونده فوری وجود ندارد",
    nearest: "نزدیک‌ترین مهلت", none: "ندارد", deadlineNote: "تاریخ دقیق را فقط وقتی منبع دارد نشان می‌دهیم.",
    newLetter: "نامه تازه دارم", travelAction: "باید به جایی برسم", situationAction: "وضعیتم تغییر کرده",
    deadlines: "مهلت‌ها", deadlinesTitle: "چه کاری تا چه زمانی", deadlinesIntro: "تاریخ مدرک همیشه تاریخ دریافت نیست. مهلت‌های نامطمئن برای بررسی مشخص می‌شوند.",
    noDeadlines: "هنوز مهلت تأییدشده‌ای نیست.", noDeadlinesText: "همه صفحه‌های نامه و پاکت را اضافه کنید. اگر تاریخ دریافت روشن نباشد AzylGo از شما می‌پرسد.",
    addDocument: "افزودن مدرک", verified: "مهلت بررسی شده", needsCheck: "نیاز به بررسی",
    travel: "سفر", travelTitle: "راه را گام‌به‌گام برنامه‌ریزی کنید", travelIntro: "همین برنامه‌ریز ساده اینجا و به‌صورت عمومی بدون حساب در دسترس است.", openTravel: "باز کردن برنامه‌ریز در پنجره جدا",
    profile: "پروفایل", profileIntro: "اطلاعات، دسترسی و تنظیمات شما در یک جا.", identity: "اطلاعات پروفایل", birthDate: "تاریخ تولد", nationality: "تابعیت", location: "محل اقامت", procedure: "روند", identifier: "شناسه", noIdentifier: "شماره‌ای نیست",
    mySituation: "وضعیت من", situationText: "نشانی، اقامت، خانواده و مرحله روند", access: "دسترسی به پرونده", accessText: "نماینده، وکیل و افراد کمک‌کننده",
    complete: "تکمیل اطلاعات", completeText: "چیزهایی را که قبلاً نبود اضافه کنید", notifications: "اعلان‌ها", notificationsText: "مهلت‌ها و تغییرات مهم بدون اطلاعات شخصی در متن",
    language: "زبان", security: "امنیت", securityText: "نشست شما محافظت می‌شود",
    atLiberty: "آزاد", detained: "در بازداشت", unknown: "نمی‌دانم", inProcedure: "در روند", outsideProcedure: "خارج از روند",
  },
  ps: {
    situation: "ستاسو حالت", greeting: "سلام", overview: "دلته یوازې هغه څه وینئ چې اوس مهم دي. د فورمو نومونو ته اړتیا نشته.",
    next: "بل ګام", nextTitle: "ووایاست څه پېښ شوي", nextText: "AzylGo یوازې اړینې پوښتنې کوي او مناسب نتیجه برابروي.",
    documents: "سندونه", documentsText: "د لیک ټولې پاڼې او پاکټ ورزیات کړئ.", cases: "قضیې", urgent: "چټک اقدام غواړي", noUrgent: "بیړنۍ قضیه نشته",
    nearest: "تر ټولو نږدې مهلت", none: "نشته", deadlineNote: "کره نېټه یوازې هغه وخت ښیو چې سرچینه ولري.",
    newLetter: "نوی لیک لرم", travelAction: "باید سفر وکړم", situationAction: "زما حالت بدل شوی",
    deadlines: "مهلتونه", deadlinesTitle: "څه او تر کومې نېټې", deadlinesIntro: "د سند نېټه تل د ترلاسه کولو نېټه نه وي. نا تایید شوي مهلتونه د کتنې لپاره نښه کوو.",
    noDeadlines: "لا تایید شوی مهلت نشته.", noDeadlinesText: "د لیک ټولې پاڼې او پاکټ ورزیات کړئ. که د ترلاسه کولو نېټه روښانه نه وي AzylGo به یې وپوښتي.",
    addDocument: "سند زیات کړئ", verified: "مهلت تایید شوی", needsCheck: "کتنې ته اړتیا لري",
    travel: "سفر", travelTitle: "لار ګام په ګام جوړه کړئ", travelIntro: "همدا ساده پلانر دلته او په عامه توګه بې حسابه شته.", openTravel: "پلانر په جلا کړکۍ کې پرانیزئ",
    profile: "پروفایل", profileIntro: "ستاسو معلومات، لاسرسی او امستنې په یوه ځای کې.", identity: "د پروفایل معلومات", birthDate: "د زېږېدو نېټه", nationality: "تابعیت", location: "د اوسېدو ځای", procedure: "پروسه", identifier: "پېژندپاڼه", noIdentifier: "شمېره نشته",
    mySituation: "زما حالت", situationText: "پته، اوسېدنه، کورنۍ او د پروسې پړاو", access: "قضیې ته لاسرسی", accessText: "استازی، وکیل او مرسته کوونکي",
    complete: "معلومات بشپړ کړئ", completeText: "هغه څه ورزیات کړئ چې مخکې نه وو", notifications: "خبرتیاوې", notificationsText: "مهلتونه او مهم بدلونونه پرته له شخصي معلوماتو",
    language: "ژبه", security: "امنیت", securityText: "ستاسو ناسته خوندي ده",
    atLiberty: "آزاد", detained: "په توقیف کې", unknown: "نه پوهېږم", inProcedure: "په پروسه کې", outsideProcedure: "له پروسې بهر",
  },
  ur: {
    situation: "آپ کی صورتحال", greeting: "السلام علیکم", overview: "یہاں صرف وہی دکھتا ہے جو ابھی اہم ہے۔ آپ کو فارموں کے نام جاننے کی ضرورت نہیں۔",
    next: "اگلا قدم", nextTitle: "بتائیں کیا ہوا", nextText: "AzylGo صرف ضروری سوال پوچھے گا اور مناسب نتیجہ تیار کرے گا۔",
    documents: "دستاویزات", documentsText: "خط کے تمام صفحات اور لفافہ شامل کریں۔", cases: "کیس", urgent: "فوری کارروائی درکار ہے", noUrgent: "کوئی فوری کیس نہیں",
    nearest: "قریب ترین آخری تاریخ", none: "کوئی نہیں", deadlineNote: "ہم مخصوص تاریخ صرف اس وقت دکھاتے ہیں جب اس کا ماخذ ہو۔",
    newLetter: "مجھے نیا خط ملا", travelAction: "مجھے سفر کرنا ہے", situationAction: "میری صورتحال بدل گئی",
    deadlines: "آخری تاریخیں", deadlinesTitle: "کیا اور کب تک", deadlinesIntro: "دستاویز کی تاریخ ہمیشہ وصولی کی تاریخ نہیں ہوتی۔ غیر یقینی تاریخ کو جانچ کے لیے نشان زد کرتے ہیں۔",
    noDeadlines: "ابھی کوئی تصدیق شدہ تاریخ نہیں۔", noDeadlinesText: "خط کے تمام صفحات اور لفافہ شامل کریں۔ اگر وصولی کی تاریخ معلوم نہ ہو تو AzylGo پوچھے گا۔",
    addDocument: "دستاویز شامل کریں", verified: "تاریخ تصدیق شدہ", needsCheck: "جانچ درکار ہے",
    travel: "سفر", travelTitle: "اپنا راستہ قدم بہ قدم بنائیں", travelIntro: "یہی آسان منصوبہ ساز یہاں اور عوامی طور پر بغیر اکاؤنٹ دستیاب ہے۔", openTravel: "منصوبہ ساز الگ ونڈو میں کھولیں",
    profile: "پروفائل", profileIntro: "آپ کی معلومات، رسائی اور ترتیبات ایک جگہ۔", identity: "پروفائل کی معلومات", birthDate: "تاریخ پیدائش", nationality: "شہریت", location: "مقام", procedure: "طریقہ کار", identifier: "شناختی نمبر", noIdentifier: "کوئی نمبر نہیں",
    mySituation: "میری صورتحال", situationText: "پتہ، قیام، خاندان اور طریقہ کار کا مرحلہ", access: "کیس تک رسائی", accessText: "نمائندہ، وکیل اور مددگار",
    complete: "معلومات مکمل کریں", completeText: "جو پہلے موجود نہیں تھا شامل کریں", notifications: "اطلاعات", notificationsText: "ذاتی معلومات ظاہر کیے بغیر تاریخیں اور اہم تبدیلیاں",
    language: "زبان", security: "حفاظت", securityText: "آپ کا سیشن محفوظ ہے",
    atLiberty: "آزاد", detained: "حراست میں", unknown: "معلوم نہیں", inProcedure: "طریقہ کار میں", outsideProcedure: "طریقہ کار سے باہر",
  },
};

function profileFor(dashboard: PortalDashboard, state: V118WorkspaceState) {
  return dashboard.profiles.find((item) => item.id === state.profileId) ?? dashboard.profiles[0];
}

function stateLocale(state: V118WorkspaceState, explicit?: V118Locale): V118Locale {
  return explicit ?? "pl";
}

function formatDate(value: string, locale: V118Locale) {
  const date = new Date(value + (value.length === 10 ? "T12:00:00Z" : ""));
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(date);
}

function locationLabel(profile: PortalProfile | undefined, c: CabinetCopy) {
  if (profile?.currentLocation === "at_liberty") return c.atLiberty;
  if (profile?.currentLocation === "detained") return c.detained;
  return c.unknown;
}

function procedureLabel(profile: PortalProfile | undefined, c: CabinetCopy) {
  if (profile?.protectionStatus === "in_procedure") return c.inProcedure;
  if (profile?.protectionStatus === "not_in_procedure") return c.outsideProcedure;
  return c.unknown;
}

export function CabinetOverview({ dashboard, state, locale: explicitLocale }: { dashboard: PortalDashboard; state: V118WorkspaceState; locale?: V118Locale }) {
  const locale = stateLocale(state, explicitLocale);
  const c = copy[locale];
  const profile = profileFor(dashboard, state);
  const cases = profile?.cases ?? [];
  const urgent = cases.filter((item) => item.priority === "urgent" || item.priority === "critical");
  const nextDeadline = cases.map((item) => item.deadlineDate).filter((value): value is string => Boolean(value)).sort()[0];
  const firstName = state.profileName.trim().split(/\s+/)[0];
  return <section className={styles.surface}>
    <header className={styles.surfaceHeader}><p>{c.situation}</p><h1>{c.greeting}{firstName ? `, ${firstName}` : ""}.</h1><span>{c.overview}</span></header>
    <div className={styles.summaryGrid}>
      <Link href="/konto?view=chat" className={styles.primarySummary}><small>{c.next}</small><strong>{c.nextTitle}</strong><span>{c.nextText}</span></Link>
      <Link href="/konto?view=documents" className={styles.summaryCard}><small>{c.documents}</small><strong>{state.documents.length}</strong><span>{c.documentsText}</span></Link>
      <Link href="/konto?view=cases" className={styles.summaryCard}><small>{c.cases}</small><strong>{cases.length}</strong><span>{urgent.length ? `${urgent.length} ${c.urgent}` : c.noUrgent}</span></Link>
      <Link href="/konto?view=deadlines" className={styles.summaryCard}><small>{c.nearest}</small><strong>{nextDeadline ? formatDate(nextDeadline, locale) : c.none}</strong><span>{c.deadlineNote}</span></Link>
    </div>
    <nav className={styles.quickActions} aria-label={c.next}><Link href="/konto?view=documents">{c.newLetter}</Link><Link href="/konto?view=travel">{c.travelAction}</Link><Link href="/konto/sytuacja">{c.situationAction}</Link></nav>
  </section>;
}

export function CabinetDeadlines({ dashboard, state, locale: explicitLocale }: { dashboard: PortalDashboard; state: V118WorkspaceState; locale?: V118Locale }) {
  const locale = stateLocale(state, explicitLocale);
  const c = copy[locale];
  const profile = profileFor(dashboard, state);
  const cases = (profile?.cases ?? []).filter((item) => item.deadlineDate).sort((a, b) => (a.deadlineDate ?? "").localeCompare(b.deadlineDate ?? ""));
  return <section className={styles.surface}>
    <header className={styles.surfaceHeader}><p>{c.deadlines}</p><h1>{c.deadlinesTitle}</h1><span>{c.deadlinesIntro}</span></header>
    {cases.length === 0 ? <div className={styles.empty}><strong>{c.noDeadlines}</strong><span>{c.noDeadlinesText}</span><Link href="/konto?view=documents">{c.addDocument}</Link></div> : <div className={styles.deadlineList}>{cases.map((item) => <Link href={"/konto/sprawa/" + item.id} key={item.id}><time dateTime={item.deadlineDate ?? undefined}>{formatDate(item.deadlineDate ?? "", locale)}</time><div><strong>{item.title}</strong><span>{item.deadlineStatus === "verified" ? c.verified : c.needsCheck}</span></div></Link>)}</div>}
  </section>;
}

export function CabinetTravel({ locale = "pl" }: { locale?: V118Locale }) {
  const c = copy[locale];
  return <section className={`${styles.surface} ${styles.travelSurface}`}>
    <header className={styles.surfaceHeader}><p>{c.travel}</p><h1>{c.travelTitle}</h1><span>{c.travelIntro}</span></header>
    <div className={styles.travelFrameWrap}><iframe title="AzylGo Podróż" src="https://podroz.azylgo.pl/" sandbox="allow-scripts allow-forms allow-same-origin allow-popups allow-downloads" referrerPolicy="strict-origin-when-cross-origin" loading="lazy" /></div>
    <a className={styles.externalTravel} href="https://podroz.azylgo.pl/" target="_blank" rel="noreferrer">{c.openTravel}</a>
  </section>;
}

export function CabinetProfile({ dashboard, state, locale }: { dashboard: PortalDashboard; state: V118WorkspaceState; locale: V118Locale }) {
  const c = copy[locale];
  const profile = profileFor(dashboard, state);
  const identifier = profile?.identifierValue?.trim()
    ? `${profile.identifierKind}: ${profile.identifierValue}`
    : c.noIdentifier;
  return <section className={styles.surface}>
    <header className={styles.surfaceHeader}><p>{c.profile}</p><h1>{profile?.fullName ?? dashboard.account.displayName}</h1><span>{c.profileIntro}</span></header>
    <section className={styles.profileFacts} aria-label={c.identity}>
      <div><small>{c.birthDate}</small><strong>{profile?.birthDate ? formatDate(profile.birthDate, locale) : c.none}</strong></div>
      <div><small>{c.nationality}</small><strong>{profile?.nationality || c.none}</strong></div>
      <div><small>{c.location}</small><strong>{locationLabel(profile, c)}</strong></div>
      <div><small>{c.procedure}</small><strong>{procedureLabel(profile, c)}</strong></div>
      <div className={styles.profileIdentifier}><small>{c.identifier}</small><strong>{identifier}</strong></div>
    </section>
    <div className={styles.profileGrid}>
      <Link href="/konto/sytuacja"><strong>{c.mySituation}</strong><span>{c.situationText}</span></Link>
      <Link href="/konto/dostep"><strong>{c.access}</strong><span>{c.accessText}</span></Link>
      <Link href="/konto/rekonstrukcja"><strong>{c.complete}</strong><span>{c.completeText}</span></Link>
      <Link href="/konto?view=deadlines"><strong>{c.notifications}</strong><span>{c.notificationsText}</span></Link>
      <div><strong>{c.language}</strong><span>{localeNames[locale]}</span></div>
      <div><strong>{c.security}</strong><span>{c.securityText}</span></div>
    </div>
  </section>;
}
