import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { messagesWithEnglishFallback } from "../../lib/i18n";
import type {
  PostOnboardingPolicy,
  PostOnboardingPrimaryAction,
  PostOnboardingStateId,
} from "../../lib/post-onboarding-hierarchy";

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

type EventHomeMessages = {
  eventEyebrow: string;
  eventAction: string;
  eventLead: string;
  activeWorkflows: string;
  documentsStoredOnly: string;
};

export const eventHomeMessages = {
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
  be: {
    eventEyebrow: "ШТО ЗМЯНІЛАСЯ?",
    eventAction: "Раскажыце, што адбылося",
    eventLead: "Напішыце, раскажыце або пакажыце дакумент. Спачатку мы праверым, ці правільна зразумелі сітуацыю.",
    activeWorkflows: "Пачатых спраў: {count}. Вы вернецеся да таго самага пытання.",
    documentsStoredOnly: "Файлы застаюцца ў вашым акаўнце. Нічога не дасылаецца аўтаматычна.",
  },
  fr: {
    eventEyebrow: "QU’EST-CE QUI A CHANGÉ ?",
    eventAction: "Dites-nous ce qui s’est passé",
    eventLead: "Écrivez, parlez ou montrez un document. Nous vérifierons d’abord que nous avons bien compris la situation.",
    activeWorkflows: "Dossiers commencés : {count}. Vous reprendrez exactement à la dernière question.",
    documentsStoredOnly: "Les fichiers restent dans votre compte. Rien n’est envoyé automatiquement.",
  },
  ar: {
    eventEyebrow: "ما الذي تغيّر؟",
    eventAction: "أخبرنا بما حدث",
    eventLead: "اكتب أو تحدّث أو اعرض مستندًا. سنتحقق أولًا من أننا فهمنا الوضع بصورة صحيحة.",
    activeWorkflows: "القضايا التي بدأت بها: {count}. ستعود إلى السؤال نفسه الذي توقفت عنده.",
    documentsStoredOnly: "تبقى الملفات في حسابك. لا يُرسل أي شيء تلقائيًا.",
  },
  "fa-AF": {
    eventEyebrow: "چه چیزی تغییر کرده است؟",
    eventAction: "بگویید چه اتفاقی افتاده است",
    eventLead: "بنویسید، بگویید یا یک سند نشان دهید. نخست بررسی می‌کنیم که وضعیت را درست فهمیده باشیم.",
    activeWorkflows: "پرونده‌های آغازشده: {count}. دقیقاً به همان پرسشی برمی‌گردید که رها کرده بودید.",
    documentsStoredOnly: "فایل‌ها در حساب شما می‌ماند. هیچ چیزی خودکار فرستاده نمی‌شود.",
  },
  "fa-IR": {
    eventEyebrow: "چه چیزی تغییر کرده است؟",
    eventAction: "بگویید چه اتفاقی افتاده است",
    eventLead: "بنویسید، صحبت کنید یا یک مدرک نشان دهید. ابتدا بررسی می‌کنیم که موقعیت را درست فهمیده باشیم.",
    activeWorkflows: "پرونده‌های شروع‌شده: {count}. دقیقاً به همان پرسشی برمی‌گردید که رها کرده بودید.",
    documentsStoredOnly: "فایل‌ها در حساب شما می‌مانند. هیچ چیزی به‌طور خودکار ارسال نمی‌شود.",
  },
  ps: {
    eventEyebrow: "څه بدل شوي؟",
    eventAction: "موږ ته ووایئ چې څه پېښ شوي",
    eventLead: "ویې لیکئ، ویې وایئ یا یو سند وښایئ. لومړی ګورو چې وضعیت مو سم درک کړی دی.",
    activeWorkflows: "پیل شوې قضیې: {count}. بېرته هماغې پوښتنې ته ستنېږئ چې پرې مو ایښې وه.",
    documentsStoredOnly: "فایلونه ستاسو په حساب کې پاتې کېږي. هېڅ شی په اوتومات ډول نه لېږل کېږي.",
  },
  ur: {
    eventEyebrow: "کیا بدلا ہے؟",
    eventAction: "بتائیں کیا ہوا",
    eventLead: "لکھیں، بولیں یا کوئی دستاویز دکھائیں۔ پہلے ہم جانچیں گے کہ صورتحال درست سمجھی ہے۔",
    activeWorkflows: "شروع کیے گئے معاملات: {count}۔ آپ اسی سوال پر واپس آئیں گے جہاں رکے تھے۔",
    documentsStoredOnly: "فائلیں آپ کے اکاؤنٹ میں رہتی ہیں۔ کچھ بھی خودکار طور پر نہیں بھیجا جاتا۔",
  },
  so: {
    eventEyebrow: "MAXAA IS BEDDELAY?",
    eventAction: "Noo sheeg waxa dhacay",
    eventLead: "Qor, hadal ama dukumenti na tus. Marka hore waxaan hubinaynaa inaan xaaladda si sax ah u fahannay.",
    activeWorkflows: "Arrimaha la bilaabay: {count}. Waxaad ku noqon doontaa isla su’aashii aad ka tagtay.",
    documentsStoredOnly: "Faylasha waxay ku jiraan akoonkaaga. Waxba si toos ah looma diro.",
  },
  am: {
    eventEyebrow: "ምን ተለወጠ?",
    eventAction: "ምን እንደተከሰተ ይንገሩን",
    eventLead: "ይጻፉ፣ ይናገሩ ወይም ሰነድ ያሳዩን። መጀመሪያ ሁኔታውን በትክክል መረዳታችንን እናረጋግጣለን።",
    activeWorkflows: "የተጀመሩ ጉዳዮች፦ {count}። ባቆሙበት ትክክለኛው ጥያቄ ላይ ይመለሳሉ።",
    documentsStoredOnly: "ፋይሎቹ በመለያዎ ውስጥ ይቆያሉ። ምንም ነገር በራስ-ሰር አይላክም።",
  },
} satisfies Record<AzylGoLocale, EventHomeMessages>;

export function accountHomeR2Messages(locale: AzylGoLocale) {
  return {
    ...messagesWithEnglishFallback(accountHomeR2LocaleRegistry, locale),
    ...eventHomeMessages[locale],
  };
}

type HierarchyStateCopy = Readonly<{
  eyebrow: string;
  title: string;
  lead: string;
  boundary: string;
}>;
type HierarchyMessages = Readonly<{
  states: Readonly<Record<PostOnboardingStateId, HierarchyStateCopy>>;
  actions: Readonly<Record<PostOnboardingPrimaryAction, string>>;
  locationLabel: string;
  procedureLabel: string;
  locationValues: Readonly<Record<PostOnboardingPolicy["location"], string>>;
  procedureValues: Readonly<Record<PostOnboardingPolicy["procedure"], string>>;
}>;

export const postOnboardingHierarchyLocaleRegistry = {
  pl: {
    states: {
      "liberty:yes": {
        eyebrow: "CO ZROBIĆ TERAZ",
        title: "Uporządkuj zmianę w trwającej procedurze",
        lead: "Podałeś, że jesteś na wolności i procedura ochrony trwa. Opisz jedną zmianę, którą chcesz teraz uporządkować.",
        boundary: "To informacja podana przez Ciebie, a nie potwierdzenie etapu ani skutku prawnego.",
      },
      "liberty:no": {
        eyebrow: "WYMAGA SPRAWDZENIA",
        title: "Dodaj dokument, który pomoże ustalić sytuację",
        lead: "Podałeś, że jesteś na wolności i procedura ochrony nie trwa. Najpierw zapisz ostatnie pismo lub decyzję do sprawdzenia.",
        boundary: "Ta odpowiedź nie rozstrzyga Twojego statusu ani prawa pobytu. Skutek prawny musi sprawdzić człowiek.",
      },
      "liberty:unknown": {
        eyebrow: "BRAKUJE POTWIERDZENIA",
        title: "Sprawdź, czy procedura ochrony trwa",
        lead: "Zachowujemy Twoją odpowiedź „Nie wiem”. Dodaj ostatnie pismo lub decyzję, aby można było ustalić dalszy krok.",
        boundary: "Nie zamieniamy braku wiedzy na odpowiedź „nie” i nie zgadujemy statusu prawnego.",
      },
      "detention:yes": {
        eyebrow: "PILNE · DETENCJA",
        title: "Najpierw sprawdź bezpieczeństwo i detencję",
        lead: "Podałeś, że jesteś w detencji i procedura ochrony trwa. Najpierw sprawdź zdrowie, kontakt z prawnikiem i aktualne postanowienie o detencji.",
        boundary: "Detencja i procedura ochrony są odrębne. AzylGo nie ocenia legalności detencji ani etapu procedury.",
      },
      "detention:no": {
        eyebrow: "PILNE · DETENCJA",
        title: "Najpierw sprawdź bezpieczeństwo i detencję",
        lead: "Podałeś, że jesteś w detencji i procedura ochrony nie trwa. Najpierw sprawdź zdrowie, kontakt z prawnikiem i dokumenty dotyczące detencji.",
        boundary: "Ta odpowiedź nie rozstrzyga dostępu do ochrony ani legalności detencji. Potrzebna jest kontrola prawna.",
      },
      "detention:unknown": {
        eyebrow: "PILNE · DETENCJA",
        title: "Najpierw sprawdź bezpieczeństwo i detencję",
        lead: "Podałeś, że jesteś w detencji i nie wiesz, czy procedura ochrony trwa. Najpierw sprawdź zdrowie, kontakt z prawnikiem i dokumenty dotyczące detencji.",
        boundary: "Zachowujemy „Nie wiem”. Nie wyprowadzamy statusu procedury z samej detencji; potrzebna jest kontrola prawna.",
      },
    },
    actions: {
      "open-detention-safety": "Przejdź do pilnej ścieżki detencji",
      "describe-procedure-change": "Powiedz, co się wydarzyło",
      "verify-outside-procedure": "Dodaj dokument do sprawdzenia",
      "verify-unknown-procedure": "Dodaj dokument do sprawdzenia",
      "resume-workflow": "Kontynuuj rozpoczętą sprawę",
    },
    locationLabel: "Miejsce pobytu",
    procedureLabel: "Procedura ochrony",
    locationValues: { liberty: "Na wolności", detention: "W detencji" },
    procedureValues: { yes: "Trwa — według Twojej odpowiedzi", no: "Nie trwa — według Twojej odpowiedzi", unknown: "Nie wiem" },
  },
  en: {
    states: {
      "liberty:yes": {
        eyebrow: "WHAT TO DO NOW",
        title: "Organize a change in your ongoing procedure",
        lead: "You said that you are at liberty and the protection procedure is ongoing. Describe one change you want to organize now.",
        boundary: "This is information you provided, not confirmation of a legal stage or legal effect.",
      },
      "liberty:no": {
        eyebrow: "NEEDS CHECKING",
        title: "Add a document that can clarify the situation",
        lead: "You said that you are at liberty and the protection procedure is not ongoing. First save the latest letter or decision for checking.",
        boundary: "This answer does not decide your status or right to stay. A person must check the legal effect.",
      },
      "liberty:unknown": {
        eyebrow: "NOT YET CONFIRMED",
        title: "Check whether the protection procedure is ongoing",
        lead: "We preserve your “I do not know” answer. Add the latest letter or decision so the next step can be established.",
        boundary: "We do not turn missing knowledge into “no” or guess your legal status.",
      },
      "detention:yes": {
        eyebrow: "URGENT · DETENTION",
        title: "Check safety and detention first",
        lead: "You said that you are detained and the protection procedure is ongoing. First check health, contact with a lawyer, and the latest detention order.",
        boundary: "Detention and the protection procedure are separate. AzylGo does not decide detention lawfulness or the procedure stage.",
      },
      "detention:no": {
        eyebrow: "URGENT · DETENTION",
        title: "Check safety and detention first",
        lead: "You said that you are detained and the protection procedure is not ongoing. First check health, contact with a lawyer, and detention documents.",
        boundary: "This answer does not decide access to protection or detention lawfulness. Legal review is needed.",
      },
      "detention:unknown": {
        eyebrow: "URGENT · DETENTION",
        title: "Check safety and detention first",
        lead: "You said that you are detained and do not know whether the protection procedure is ongoing. First check health, contact with a lawyer, and detention documents.",
        boundary: "We preserve “I do not know”. We do not infer a procedure from detention; legal review is needed.",
      },
    },
    actions: {
      "open-detention-safety": "Open the urgent detention path",
      "describe-procedure-change": "Tell us what happened",
      "verify-outside-procedure": "Add a document for checking",
      "verify-unknown-procedure": "Add a document for checking",
      "resume-workflow": "Continue the started matter",
    },
    locationLabel: "Current location",
    procedureLabel: "Protection procedure",
    locationValues: { liberty: "At liberty", detention: "In detention" },
    procedureValues: { yes: "Ongoing — based on your answer", no: "Not ongoing — based on your answer", unknown: "I do not know" },
  },
  ru: {
    states: {
      "liberty:yes": {
        eyebrow: "ЧТО ДЕЛАТЬ СЕЙЧАС",
        title: "Разберите изменение в текущей процедуре",
        lead: "Вы указали, что находитесь на свободе и процедура защиты продолжается. Опишите одно изменение, которое хотите разобрать сейчас.",
        boundary: "Это сообщённая вами информация, а не подтверждение этапа или правового последствия.",
      },
      "liberty:no": {
        eyebrow: "НУЖНО ПРОВЕРИТЬ",
        title: "Добавьте документ, который поможет уточнить ситуацию",
        lead: "Вы указали, что находитесь на свободе и процедура защиты не продолжается. Сначала сохраните последнее письмо или решение для проверки.",
        boundary: "Этот ответ не определяет ваш статус или право пребывания. Правовые последствия должен проверить человек.",
      },
      "liberty:unknown": {
        eyebrow: "НЕТ ПОДТВЕРЖДЕНИЯ",
        title: "Проверьте, продолжается ли процедура защиты",
        lead: "Мы сохраняем ответ «Не знаю». Добавьте последнее письмо или решение, чтобы можно было определить следующий шаг.",
        boundary: "Мы не заменяем отсутствие сведений ответом «нет» и не угадываем правовой статус.",
      },
      "detention:yes": {
        eyebrow: "СРОЧНО · ДЕТЕНЦИЯ",
        title: "Сначала проверьте безопасность и детенцию",
        lead: "Вы указали, что находитесь в детенции и процедура защиты продолжается. Сначала проверьте здоровье, связь с юристом и последнее постановление о детенции.",
        boundary: "Детенция и процедура защиты независимы. AzylGo не оценивает законность детенции или этап процедуры.",
      },
      "detention:no": {
        eyebrow: "СРОЧНО · ДЕТЕНЦИЯ",
        title: "Сначала проверьте безопасность и детенцию",
        lead: "Вы указали, что находитесь в детенции и процедура защиты не продолжается. Сначала проверьте здоровье, связь с юристом и документы по детенции.",
        boundary: "Этот ответ не определяет доступ к защите или законность детенции. Нужна юридическая проверка.",
      },
      "detention:unknown": {
        eyebrow: "СРОЧНО · ДЕТЕНЦИЯ",
        title: "Сначала проверьте безопасность и детенцию",
        lead: "Вы указали, что находитесь в детенции и не знаете, продолжается ли процедура защиты. Сначала проверьте здоровье, связь с юристом и документы по детенции.",
        boundary: "Мы сохраняем «Не знаю» и не выводим статус процедуры из детенции. Нужна юридическая проверка.",
      },
    },
    actions: {
      "open-detention-safety": "Перейти к срочной ветке детенции",
      "describe-procedure-change": "Рассказать, что произошло",
      "verify-outside-procedure": "Добавить документ для проверки",
      "verify-unknown-procedure": "Добавить документ для проверки",
      "resume-workflow": "Продолжить начатое дело",
    },
    locationLabel: "Место пребывания",
    procedureLabel: "Процедура защиты",
    locationValues: { liberty: "На свободе", detention: "В детенции" },
    procedureValues: { yes: "Продолжается — по вашему ответу", no: "Не продолжается — по вашему ответу", unknown: "Не знаю" },
  },
  uk: {
    states: {
      "liberty:yes": {
        eyebrow: "ЩО РОБИТИ ЗАРАЗ",
        title: "Упорядкуйте зміну в поточній процедурі",
        lead: "Ви вказали, що перебуваєте на волі й процедура захисту триває. Опишіть одну зміну, яку хочете впорядкувати зараз.",
        boundary: "Це повідомлена вами інформація, а не підтвердження етапу або правового наслідку.",
      },
      "liberty:no": {
        eyebrow: "ПОТРІБНА ПЕРЕВІРКА",
        title: "Додайте документ, який допоможе уточнити ситуацію",
        lead: "Ви вказали, що перебуваєте на волі й процедура захисту не триває. Спочатку збережіть останній лист або рішення для перевірки.",
        boundary: "Ця відповідь не визначає ваш статус чи право перебування. Правові наслідки має перевірити людина.",
      },
      "liberty:unknown": {
        eyebrow: "НЕМАЄ ПІДТВЕРДЖЕННЯ",
        title: "Перевірте, чи триває процедура захисту",
        lead: "Ми зберігаємо відповідь «Не знаю». Додайте останній лист або рішення, щоб можна було визначити наступний крок.",
        boundary: "Ми не замінюємо відсутність відомостей відповіддю «ні» й не вгадуємо правовий статус.",
      },
      "detention:yes": {
        eyebrow: "ТЕРМІНОВО · ДЕТЕНЦІЯ",
        title: "Спочатку перевірте безпеку й детенцію",
        lead: "Ви вказали, що перебуваєте в детенції й процедура захисту триває. Спочатку перевірте здоров’я, зв’язок із юристом і останню постанову про детенцію.",
        boundary: "Детенція й процедура захисту незалежні. AzylGo не оцінює законність детенції або етап процедури.",
      },
      "detention:no": {
        eyebrow: "ТЕРМІНОВО · ДЕТЕНЦІЯ",
        title: "Спочатку перевірте безпеку й детенцію",
        lead: "Ви вказали, що перебуваєте в детенції й процедура захисту не триває. Спочатку перевірте здоров’я, зв’язок із юристом і документи щодо детенції.",
        boundary: "Ця відповідь не визначає доступ до захисту або законність детенції. Потрібна юридична перевірка.",
      },
      "detention:unknown": {
        eyebrow: "ТЕРМІНОВО · ДЕТЕНЦІЯ",
        title: "Спочатку перевірте безпеку й детенцію",
        lead: "Ви вказали, що перебуваєте в детенції й не знаєте, чи триває процедура захисту. Спочатку перевірте здоров’я, зв’язок із юристом і документи щодо детенції.",
        boundary: "Ми зберігаємо «Не знаю» й не виводимо статус процедури з детенції. Потрібна юридична перевірка.",
      },
    },
    actions: {
      "open-detention-safety": "Перейти до термінової гілки детенції",
      "describe-procedure-change": "Розповісти, що сталося",
      "verify-outside-procedure": "Додати документ для перевірки",
      "verify-unknown-procedure": "Додати документ для перевірки",
      "resume-workflow": "Продовжити розпочату справу",
    },
    locationLabel: "Місце перебування",
    procedureLabel: "Процедура захисту",
    locationValues: { liberty: "На волі", detention: "У детенції" },
    procedureValues: { yes: "Триває — за вашою відповіддю", no: "Не триває — за вашою відповіддю", unknown: "Не знаю" },
  },
  be: {
    states: {
      "liberty:yes": {
        eyebrow: "ШТО РАБІЦЬ ЗАРАЗ",
        title: "Упарадкуйце змену ў бягучай працэдуры",
        lead: "Вы паведамілі, што знаходзіцеся на волі і працэдура абароны працягваецца. Апішыце адну змену, якую хочаце цяпер упарадкаваць.",
        boundary: "Гэта інфармацыя, якую вы паведамілі, а не пацвярджэнне этапу або прававога наступства.",
      },
      "liberty:no": {
        eyebrow: "ПАТРЭБНА ПРАВЕРКА",
        title: "Дадайце дакумент, які дапаможа ўдакладніць сітуацыю",
        lead: "Вы паведамілі, што знаходзіцеся на волі і працэдура абароны не працягваецца. Спачатку захавайце апошні ліст або рашэнне для праверкі.",
        boundary: "Гэты адказ не вызначае ваш статус або права на знаходжанне. Прававыя наступствы павінен праверыць чалавек.",
      },
      "liberty:unknown": {
        eyebrow: "ЯШЧЭ НЕ ПАЦВЕРДЖАНА",
        title: "Праверце, ці працягваецца працэдура абароны",
        lead: "Мы захоўваем ваш адказ «Не ведаю». Дадайце апошні ліст або рашэнне, каб можна было вызначыць наступны крок.",
        boundary: "Мы не замяняем адсутнасць звестак адказам «не» і не ўгадваем прававы статус.",
      },
      "detention:yes": {
        eyebrow: "ТЭРМІНОВА · ДЭТЭНЦЫЯ",
        title: "Спачатку праверце бяспеку і дэтэнцыю",
        lead: "Вы паведамілі, што знаходзіцеся ў дэтэнцыі і працэдура абароны працягваецца. Спачатку праверце здароўе, сувязь з юрыстам і апошнюю пастанову аб дэтэнцыі.",
        boundary: "Дэтэнцыя і працэдура абароны — асобныя пытанні. AzylGo не вызначае законнасць дэтэнцыі або этап працэдуры.",
      },
      "detention:no": {
        eyebrow: "ТЭРМІНОВА · ДЭТЭНЦЫЯ",
        title: "Спачатку праверце бяспеку і дэтэнцыю",
        lead: "Вы паведамілі, што знаходзіцеся ў дэтэнцыі і працэдура абароны не працягваецца. Спачатку праверце здароўе, сувязь з юрыстам і дакументы аб дэтэнцыі.",
        boundary: "Гэты адказ не вызначае доступ да абароны або законнасць дэтэнцыі. Патрэбна прававая праверка.",
      },
      "detention:unknown": {
        eyebrow: "ТЭРМІНОВА · ДЭТЭНЦЫЯ",
        title: "Спачатку праверце бяспеку і дэтэнцыю",
        lead: "Вы паведамілі, што знаходзіцеся ў дэтэнцыі і не ведаеце, ці працягваецца працэдура абароны. Спачатку праверце здароўе, сувязь з юрыстам і дакументы аб дэтэнцыі.",
        boundary: "Мы захоўваем адказ «Не ведаю» і не выводзім статус працэдуры з самой дэтэнцыі. Патрэбна прававая праверка.",
      },
    },
    actions: {
      "open-detention-safety": "Перайсці да тэрміновай галіны дэтэнцыі",
      "describe-procedure-change": "Расказаць, што адбылося",
      "verify-outside-procedure": "Дадаць дакумент для праверкі",
      "verify-unknown-procedure": "Дадаць дакумент для праверкі",
      "resume-workflow": "Працягнуць пачатую справу",
    },
    locationLabel: "Месца знаходжання",
    procedureLabel: "Працэдура абароны",
    locationValues: { liberty: "На волі", detention: "У дэтэнцыі" },
    procedureValues: { yes: "Працягваецца — паводле вашага адказу", no: "Не працягваецца — паводле вашага адказу", unknown: "Не ведаю" },
  },
  fr: {
    states: {
      "liberty:yes": {
        eyebrow: "QUE FAIRE MAINTENANT",
        title: "Organisez un changement dans votre procédure en cours",
        lead: "Vous avez indiqué être libre et que la procédure de protection est en cours. Décrivez un changement que vous souhaitez organiser maintenant.",
        boundary: "Il s’agit d’une information que vous avez fournie, et non de la confirmation d’une étape ou d’un effet juridique.",
      },
      "liberty:no": {
        eyebrow: "À VÉRIFIER",
        title: "Ajoutez un document pour clarifier la situation",
        lead: "Vous avez indiqué être libre et que la procédure de protection n’est pas en cours. Enregistrez d’abord la lettre ou la décision la plus récente pour vérification.",
        boundary: "Cette réponse ne détermine ni votre statut ni votre droit au séjour. Une personne doit vérifier les effets juridiques.",
      },
      "liberty:unknown": {
        eyebrow: "PAS ENCORE CONFIRMÉ",
        title: "Vérifiez si la procédure de protection est en cours",
        lead: "Nous conservons votre réponse « Je ne sais pas ». Ajoutez la lettre ou la décision la plus récente afin que la prochaine étape puisse être déterminée.",
        boundary: "Nous ne transformons pas l’absence d’information en réponse « non » et nous ne supposons pas votre statut juridique.",
      },
      "detention:yes": {
        eyebrow: "URGENT · RÉTENTION",
        title: "Vérifiez d’abord votre sécurité et la rétention",
        lead: "Vous avez indiqué être en rétention et que la procédure de protection est en cours. Vérifiez d’abord votre santé, le contact avec un avocat et la décision de rétention la plus récente.",
        boundary: "La rétention et la procédure de protection sont distinctes. AzylGo ne détermine ni la légalité de la rétention ni l’étape de la procédure.",
      },
      "detention:no": {
        eyebrow: "URGENT · RÉTENTION",
        title: "Vérifiez d’abord votre sécurité et la rétention",
        lead: "Vous avez indiqué être en rétention et que la procédure de protection n’est pas en cours. Vérifiez d’abord votre santé, le contact avec un avocat et les documents concernant la rétention.",
        boundary: "Cette réponse ne détermine ni l’accès à la protection ni la légalité de la rétention. Une vérification juridique est nécessaire.",
      },
      "detention:unknown": {
        eyebrow: "URGENT · RÉTENTION",
        title: "Vérifiez d’abord votre sécurité et la rétention",
        lead: "Vous avez indiqué être en rétention et ne pas savoir si la procédure de protection est en cours. Vérifiez d’abord votre santé, le contact avec un avocat et les documents concernant la rétention.",
        boundary: "Nous conservons votre réponse « Je ne sais pas » et ne déduisons pas l’état de la procédure de la seule rétention. Une vérification juridique est nécessaire.",
      },
    },
    actions: {
      "open-detention-safety": "Ouvrir le parcours urgent de rétention",
      "describe-procedure-change": "Décrire ce qui s’est passé",
      "verify-outside-procedure": "Ajouter un document à vérifier",
      "verify-unknown-procedure": "Ajouter un document à vérifier",
      "resume-workflow": "Continuer la démarche commencée",
    },
    locationLabel: "Lieu actuel",
    procedureLabel: "Procédure de protection",
    locationValues: { liberty: "En liberté", detention: "En rétention" },
    procedureValues: { yes: "En cours — selon votre réponse", no: "Pas en cours — selon votre réponse", unknown: "Je ne sais pas" },
  },
  ar: {
    states: {
      "liberty:yes": {
        eyebrow: "ما يجب فعله الآن",
        title: "نظّم تغييرًا في إجراءات الحماية الجارية",
        lead: "أفدت بأنك خارج الاحتجاز وأن إجراءات الحماية جارية. صِف تغييرًا واحدًا تريد تنظيمه الآن.",
        boundary: "هذه معلومات قدّمتها أنت، وليست تأكيدًا لمرحلة قانونية أو أثر قانوني.",
      },
      "liberty:no": {
        eyebrow: "يحتاج إلى التحقق",
        title: "أضف مستندًا يساعد على توضيح الوضع",
        lead: "أفدت بأنك خارج الاحتجاز وأن إجراءات الحماية غير جارية. احفظ أولًا أحدث رسالة أو قرار للتحقق منه.",
        boundary: "هذه الإجابة لا تحدد وضعك أو حقك في الإقامة. يجب أن يتحقق شخص من الأثر القانوني.",
      },
      "liberty:unknown": {
        eyebrow: "غير مؤكد بعد",
        title: "تحقّق مما إذا كانت إجراءات الحماية جارية",
        lead: "نحتفظ بإجابتك «لا أعرف». أضف أحدث رسالة أو قرار حتى يمكن تحديد الخطوة التالية.",
        boundary: "لا نحوّل نقص المعرفة إلى إجابة «لا»، ولا نخمن وضعك القانوني.",
      },
      "detention:yes": {
        eyebrow: "عاجل · الاحتجاز",
        title: "تحقّق أولًا من السلامة والاحتجاز",
        lead: "أفدت بأنك محتجز وأن إجراءات الحماية جارية. تحقّق أولًا من صحتك وإمكانية التواصل مع محامٍ ومن أحدث قرار احتجاز.",
        boundary: "الاحتجاز وإجراءات الحماية مسألتان منفصلتان. لا يحدد AzylGo قانونية الاحتجاز أو مرحلة الإجراءات.",
      },
      "detention:no": {
        eyebrow: "عاجل · الاحتجاز",
        title: "تحقّق أولًا من السلامة والاحتجاز",
        lead: "أفدت بأنك محتجز وأن إجراءات الحماية غير جارية. تحقّق أولًا من صحتك وإمكانية التواصل مع محامٍ ومن مستندات الاحتجاز.",
        boundary: "هذه الإجابة لا تحدد إمكانية الوصول إلى الحماية أو قانونية الاحتجاز. يلزم إجراء مراجعة قانونية.",
      },
      "detention:unknown": {
        eyebrow: "عاجل · الاحتجاز",
        title: "تحقّق أولًا من السلامة والاحتجاز",
        lead: "أفدت بأنك محتجز ولا تعرف ما إذا كانت إجراءات الحماية جارية. تحقّق أولًا من صحتك وإمكانية التواصل مع محامٍ ومن مستندات الاحتجاز.",
        boundary: "نحتفظ بإجابتك «لا أعرف» ولا نستنتج حالة الإجراءات من الاحتجاز وحده. يلزم إجراء مراجعة قانونية.",
      },
    },
    actions: {
      "open-detention-safety": "افتح مسار الاحتجاز العاجل",
      "describe-procedure-change": "أخبرنا بما حدث",
      "verify-outside-procedure": "أضف مستندًا للتحقق",
      "verify-unknown-procedure": "أضف مستندًا للتحقق",
      "resume-workflow": "تابع الأمر الذي بدأته",
    },
    locationLabel: "المكان الحالي",
    procedureLabel: "إجراءات الحماية",
    locationValues: { liberty: "خارج الاحتجاز", detention: "في الاحتجاز" },
    procedureValues: { yes: "جارية — بناءً على إجابتك", no: "غير جارية — بناءً على إجابتك", unknown: "لا أعرف" },
  },
  "fa-AF": {
    states: {
      "liberty:yes": {
        eyebrow: "اکنون چه باید کرد",
        title: "یک تغییر را در روند جاری حمایت تنظیم کنید",
        lead: "شما گفته‌اید که آزاد هستید و روند حمایت ادامه دارد. یک تغییر را که می‌خواهید اکنون تنظیم کنید، شرح دهید.",
        boundary: "این معلوماتی است که شما داده‌اید، نه تأیید یک مرحله یا پیامد حقوقی.",
      },
      "liberty:no": {
        eyebrow: "نیاز به بررسی دارد",
        title: "سندی را اضافه کنید که به روشن‌شدن وضعیت کمک کند",
        lead: "شما گفته‌اید که آزاد هستید و روند حمایت ادامه ندارد. نخست آخرین نامه یا تصمیم را برای بررسی ذخیره کنید.",
        boundary: "این پاسخ وضعیت یا حق اقامت شما را تعیین نمی‌کند. پیامد حقوقی باید توسط یک شخص بررسی شود.",
      },
      "liberty:unknown": {
        eyebrow: "هنوز تأیید نشده است",
        title: "بررسی کنید که آیا روند حمایت ادامه دارد",
        lead: "پاسخ «نمی‌دانم» شما را حفظ می‌کنیم. آخرین نامه یا تصمیم را اضافه کنید تا گام بعدی مشخص شود.",
        boundary: "نبود معلومات را به پاسخ «نه» تبدیل نمی‌کنیم و وضعیت حقوقی شما را حدس نمی‌زنیم.",
      },
      "detention:yes": {
        eyebrow: "عاجل · بازداشت",
        title: "نخست مصونیت و بازداشت را بررسی کنید",
        lead: "شما گفته‌اید که در بازداشت هستید و روند حمایت ادامه دارد. نخست صحت، تماس با وکیل و آخرین حکم بازداشت را بررسی کنید.",
        boundary: "بازداشت و روند حمایت موضوع‌های جداگانه‌اند. AzylGo قانونی‌بودن بازداشت یا مرحله روند را تعیین نمی‌کند.",
      },
      "detention:no": {
        eyebrow: "عاجل · بازداشت",
        title: "نخست مصونیت و بازداشت را بررسی کنید",
        lead: "شما گفته‌اید که در بازداشت هستید و روند حمایت ادامه ندارد. نخست صحت، تماس با وکیل و اسناد بازداشت را بررسی کنید.",
        boundary: "این پاسخ دسترسی به حمایت یا قانونی‌بودن بازداشت را تعیین نمی‌کند. بررسی حقوقی لازم است.",
      },
      "detention:unknown": {
        eyebrow: "عاجل · بازداشت",
        title: "نخست مصونیت و بازداشت را بررسی کنید",
        lead: "شما گفته‌اید که در بازداشت هستید و نمی‌دانید آیا روند حمایت ادامه دارد. نخست صحت، تماس با وکیل و اسناد بازداشت را بررسی کنید.",
        boundary: "پاسخ «نمی‌دانم» را حفظ می‌کنیم و وضعیت روند را تنها از بازداشت نتیجه نمی‌گیریم. بررسی حقوقی لازم است.",
      },
    },
    actions: {
      "open-detention-safety": "مسیر عاجل بازداشت را باز کنید",
      "describe-procedure-change": "بگویید چه اتفاقی افتاده است",
      "verify-outside-procedure": "سندی را برای بررسی اضافه کنید",
      "verify-unknown-procedure": "سندی را برای بررسی اضافه کنید",
      "resume-workflow": "موضوع آغازشده را ادامه دهید",
    },
    locationLabel: "محل فعلی",
    procedureLabel: "روند حمایت",
    locationValues: { liberty: "آزاد", detention: "در بازداشت" },
    procedureValues: { yes: "ادامه دارد — بر اساس پاسخ شما", no: "ادامه ندارد — بر اساس پاسخ شما", unknown: "نمی‌دانم" },
  },
  "fa-IR": {
    states: {
      "liberty:yes": {
        eyebrow: "اکنون چه باید کرد",
        title: "یک تغییر را در روند جاری حمایت مرتب کنید",
        lead: "شما گفته‌اید که آزاد هستید و روند حمایت ادامه دارد. یک تغییر را که می‌خواهید اکنون پیگیری کنید، توضیح دهید.",
        boundary: "این اطلاعاتی است که شما ارائه کرده‌اید، نه تأیید یک مرحله یا پیامد حقوقی.",
      },
      "liberty:no": {
        eyebrow: "نیاز به بررسی دارد",
        title: "مدرکی اضافه کنید که به روشن‌شدن وضعیت کمک کند",
        lead: "شما گفته‌اید که آزاد هستید و روند حمایت ادامه ندارد. ابتدا آخرین نامه یا تصمیم را برای بررسی ذخیره کنید.",
        boundary: "این پاسخ وضعیت یا حق اقامت شما را تعیین نمی‌کند. پیامد حقوقی باید توسط یک شخص بررسی شود.",
      },
      "liberty:unknown": {
        eyebrow: "هنوز تأیید نشده است",
        title: "بررسی کنید که آیا روند حمایت ادامه دارد",
        lead: "پاسخ «نمی‌دانم» شما را حفظ می‌کنیم. آخرین نامه یا تصمیم را اضافه کنید تا گام بعدی مشخص شود.",
        boundary: "نبود اطلاعات را به پاسخ «نه» تبدیل نمی‌کنیم و وضعیت حقوقی شما را حدس نمی‌زنیم.",
      },
      "detention:yes": {
        eyebrow: "فوری · بازداشت",
        title: "ابتدا ایمنی و بازداشت را بررسی کنید",
        lead: "شما گفته‌اید که در بازداشت هستید و روند حمایت ادامه دارد. ابتدا سلامت، تماس با وکیل و آخرین حکم بازداشت را بررسی کنید.",
        boundary: "بازداشت و روند حمایت موضوع‌های جداگانه‌اند. AzylGo قانونی‌بودن بازداشت یا مرحله روند را تعیین نمی‌کند.",
      },
      "detention:no": {
        eyebrow: "فوری · بازداشت",
        title: "ابتدا ایمنی و بازداشت را بررسی کنید",
        lead: "شما گفته‌اید که در بازداشت هستید و روند حمایت ادامه ندارد. ابتدا سلامت، تماس با وکیل و مدارک بازداشت را بررسی کنید.",
        boundary: "این پاسخ دسترسی به حمایت یا قانونی‌بودن بازداشت را تعیین نمی‌کند. بررسی حقوقی لازم است.",
      },
      "detention:unknown": {
        eyebrow: "فوری · بازداشت",
        title: "ابتدا ایمنی و بازداشت را بررسی کنید",
        lead: "شما گفته‌اید که در بازداشت هستید و نمی‌دانید آیا روند حمایت ادامه دارد. ابتدا سلامت، تماس با وکیل و مدارک بازداشت را بررسی کنید.",
        boundary: "پاسخ «نمی‌دانم» را حفظ می‌کنیم و وضعیت روند را فقط از بازداشت نتیجه نمی‌گیریم. بررسی حقوقی لازم است.",
      },
    },
    actions: {
      "open-detention-safety": "مسیر فوری بازداشت را باز کنید",
      "describe-procedure-change": "بگویید چه اتفاقی افتاده است",
      "verify-outside-procedure": "مدرکی برای بررسی اضافه کنید",
      "verify-unknown-procedure": "مدرکی برای بررسی اضافه کنید",
      "resume-workflow": "موضوع شروع‌شده را ادامه دهید",
    },
    locationLabel: "محل فعلی",
    procedureLabel: "روند حمایت",
    locationValues: { liberty: "آزاد", detention: "در بازداشت" },
    procedureValues: { yes: "ادامه دارد — بر اساس پاسخ شما", no: "ادامه ندارد — بر اساس پاسخ شما", unknown: "نمی‌دانم" },
  },
  ps: {
    states: {
      "liberty:yes": {
        eyebrow: "اوس څه وکړئ",
        title: "د خوندیتوب په روان بهیر کې بدلون منظم کړئ",
        lead: "تاسو ویلي چې په ازادۍ کې یاست او د خوندیتوب بهیر روان دی. یو بدلون تشریح کړئ چې اوس یې منظمول غواړئ.",
        boundary: "دا هغه معلومات دي چې تاسو ورکړي، نه د قانوني پړاو یا قانوني پایلې تأیید.",
      },
      "liberty:no": {
        eyebrow: "کتنې ته اړتیا لري",
        title: "هغه سند ورزیات کړئ چې وضعیت روښانه کړي",
        lead: "تاسو ویلي چې په ازادۍ کې یاست او د خوندیتوب بهیر روان نه دی. لومړی وروستی لیک یا پرېکړه د کتنې لپاره وساتئ.",
        boundary: "دا ځواب ستاسو وضعیت یا د پاتې کېدو حق نه ټاکي. قانوني پایله باید یو کس وڅېړي.",
      },
      "liberty:unknown": {
        eyebrow: "لا نه دی تأیید شوی",
        title: "وګورئ چې د خوندیتوب بهیر روان دی که نه",
        lead: "ستاسو د «نه پوهېږم» ځواب همداسې ساتو. وروستی لیک یا پرېکړه ورزیاته کړئ څو بل ګام وټاکل شي.",
        boundary: "ناڅرګند معلومات په «نه» نه بدلوو او ستاسو قانوني وضعیت نه اټکل کوو.",
      },
      "detention:yes": {
        eyebrow: "بېړنی · توقیف",
        title: "لومړی خوندیتوب او توقیف وګورئ",
        lead: "تاسو ویلي چې په توقیف کې یاست او د خوندیتوب بهیر روان دی. لومړی روغتیا، له وکیل سره اړیکه او د توقیف وروستی حکم وګورئ.",
        boundary: "توقیف او د خوندیتوب بهیر جلا موضوعات دي. AzylGo د توقیف قانونيت یا د بهیر پړاو نه ټاکي.",
      },
      "detention:no": {
        eyebrow: "بېړنی · توقیف",
        title: "لومړی خوندیتوب او توقیف وګورئ",
        lead: "تاسو ویلي چې په توقیف کې یاست او د خوندیتوب بهیر روان نه دی. لومړی روغتیا، له وکیل سره اړیکه او د توقیف اسناد وګورئ.",
        boundary: "دا ځواب خوندیتوب ته لاسرسی یا د توقیف قانونيت نه ټاکي. قانوني کتنه اړینه ده.",
      },
      "detention:unknown": {
        eyebrow: "بېړنی · توقیف",
        title: "لومړی خوندیتوب او توقیف وګورئ",
        lead: "تاسو ویلي چې په توقیف کې یاست او نه پوهېږئ چې د خوندیتوب بهیر روان دی که نه. لومړی روغتیا، له وکیل سره اړیکه او د توقیف اسناد وګورئ.",
        boundary: "د «نه پوهېږم» ځواب همداسې ساتو او یوازې له توقیف څخه د بهیر وضعیت نه اټکل کوو. قانوني کتنه اړینه ده.",
      },
    },
    actions: {
      "open-detention-safety": "د توقیف بېړنۍ لاره پرانیزئ",
      "describe-procedure-change": "ووایاست چې څه پېښ شوي",
      "verify-outside-procedure": "د کتنې لپاره سند ورزیات کړئ",
      "verify-unknown-procedure": "د کتنې لپاره سند ورزیات کړئ",
      "resume-workflow": "پیل شوې موضوع ته دوام ورکړئ",
    },
    locationLabel: "اوسنی ځای",
    procedureLabel: "د خوندیتوب بهیر",
    locationValues: { liberty: "په ازادۍ کې", detention: "په توقیف کې" },
    procedureValues: { yes: "روان دی — ستاسو د ځواب له مخې", no: "روان نه دی — ستاسو د ځواب له مخې", unknown: "نه پوهېږم" },
  },
  ur: {
    states: {
      "liberty:yes": {
        eyebrow: "اب کیا کریں",
        title: "جاری تحفظ کی کارروائی میں تبدیلی کو ترتیب دیں",
        lead: "آپ نے بتایا کہ آپ آزاد ہیں اور تحفظ کی کارروائی جاری ہے۔ ایک ایسی تبدیلی بیان کریں جسے آپ ابھی ترتیب دینا چاہتے ہیں۔",
        boundary: "یہ آپ کی فراہم کردہ معلومات ہیں، کسی قانونی مرحلے یا قانونی اثر کی تصدیق نہیں۔",
      },
      "liberty:no": {
        eyebrow: "جانچ درکار ہے",
        title: "صورتِ حال واضح کرنے والی دستاویز شامل کریں",
        lead: "آپ نے بتایا کہ آپ آزاد ہیں اور تحفظ کی کارروائی جاری نہیں ہے۔ پہلے تازہ ترین خط یا فیصلہ جانچ کے لیے محفوظ کریں۔",
        boundary: "یہ جواب آپ کی حیثیت یا قیام کے حق کا فیصلہ نہیں کرتا۔ قانونی اثر کسی شخص کو جانچنا ہوگا۔",
      },
      "liberty:unknown": {
        eyebrow: "ابھی تصدیق نہیں ہوئی",
        title: "جانچیں کہ تحفظ کی کارروائی جاری ہے یا نہیں",
        lead: "ہم آپ کا جواب «معلوم نہیں» اسی طرح محفوظ رکھتے ہیں۔ اگلا قدم طے کرنے کے لیے تازہ ترین خط یا فیصلہ شامل کریں۔",
        boundary: "ہم معلومات کی کمی کو «نہیں» میں تبدیل نہیں کرتے اور آپ کی قانونی حیثیت کا اندازہ نہیں لگاتے۔",
      },
      "detention:yes": {
        eyebrow: "فوری · حراست",
        title: "پہلے حفاظت اور حراست کی جانچ کریں",
        lead: "آپ نے بتایا کہ آپ حراست میں ہیں اور تحفظ کی کارروائی جاری ہے۔ پہلے صحت، وکیل سے رابطے اور حراست کے تازہ ترین حکم کی جانچ کریں۔",
        boundary: "حراست اور تحفظ کی کارروائی الگ معاملات ہیں۔ AzylGo حراست کے قانونی ہونے یا کارروائی کے مرحلے کا فیصلہ نہیں کرتا۔",
      },
      "detention:no": {
        eyebrow: "فوری · حراست",
        title: "پہلے حفاظت اور حراست کی جانچ کریں",
        lead: "آپ نے بتایا کہ آپ حراست میں ہیں اور تحفظ کی کارروائی جاری نہیں ہے۔ پہلے صحت، وکیل سے رابطے اور حراست کی دستاویزات کی جانچ کریں۔",
        boundary: "یہ جواب تحفظ تک رسائی یا حراست کے قانونی ہونے کا فیصلہ نہیں کرتا۔ قانونی جائزہ ضروری ہے۔",
      },
      "detention:unknown": {
        eyebrow: "فوری · حراست",
        title: "پہلے حفاظت اور حراست کی جانچ کریں",
        lead: "آپ نے بتایا کہ آپ حراست میں ہیں اور آپ کو معلوم نہیں کہ تحفظ کی کارروائی جاری ہے یا نہیں۔ پہلے صحت، وکیل سے رابطے اور حراست کی دستاویزات کی جانچ کریں۔",
        boundary: "ہم جواب «معلوم نہیں» محفوظ رکھتے ہیں اور صرف حراست سے کارروائی کی حیثیت اخذ نہیں کرتے۔ قانونی جائزہ ضروری ہے۔",
      },
    },
    actions: {
      "open-detention-safety": "حراست کا فوری راستہ کھولیں",
      "describe-procedure-change": "بتائیں کہ کیا ہوا",
      "verify-outside-procedure": "جانچ کے لیے دستاویز شامل کریں",
      "verify-unknown-procedure": "جانچ کے لیے دستاویز شامل کریں",
      "resume-workflow": "شروع کیا ہوا معاملہ جاری رکھیں",
    },
    locationLabel: "موجودہ مقام",
    procedureLabel: "تحفظ کی کارروائی",
    locationValues: { liberty: "آزاد", detention: "حراست میں" },
    procedureValues: { yes: "جاری ہے — آپ کے جواب کے مطابق", no: "جاری نہیں ہے — آپ کے جواب کے مطابق", unknown: "معلوم نہیں" },
  },
  so: {
    states: {
      "liberty:yes": {
        eyebrow: "WAXA HADA LA SAMAYNAYO",
        title: "Habee isbeddel ku jira habraaca ilaalinta ee socda",
        lead: "Waxaad sheegtay inaad xor tahay oo habraaca ilaalintu socdo. Sharax hal isbeddel oo aad hadda rabto inaad habayso.",
        boundary: "Tani waa xog aad bixisay, mana aha xaqiijin marxalad ama saameyn sharci.",
      },
      "liberty:no": {
        eyebrow: "WAXAY U BAAHAN TAHAY HUBIN",
        title: "Ku dar dukumenti gacan ka geysan kara caddaynta xaaladda",
        lead: "Waxaad sheegtay inaad xor tahay oo habraaca ilaalintu aanu socon. Marka hore kaydi warqadda ama go’aanka ugu dambeeyey si loo hubiyo.",
        boundary: "Jawaabtani ma go’aaminayso xaaladdaada ama xaqaaga joogitaanka. Qof ayaa u baahan inuu hubiyo saameynta sharci.",
      },
      "liberty:unknown": {
        eyebrow: "WELI LAMA XAQIIJIN",
        title: "Hubi in habraaca ilaalintu socdo iyo in kale",
        lead: "Waxaan ilaalinaynaa jawaabtaada “Ma aqaan”. Ku dar warqadda ama go’aanka ugu dambeeyey si tallaabada xigta loo ogaado.",
        boundary: "Xog la’aanta uma beddelno “maya”, mana qiyaasno xaaladdaada sharci.",
      },
      "detention:yes": {
        eyebrow: "DEGDEG · XABSI",
        title: "Marka hore hubi badbaadada iyo xabsiga",
        lead: "Waxaad sheegtay inaad xabsi ku jirto oo habraaca ilaalintu socdo. Marka hore hubi caafimaadka, xiriirka qareen iyo amarka xabsiga ee ugu dambeeyey.",
        boundary: "Xabsiga iyo habraaca ilaalintu waa laba arrimood oo kala duwan. AzylGo ma go’aamiyo sharcinimada xabsiga ama marxaladda habraaca.",
      },
      "detention:no": {
        eyebrow: "DEGDEG · XABSI",
        title: "Marka hore hubi badbaadada iyo xabsiga",
        lead: "Waxaad sheegtay inaad xabsi ku jirto oo habraaca ilaalintu aanu socon. Marka hore hubi caafimaadka, xiriirka qareen iyo dukumentiyada xabsiga.",
        boundary: "Jawaabtani ma go’aaminayso helitaanka ilaalin ama sharcinimada xabsiga. Dib-u-eegis sharci ayaa loo baahan yahay.",
      },
      "detention:unknown": {
        eyebrow: "DEGDEG · XABSI",
        title: "Marka hore hubi badbaadada iyo xabsiga",
        lead: "Waxaad sheegtay inaad xabsi ku jirto oo aadan aqoon in habraaca ilaalintu socdo iyo in kale. Marka hore hubi caafimaadka, xiriirka qareen iyo dukumentiyada xabsiga.",
        boundary: "Waxaan ilaalinaynaa jawaabta “Ma aqaan”, xaaladda habraacana kama soo qaadanno xabsiga keliya. Dib-u-eegis sharci ayaa loo baahan yahay.",
      },
    },
    actions: {
      "open-detention-safety": "Fur jidka degdegga ah ee xabsiga",
      "describe-procedure-change": "Sheeg waxa dhacay",
      "verify-outside-procedure": "Ku dar dukumenti la hubiyo",
      "verify-unknown-procedure": "Ku dar dukumenti la hubiyo",
      "resume-workflow": "Sii wad arrinta aad bilowday",
    },
    locationLabel: "Goobta hadda",
    procedureLabel: "Habraaca ilaalinta",
    locationValues: { liberty: "Xor", detention: "Xabsi ku jira" },
    procedureValues: { yes: "Wuu socdaa — sida aad sheegtay", no: "Ma socdo — sida aad sheegtay", unknown: "Ma aqaan" },
  },
  am: {
    states: {
      "liberty:yes": {
        eyebrow: "አሁን ምን ይደረግ",
        title: "በቀጣይነት ባለው የጥበቃ ሂደት ውስጥ ያለውን ለውጥ ያደራጁ",
        lead: "በነጻነት እንዳሉና የጥበቃ ሂደቱ እንደቀጠለ ገልጸዋል። አሁን ማደራጀት የሚፈልጉትን አንድ ለውጥ ይግለጹ።",
        boundary: "ይህ እርስዎ የሰጡት መረጃ እንጂ የህግ ደረጃ ወይም የህግ ውጤት ማረጋገጫ አይደለም።",
      },
      "liberty:no": {
        eyebrow: "ማረጋገጥ ያስፈልጋል",
        title: "ሁኔታውን ለማብራራት የሚረዳ ሰነድ ያክሉ",
        lead: "በነጻነት እንዳሉና የጥበቃ ሂደቱ እንደማይቀጥል ገልጸዋል። መጀመሪያ የቅርብ ጊዜውን ደብዳቤ ወይም ውሳኔ ለማረጋገጥ ያስቀምጡ።",
        boundary: "ይህ መልስ ሁኔታዎን ወይም የመቆየት መብትዎን አይወስንም። የህግ ውጤቱን አንድ ሰው ማረጋገጥ አለበት።",
      },
      "liberty:unknown": {
        eyebrow: "ገና አልተረጋገጠም",
        title: "የጥበቃ ሂደቱ እየቀጠለ መሆኑን ያረጋግጡ",
        lead: "የእርስዎን «አላውቅም» መልስ እንዳለ እናስቀምጣለን። ቀጣዩን እርምጃ ለመወሰን የቅርብ ጊዜውን ደብዳቤ ወይም ውሳኔ ያክሉ።",
        boundary: "የመረጃ እጥረትን ወደ «አይ» አንቀይርም፤ የህግ ሁኔታዎንም አንገምትም።",
      },
      "detention:yes": {
        eyebrow: "አስቸኳይ · እስር",
        title: "በመጀመሪያ ደህንነትንና እስርን ያረጋግጡ",
        lead: "በእስር ላይ እንዳሉና የጥበቃ ሂደቱ እንደቀጠለ ገልጸዋል። በመጀመሪያ ጤናን፣ ከጠበቃ ጋር ያለውን ግንኙነትና የቅርብ ጊዜውን የእስር ትዕዛዝ ያረጋግጡ።",
        boundary: "እስርና የጥበቃ ሂደት የተለያዩ ጉዳዮች ናቸው። AzylGo የእስሩን ህጋዊነት ወይም የሂደቱን ደረጃ አይወስንም።",
      },
      "detention:no": {
        eyebrow: "አስቸኳይ · እስር",
        title: "በመጀመሪያ ደህንነትንና እስርን ያረጋግጡ",
        lead: "በእስር ላይ እንዳሉና የጥበቃ ሂደቱ እንደማይቀጥል ገልጸዋል። በመጀመሪያ ጤናን፣ ከጠበቃ ጋር ያለውን ግንኙነትና የእስር ሰነዶችን ያረጋግጡ።",
        boundary: "ይህ መልስ የጥበቃ ተደራሽነትን ወይም የእስሩን ህጋዊነት አይወስንም። የህግ ግምገማ ያስፈልጋል።",
      },
      "detention:unknown": {
        eyebrow: "አስቸኳይ · እስር",
        title: "በመጀመሪያ ደህንነትንና እስርን ያረጋግጡ",
        lead: "በእስር ላይ እንዳሉና የጥበቃ ሂደቱ እየቀጠለ መሆኑን እንደማያውቁ ገልጸዋል። በመጀመሪያ ጤናን፣ ከጠበቃ ጋር ያለውን ግንኙነትና የእስር ሰነዶችን ያረጋግጡ።",
        boundary: "የ«አላውቅም» መልስን እንዳለ እናስቀምጣለን፤ የሂደቱን ሁኔታ ከእስር ብቻ አንወስንም። የህግ ግምገማ ያስፈልጋል።",
      },
    },
    actions: {
      "open-detention-safety": "ወደ አስቸኳይ የእስር መንገድ ይሂዱ",
      "describe-procedure-change": "ምን እንደተከሰተ ይንገሩን",
      "verify-outside-procedure": "ለማረጋገጥ ሰነድ ያክሉ",
      "verify-unknown-procedure": "ለማረጋገጥ ሰነድ ያክሉ",
      "resume-workflow": "የጀመሩትን ጉዳይ ይቀጥሉ",
    },
    locationLabel: "የአሁኑ ቦታ",
    procedureLabel: "የጥበቃ ሂደት",
    locationValues: { liberty: "በነጻነት", detention: "በእስር ላይ" },
    procedureValues: { yes: "እየቀጠለ ነው — በመልስዎ መሠረት", no: "እየቀጠለ አይደለም — በመልስዎ መሠረት", unknown: "አላውቅም" },
  },
} as const satisfies Record<AzylGoLocale, HierarchyMessages>;

export function postOnboardingHierarchyMessages(
  locale: AzylGoLocale,
  policy: PostOnboardingPolicy,
) {
  const messages = messagesWithEnglishFallback(postOnboardingHierarchyLocaleRegistry, locale);
  return {
    ...messages.states[policy.state],
    action: messages.actions[policy.primaryAction],
    locationLabel: messages.locationLabel,
    procedureLabel: messages.procedureLabel,
    locationValue: messages.locationValues[policy.location],
    procedureValue: messages.procedureValues[policy.procedure],
  };
}
