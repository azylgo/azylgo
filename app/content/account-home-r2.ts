import type { AzylGoLocale } from "../../lib/azylgo-locale";

export type AccountHomeR2Messages = {
  backHome: string;
  eyebrow: string;
  title: string;
  lead: string;
  primaryUpload: string;
  primaryContinue: string;
  primaryOpen: string;
  summaryEyebrow: string;
  unknownTitle: string;
  unknownLead: string;
  knownTitle: string;
  knownLead: string;
  situationTitle: string;
  notStarted: string;
  inProgress: string;
  completed: string;
  stageLabel: string;
  unknownStage: string;
  later: string;
  privacy: string;
  submissionLocked: string;
};

export const accountHomeR2LocaleRegistry = {
  pl: {
    backHome: "Wróć do konta", eyebrow: "TWOJE KONTO", title: "Wszystko w jednym miejscu.",
    lead: "Dodaj dokumenty od razu albo uzupełnij sytuację później. Nie musisz kończyć wszystkiego teraz.",
    primaryUpload: "Dodaj dokumenty", primaryContinue: "Kontynuuj opis sytuacji", primaryOpen: "Otwórz dokumenty",
    summaryEyebrow: "CO WIEMY", unknownTitle: "Etap sprawy nie jest jeszcze znany",
    unknownLead: "Nie pokazujemy statusu, którego nie potwierdził dokument lub urząd.",
    knownTitle: "Mamy część informacji", knownLead: "Pliki są zapisane, ale to nie znaczy, że zostały już sprawdzone.",
    situationTitle: "Twoja sytuacja", notStarted: "Nie rozpoczęto", inProgress: "W trakcie", completed: "Uzupełniono",
    stageLabel: "Etap sprawy", unknownStage: "Jeszcze nieustalony", later: "Możesz wrócić do tego później.",
    privacy: "Pliki pozostają w chronionym koncie. Nie tworzymy danych osobowych, których nam nie podano.",
    submissionLocked: "Najpierw uzupełnij wymagane informacje. Pliki pozostaną zapisane.",
  },
  en: {
    backHome: "Back to account", eyebrow: "YOUR ACCOUNT", title: "Everything in one place.",
    lead: "Add documents now or describe your situation later. You do not have to finish everything today.",
    primaryUpload: "Add documents", primaryContinue: "Continue your situation", primaryOpen: "Open documents",
    summaryEyebrow: "WHAT WE KNOW", unknownTitle: "Your case stage is not known yet",
    unknownLead: "We do not show a status unless a document or authority confirms it.",
    knownTitle: "We know part of the picture", knownLead: "Your files are saved, but that does not mean they have been checked.",
    situationTitle: "Your situation", notStarted: "Not started", inProgress: "In progress", completed: "Completed",
    stageLabel: "Case stage", unknownStage: "Not established yet", later: "You can return to this later.",
    privacy: "Files stay in your protected account. We do not invent personal details you have not provided.",
    submissionLocked: "Complete the required information before sending. Your files will stay saved.",
  },
  uk: {
    backHome: "Назад до кабінету", eyebrow: "ВАШ КАБІНЕТ", title: "Усе в одному місці.",
    lead: "Додайте документи зараз або опишіть ситуацію пізніше. Не потрібно завершувати все сьогодні.",
    primaryUpload: "Додати документи", primaryContinue: "Продовжити опис ситуації", primaryOpen: "Відкрити документи",
    summaryEyebrow: "ЩО МИ ЗНАЄМО", unknownTitle: "Етап вашої справи поки невідомий",
    unknownLead: "Ми не показуємо статус, якщо його не підтверджує документ або орган.",
    knownTitle: "Ми знаємо частину інформації", knownLead: "Файли збережено, але це не означає, що їх уже перевірили.",
    situationTitle: "Ваша ситуація", notStarted: "Не розпочато", inProgress: "У процесі", completed: "Заповнено",
    stageLabel: "Етап справи", unknownStage: "Ще не визначено", later: "Ви можете повернутися до цього пізніше.",
    privacy: "Файли зберігаються у захищеному кабінеті. Ми не вигадуємо персональні дані, яких ви не надали.",
    submissionLocked: "Спочатку заповніть обов’язкові дані. Файли залишаться збереженими.",
  },
  ru: {
    backHome: "Назад в кабинет", eyebrow: "ВАШ КАБИНЕТ", title: "Всё в одном месте.",
    lead: "Добавьте документы сейчас или опишите ситуацию позже. Необязательно заканчивать всё сегодня.",
    primaryUpload: "Добавить документы", primaryContinue: "Продолжить описание ситуации", primaryOpen: "Открыть документы",
    summaryEyebrow: "ЧТО МЫ ЗНАЕМ", unknownTitle: "Этап вашего дела пока неизвестен",
    unknownLead: "Мы не показываем статус, если его не подтвердили документ или ведомство.",
    knownTitle: "Мы знаем часть информации", knownLead: "Файлы сохранены, но это не означает, что их уже проверили.",
    situationTitle: "Ваша ситуация", notStarted: "Не начато", inProgress: "В процессе", completed: "Заполнено",
    stageLabel: "Этап дела", unknownStage: "Пока не определён", later: "К этому можно вернуться позже.",
    privacy: "Файлы хранятся в защищённом кабинете. Мы не придумываем персональные данные, которых вы не сообщали.",
    submissionLocked: "Сначала заполните обязательные данные. Файлы останутся сохранёнными.",
  },
  be: {
    backHome: "Назад у кабінет", eyebrow: "ВАШ КАБІНЕТ", title: "Усё ў адным месцы.",
    lead: "Дадайце дакументы цяпер або апішыце сітуацыю пазней. Не трэба заканчваць усё сёння.",
    primaryUpload: "Дадаць дакументы", primaryContinue: "Працягнуць апісанне сітуацыі", primaryOpen: "Адкрыць дакументы",
    summaryEyebrow: "ШТО МЫ ВЕДАЕМ", unknownTitle: "Этап вашай справы пакуль невядомы",
    unknownLead: "Мы не паказваем статус, калі яго не пацвердзіў дакумент або орган.",
    knownTitle: "Мы ведаем частку інфармацыі", knownLead: "Файлы захаваныя, але гэта не азначае, што іх ужо праверылі.",
    situationTitle: "Ваша сітуацыя", notStarted: "Не пачата", inProgress: "У працэсе", completed: "Запоўнена",
    stageLabel: "Этап справы", unknownStage: "Яшчэ не вызначаны", later: "Да гэтага можна вярнуцца пазней.",
    privacy: "Файлы захоўваюцца ў абароненым кабінеце. Мы не прыдумваем асабістыя даныя, якіх вы не паведамілі.",
    submissionLocked: "Спачатку запоўніце абавязковыя даныя. Файлы застануцца захаванымі.",
  },
  fr: {
    backHome: "Retour au compte", eyebrow: "VOTRE COMPTE", title: "Tout au même endroit.",
    lead: "Ajoutez vos documents maintenant ou décrivez votre situation plus tard. Vous n’avez pas à tout terminer aujourd’hui.",
    primaryUpload: "Ajouter des documents", primaryContinue: "Continuer votre situation", primaryOpen: "Ouvrir les documents",
    summaryEyebrow: "CE QUE NOUS SAVONS", unknownTitle: "L’étape de votre dossier n’est pas encore connue",
    unknownLead: "Nous n’affichons aucun statut sans confirmation d’un document ou d’une autorité.",
    knownTitle: "Nous connaissons une partie de la situation", knownLead: "Vos fichiers sont enregistrés, mais cela ne signifie pas qu’ils ont été vérifiés.",
    situationTitle: "Votre situation", notStarted: "Non commencé", inProgress: "En cours", completed: "Complété",
    stageLabel: "Étape du dossier", unknownStage: "Pas encore établie", later: "Vous pourrez y revenir plus tard.",
    privacy: "Les fichiers restent dans votre compte protégé. Nous n’inventons aucune donnée personnelle non fournie.",
    submissionLocked: "Complétez d’abord les informations requises. Vos fichiers resteront enregistrés.",
  },
  ar: {
    backHome: "العودة إلى الحساب", eyebrow: "حسابك", title: "كل شيء في مكان واحد.",
    lead: "أضف المستندات الآن أو اشرح وضعك لاحقًا. لست مضطرًا لإنهاء كل شيء اليوم.",
    primaryUpload: "إضافة مستندات", primaryContinue: "متابعة وصف وضعك", primaryOpen: "فتح المستندات",
    summaryEyebrow: "ما نعرفه", unknownTitle: "مرحلة قضيتك غير معروفة بعد",
    unknownLead: "لا نعرض حالة ما لم يؤكدها مستند أو جهة رسمية.",
    knownTitle: "نعرف جزءًا من الصورة", knownLead: "تم حفظ ملفاتك، لكن هذا لا يعني أنها فُحصت.",
    situationTitle: "وضعك", notStarted: "لم يبدأ", inProgress: "قيد الإكمال", completed: "مكتمل",
    stageLabel: "مرحلة القضية", unknownStage: "لم تُحدد بعد", later: "يمكنك العودة إلى هذا لاحقًا.",
    privacy: "تبقى الملفات في حسابك المحمي. لا ننشئ بيانات شخصية لم تقدمها.",
    submissionLocked: "أكمل المعلومات المطلوبة قبل الإرسال. ستبقى ملفاتك محفوظة.",
  },
  "fa-AF": {
    backHome: "بازگشت به حساب", eyebrow: "حساب شما", title: "همه چیز در یک جا.",
    lead: "اسناد را اکنون اضافه کنید یا وضعیت خود را بعداً توضیح دهید. لازم نیست امروز همه چیز را تمام کنید.",
    primaryUpload: "افزودن اسناد", primaryContinue: "ادامه توضیح وضعیت", primaryOpen: "باز کردن اسناد",
    summaryEyebrow: "آنچه می‌دانیم", unknownTitle: "مرحله پرونده شما هنوز معلوم نیست",
    unknownLead: "تا زمانی که سند یا اداره‌ای تأیید نکند، وضعیتی نشان نمی‌دهیم.",
    knownTitle: "بخشی از وضعیت را می‌دانیم", knownLead: "فایل‌ها ذخیره شده‌اند، اما این به معنی بررسی شدن آنها نیست.",
    situationTitle: "وضعیت شما", notStarted: "شروع نشده", inProgress: "در حال تکمیل", completed: "تکمیل شده",
    stageLabel: "مرحله پرونده", unknownStage: "هنوز تعیین نشده", later: "بعداً می‌توانید به این بخش برگردید.",
    privacy: "فایل‌ها در حساب محافظت‌شده شما می‌مانند. اطلاعات شخصی ارائه‌نشده را نمی‌سازیم.",
    submissionLocked: "پیش از ارسال، اطلاعات ضروری را تکمیل کنید. فایل‌ها محفوظ می‌مانند.",
  },
  "fa-IR": {
    backHome: "بازگشت به حساب", eyebrow: "حساب شما", title: "همه‌چیز در یک مکان.",
    lead: "مدارک را اکنون اضافه کنید یا وضعیت خود را بعداً توضیح دهید. لازم نیست امروز همه‌چیز را تمام کنید.",
    primaryUpload: "افزودن مدارک", primaryContinue: "ادامه توضیح وضعیت", primaryOpen: "باز کردن مدارک",
    summaryEyebrow: "آنچه می‌دانیم", unknownTitle: "مرحله پرونده شما هنوز مشخص نیست",
    unknownLead: "تا وقتی مدرک یا مرجعی تأیید نکند، وضعیتی نمایش نمی‌دهیم.",
    knownTitle: "بخشی از وضعیت را می‌دانیم", knownLead: "فایل‌ها ذخیره شده‌اند، اما این به معنی بررسی شدن آن‌ها نیست.",
    situationTitle: "وضعیت شما", notStarted: "شروع نشده", inProgress: "در حال تکمیل", completed: "تکمیل شده",
    stageLabel: "مرحله پرونده", unknownStage: "هنوز تعیین نشده", later: "بعداً می‌توانید به این بخش برگردید.",
    privacy: "فایل‌ها در حساب محافظت‌شده شما می‌مانند. اطلاعات شخصی ارائه‌نشده را ایجاد نمی‌کنیم.",
    submissionLocked: "پیش از ارسال، اطلاعات ضروری را تکمیل کنید. فایل‌ها ذخیره می‌مانند.",
  },
  ps: {
    backHome: "حساب ته ستنېدل", eyebrow: "ستاسو حساب", title: "هر څه په یوه ځای کې.",
    lead: "اسناد اوس ورزیات کړئ یا خپل حالت وروسته تشریح کړئ. اړ نه یاست چې نن هر څه بشپړ کړئ.",
    primaryUpload: "اسناد زیاتول", primaryContinue: "د حالت تشریح ته دوام", primaryOpen: "اسناد پرانیستل",
    summaryEyebrow: "موږ څه پوهېږو", unknownTitle: "ستاسو د قضیې پړاو لا نه دی معلوم",
    unknownLead: "تر هغه حالت نه ښیو چې سند یا اداره یې تایید نه کړي.",
    knownTitle: "موږ د حالت یوه برخه پوهېږو", knownLead: "فایلونه خوندي شوي، خو دا د کتلو مانا نه لري.",
    situationTitle: "ستاسو حالت", notStarted: "نه دی پیل شوی", inProgress: "د بشپړېدو په حال کې", completed: "بشپړ شوی",
    stageLabel: "د قضیې پړاو", unknownStage: "لا نه دی ټاکل شوی", later: "وروسته دې برخې ته ستنېدای شئ.",
    privacy: "فایلونه ستاسو په خوندي حساب کې پاتې کېږي. موږ نه‌ورکړل شوي شخصي معلومات نه جوړوو.",
    submissionLocked: "تر لېږلو مخکې اړین معلومات بشپړ کړئ. فایلونه به خوندي پاتې شي.",
  },
  ur: {
    backHome: "اکاؤنٹ پر واپس", eyebrow: "آپ کا اکاؤنٹ", title: "سب کچھ ایک جگہ۔",
    lead: "دستاویزات ابھی شامل کریں یا اپنی صورتحال بعد میں بتائیں۔ آج سب کچھ مکمل کرنا ضروری نہیں۔",
    primaryUpload: "دستاویزات شامل کریں", primaryContinue: "صورتحال کی تفصیل جاری رکھیں", primaryOpen: "دستاویزات کھولیں",
    summaryEyebrow: "ہم کیا جانتے ہیں", unknownTitle: "آپ کے کیس کا مرحلہ ابھی معلوم نہیں",
    unknownLead: "ہم کوئی حیثیت تب تک نہیں دکھاتے جب تک دستاویز یا ادارہ اس کی تصدیق نہ کرے۔",
    knownTitle: "ہم صورتحال کا کچھ حصہ جانتے ہیں", knownLead: "فائلیں محفوظ ہیں، مگر اس کا مطلب یہ نہیں کہ ان کا جائزہ لیا گیا ہے۔",
    situationTitle: "آپ کی صورتحال", notStarted: "شروع نہیں ہوا", inProgress: "جاری", completed: "مکمل",
    stageLabel: "کیس کا مرحلہ", unknownStage: "ابھی طے نہیں", later: "آپ بعد میں یہاں واپس آ سکتے ہیں۔",
    privacy: "فائلیں آپ کے محفوظ اکاؤنٹ میں رہتی ہیں۔ ہم غیر فراہم کردہ ذاتی معلومات نہیں بناتے۔",
    submissionLocked: "بھیجنے سے پہلے ضروری معلومات مکمل کریں۔ فائلیں محفوظ رہیں گی۔",
  },
  so: {
    backHome: "Ku noqo koontada", eyebrow: "KOONTADAADA", title: "Wax walba hal meel.",
    lead: "Dukumentiyada hadda ku dar ama xaaladdaada goor dambe sharax. Ma aha inaad maanta wax walba dhammayso.",
    primaryUpload: "Ku dar dukumentiyo", primaryContinue: "Sii wad xaaladdaada", primaryOpen: "Fur dukumentiyada",
    summaryEyebrow: "WAXA AAN OGNAHAY", unknownTitle: "Marxaladda kiiskaaga weli lama oga",
    unknownLead: "Ma muujinno xaalad aan dukumenti ama hay’ad xaqiijin.",
    knownTitle: "Qayb ka mid ah xaaladda waan ognahay", knownLead: "Faylasha waa la kaydiyey, balse taasi macnaheedu ma aha in la hubiyey.",
    situationTitle: "Xaaladdaada", notStarted: "Lama bilaabin", inProgress: "Socda", completed: "La dhammaystiray",
    stageLabel: "Marxaladda kiiska", unknownStage: "Weli lama go’aamin", later: "Goor dambe ayaad ku soo noqon kartaa.",
    privacy: "Faylasha waxay ku jiraan koontadaada la ilaaliyo. Ma abuurno xog shaqsiyeed aadan bixin.",
    submissionLocked: "Buuxi xogta loo baahan yahay ka hor dirista. Faylasha way kaydsanaanayaan.",
  },
  am: {
    backHome: "ወደ መለያ ተመለስ", eyebrow: "የእርስዎ መለያ", title: "ሁሉም ነገር በአንድ ቦታ።",
    lead: "ሰነዶችን አሁን ያክሉ ወይም ሁኔታዎን በኋላ ይግለጹ። ዛሬ ሁሉንም መጨረስ አያስፈልግዎትም።",
    primaryUpload: "ሰነዶችን ያክሉ", primaryContinue: "ሁኔታዎን መግለጽ ይቀጥሉ", primaryOpen: "ሰነዶችን ይክፈቱ",
    summaryEyebrow: "የምናውቀው", unknownTitle: "የጉዳይዎ ደረጃ ገና አልታወቀም",
    unknownLead: "በሰነድ ወይም በባለሥልጣን ያልተረጋገጠ ሁኔታ አናሳይም።",
    knownTitle: "የሁኔታውን አንድ ክፍል እናውቃለን", knownLead: "ፋይሎቹ ተቀምጠዋል፣ ግን ይህ ተመርምረዋል ማለት አይደለም።",
    situationTitle: "ሁኔታዎ", notStarted: "አልተጀመረም", inProgress: "በሂደት ላይ", completed: "ተጠናቋል",
    stageLabel: "የጉዳዩ ደረጃ", unknownStage: "ገና አልተወሰነም", later: "ወደዚህ በኋላ መመለስ ይችላሉ።",
    privacy: "ፋይሎች በተጠበቀው መለያዎ ውስጥ ይቆያሉ። ያልሰጡትን የግል መረጃ አንፈጥርም።",
    submissionLocked: "ከመላክዎ በፊት አስፈላጊውን መረጃ ይሙሉ። ፋይሎቹ ተቀምጠው ይቆያሉ።",
  },
} satisfies Record<AzylGoLocale, AccountHomeR2Messages>;

const eventHomeMessages = {
  pl: {
    eventEyebrow: "CO SIĘ ZMIENIŁO?",
    eventAction: "Powiedz, co się wydarzyło",
    eventLead: "Napisz, powiedz albo pokaż dokument. Najpierw sprawdzimy, czy dobrze rozumiemy sytuację.",
    activeWorkflows: "Masz rozpoczęte sprawy: {count}. Wrócisz dokładnie do ostatniego pytania.",
    documentsStoredOnly: "Pliki zostają w Twoim koncie. Nic nie jest wysyłane automatycznie.",
  },
  en: {
    eventEyebrow: "WHAT CHANGED?",
    eventAction: "Tell us what happened",
    eventLead: "Type, speak, or show a document. First we will check that we understood the situation.",
    activeWorkflows: "Started matters: {count}. You will return to the exact question you left.",
    documentsStoredOnly: "Files stay in your account. Nothing is sent automatically.",
  },
  ru: {
    eventEyebrow: "ЧТО ИЗМЕНИЛОСЬ?",
    eventAction: "Расскажите, что произошло",
    eventLead: "Напишите, скажите или покажите документ. Сначала мы проверим, правильно ли поняли ситуацию.",
    activeWorkflows: "Начатых дел: {count}. Вы вернётесь к тому же вопросу.",
    documentsStoredOnly: "Файлы остаются в вашем аккаунте. Ничего не отправляется автоматически.",
  },
  uk: {
    eventEyebrow: "ЩО ЗМІНИЛОСЯ?",
    eventAction: "Розкажіть, що сталося",
    eventLead: "Напишіть, скажіть або покажіть документ. Спочатку ми перевіримо, чи правильно зрозуміли ситуацію.",
    activeWorkflows: "Розпочатих справ: {count}. Ви повернетеся до того самого питання.",
    documentsStoredOnly: "Файли залишаються у вашому обліковому записі. Нічого не надсилається автоматично.",
  },
};

export function accountHomeR2Messages(locale: AzylGoLocale) {
  const key = locale === "pl" || locale === "ru" || locale === "uk" || locale === "en" ? locale : "en";
  return { ...accountHomeR2LocaleRegistry[locale], ...eventHomeMessages[key] };
}
