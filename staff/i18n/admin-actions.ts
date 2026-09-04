import { resolveAzylGoLocale, type AzylGoLocale } from "../../lib/azylgo-locale";

export type StaffAdminActionMessages = Readonly<{
  title: string;
  intro: string;
  pendingActions: string;
  capability: string;
  change: string;
  grant: string;
  revoke: string;
  submitRequest: string;
  verified: string;
  suspended: string;
  revokedStatus: string;
  activate: string;
  deactivate: string;
  requestApproval: string;
  verificationMethod: string;
  recordVerification: string;
  retryExecution: string;
  identityRequired: string;
  legalHold: string;
  approve: string;
  deny: string;
  reject: string;
  execute: string;
  reason: string;
  reasonPolicy: string;
  reasonEvidence: string;
  reasonConflict: string;
  working: string;
  success: string;
  successBody: string;
  conflict: string;
  conflictBody: string;
}>;

export const STAFF_ADMIN_ACTIONS_UNTRANSLATED_ENGLISH_WHITELIST = [] as const;

export const staffAdminActionCatalogRegistry = {
  pl: {
    title: "Działania administracyjne", intro: "Każde działanie jest zapisywane w audycie i wymaga aktualnej wersji zasobu.", pendingActions: "Działania wymagające zatwierdzenia",
    capability: "Uprawnienie", change: "Rodzaj zmiany", grant: "Nadaj", revoke: "Odbierz", submitRequest: "Wyślij do zatwierdzenia",
    verified: "Zweryfikowana", suspended: "Zawieszona", revokedStatus: "Cofnięta", activate: "Aktywuj", deactivate: "Dezaktywuj",
    requestApproval: "Poproś o zatwierdzenie usunięcia", verificationMethod: "Metoda weryfikacji", recordVerification: "Zapisz weryfikację tożsamości", retryExecution: "Ponów fizyczne usunięcie", identityRequired: "Najpierw zakończ niezależną weryfikację tożsamości.", legalHold: "Aktywna blokada prawna uniemożliwia usunięcie.",
    approve: "Zatwierdź", deny: "Odmów", reject: "Odrzuć", execute: "Wykonaj zatwierdzone działanie", reason: "Powód decyzji",
    reasonPolicy: "Wymogi polityki spełnione", reasonEvidence: "Niewystarczające dowody", reasonConflict: "Konflikt interesów",
    working: "Zapisywanie działania…", success: "Działanie zapisane", successBody: "Serwer przyjął audytowane działanie. Widok został odświeżony.", conflict: "Dane zmieniły się", conflictBody: "Pobrano nowszą wersję. Sprawdź dane przed ponowną decyzją.",
  },
  en: {
    title: "Administrative actions", intro: "Every action is audited and requires the current resource version.", pendingActions: "Actions awaiting approval",
    capability: "Capability", change: "Change type", grant: "Grant", revoke: "Revoke", submitRequest: "Send for approval",
    verified: "Verified", suspended: "Suspended", revokedStatus: "Revoked", activate: "Activate", deactivate: "Deactivate",
    requestApproval: "Request deletion approval", verificationMethod: "Verification method", recordVerification: "Record identity verification", retryExecution: "Retry physical deletion", identityRequired: "Complete the independent identity verification first.", legalHold: "An active legal hold blocks deletion.",
    approve: "Approve", deny: "Deny", reject: "Reject", execute: "Execute approved action", reason: "Decision reason",
    reasonPolicy: "Policy requirements verified", reasonEvidence: "Insufficient evidence", reasonConflict: "Conflict of interest",
    working: "Recording action…", success: "Action recorded", successBody: "The server accepted the audited action. The view has been refreshed.", conflict: "Data changed", conflictBody: "A newer version was loaded. Review it before deciding again.",
  },
  uk: {
    title: "Адміністративні дії", intro: "Кожна дія реєструється в аудиті та потребує поточної версії ресурсу.", pendingActions: "Дії, що очікують схвалення",
    capability: "Повноваження", change: "Тип зміни", grant: "Надати", revoke: "Відкликати", submitRequest: "Надіслати на схвалення",
    verified: "Перевірена", suspended: "Призупинена", revokedStatus: "Відкликана", activate: "Активувати", deactivate: "Деактивувати",
    requestApproval: "Запросити схвалення видалення", verificationMethod: "Метод перевірки", recordVerification: "Записати перевірку особи", retryExecution: "Повторити фізичне видалення", identityRequired: "Спочатку завершіть незалежну перевірку особи.", legalHold: "Чинна правова заборона блокує видалення.",
    approve: "Схвалити", deny: "Відмовити", reject: "Відхилити", execute: "Виконати схвалену дію", reason: "Причина рішення",
    reasonPolicy: "Вимоги політики підтверджено", reasonEvidence: "Недостатньо доказів", reasonConflict: "Конфлікт інтересів",
    working: "Збереження дії…", success: "Дію зареєстровано", successBody: "Сервер прийняв аудитовану дію. Подання оновлено.", conflict: "Дані змінилися", conflictBody: "Завантажено новішу версію. Перевірте її перед повторним рішенням.",
  },
  ru: {
    title: "Административные действия", intro: "Каждое действие фиксируется в аудите и требует актуальной версии ресурса.", pendingActions: "Действия, ожидающие утверждения",
    capability: "Полномочие", change: "Тип изменения", grant: "Выдать", revoke: "Отозвать", submitRequest: "Отправить на утверждение",
    verified: "Проверена", suspended: "Приостановлена", revokedStatus: "Отозвана", activate: "Активировать", deactivate: "Деактивировать",
    requestApproval: "Запросить утверждение удаления", verificationMethod: "Метод проверки", recordVerification: "Зафиксировать проверку личности", retryExecution: "Повторить физическое удаление", identityRequired: "Сначала завершите независимую проверку личности.", legalHold: "Действующий правовой запрет блокирует удаление.",
    approve: "Утвердить", deny: "Отказать", reject: "Отклонить", execute: "Выполнить утверждённое действие", reason: "Причина решения",
    reasonPolicy: "Требования политики подтверждены", reasonEvidence: "Недостаточно доказательств", reasonConflict: "Конфликт интересов",
    working: "Сохранение действия…", success: "Действие зарегистрировано", successBody: "Сервер принял аудируемое действие. Представление обновлено.", conflict: "Данные изменились", conflictBody: "Загружена более новая версия. Проверьте её перед повторным решением.",
  },
  be: {
    title: "Адміністрацыйныя дзеянні", intro: "Кожнае дзеянне фіксуецца ў аўдыце і патрабуе актуальнай версіі рэсурсу.", pendingActions: "Дзеянні, якія чакаюць зацвярджэння",
    capability: "Паўнамоцтва", change: "Тып змены", grant: "Надаць", revoke: "Адклікаць", submitRequest: "Адправіць на зацвярджэнне",
    verified: "Правераная", suspended: "Прыпыненая", revokedStatus: "Адкліканая", activate: "Актываваць", deactivate: "Дэактываваць",
    requestApproval: "Запытаць зацвярджэнне выдалення", verificationMethod: "Метад праверкі", recordVerification: "Запісаць праверку асобы", retryExecution: "Паўтарыць фізічнае выдаленне", identityRequired: "Спачатку завяршыце незалежную праверку асобы.", legalHold: "Актыўная прававая забарона блакуе выдаленне.",
    approve: "Зацвердзіць", deny: "Адмовіць", reject: "Адхіліць", execute: "Выканаць зацверджанае дзеянне", reason: "Прычына рашэння",
    reasonPolicy: "Патрабаванні палітыкі пацверджаны", reasonEvidence: "Недастаткова доказаў", reasonConflict: "Канфлікт інтарэсаў",
    working: "Запіс дзеяння…", success: "Дзеянне запісана", successBody: "Сервер прыняў аўдытаванае дзеянне. Выгляд абноўлены.", conflict: "Даныя змяніліся", conflictBody: "Загружана навейшая версія. Праверце яе перад паўторным рашэннем.",
  },
  fr: {
    title: "Actions administratives", intro: "Chaque action est auditée et exige la version actuelle de la ressource.", pendingActions: "Actions en attente d’approbation",
    capability: "Capacité", change: "Type de changement", grant: "Accorder", revoke: "Révoquer", submitRequest: "Envoyer pour approbation",
    verified: "Vérifiée", suspended: "Suspendue", revokedStatus: "Révoquée", activate: "Activer", deactivate: "Désactiver",
    requestApproval: "Demander l’approbation de la suppression", verificationMethod: "Méthode de vérification", recordVerification: "Enregistrer la vérification d’identité", retryExecution: "Relancer la suppression physique", identityRequired: "Terminez d’abord la vérification indépendante de l’identité.", legalHold: "Une conservation légale active bloque la suppression.",
    approve: "Approuver", deny: "Refuser", reject: "Rejeter", execute: "Exécuter l’action approuvée", reason: "Motif de la décision",
    reasonPolicy: "Exigences de la politique vérifiées", reasonEvidence: "Éléments insuffisants", reasonConflict: "Conflit d’intérêts",
    working: "Enregistrement de l’action…", success: "Action enregistrée", successBody: "Le serveur a accepté l’action auditée. La vue a été actualisée.", conflict: "Les données ont changé", conflictBody: "Une version plus récente a été chargée. Vérifiez-la avant de décider à nouveau.",
  },
  ar: {
    title: "الإجراءات الإدارية", intro: "يُسجَّل كل إجراء في سجل التدقيق ويتطلب النسخة الحالية من المورد.", pendingActions: "إجراءات بانتظار الموافقة",
    capability: "الصلاحية", change: "نوع التغيير", grant: "منح", revoke: "سحب", submitRequest: "إرسال للموافقة",
    verified: "تم التحقق منها", suspended: "معلّقة", revokedStatus: "مسحوبة", activate: "تفعيل", deactivate: "إلغاء التفعيل",
    requestApproval: "طلب الموافقة على الحذف", verificationMethod: "طريقة التحقق", recordVerification: "تسجيل التحقق من الهوية", retryExecution: "إعادة محاولة الحذف الفعلي", identityRequired: "أكمل أولاً التحقق المستقل من الهوية.", legalHold: "يمنع الحفظ القانوني النشط عملية الحذف.",
    approve: "موافقة", deny: "رفض", reject: "رفض الإجراء", execute: "تنفيذ الإجراء المعتمد", reason: "سبب القرار",
    reasonPolicy: "تم التحقق من متطلبات السياسة", reasonEvidence: "الأدلة غير كافية", reasonConflict: "تعارض مصالح",
    working: "جارٍ تسجيل الإجراء…", success: "تم تسجيل الإجراء", successBody: "قبل الخادم الإجراء الخاضع للتدقيق وتم تحديث العرض.", conflict: "تغيّرت البيانات", conflictBody: "تم تحميل نسخة أحدث. راجعها قبل اتخاذ القرار مجددًا.",
  },
  "fa-AF": {
    title: "اقدامات اداری", intro: "هر اقدام در بررسی ثبت می‌شود و به نسخهٔ فعلی منبع نیاز دارد.", pendingActions: "اقدامات در انتظار تأیید",
    capability: "صلاحیت", change: "نوع تغییر", grant: "اعطا", revoke: "پس‌گرفتن", submitRequest: "فرستادن برای تأیید",
    verified: "تأییدشده", suspended: "تعلیق‌شده", revokedStatus: "پس‌گرفته‌شده", activate: "فعال‌سازی", deactivate: "غیرفعال‌سازی",
    requestApproval: "درخواست تأیید حذف", verificationMethod: "روش بررسی", recordVerification: "ثبت بررسی هویت", retryExecution: "تلاش دوباره برای حذف فیزیکی", identityRequired: "نخست بررسی مستقل هویت را کامل کنید.", legalHold: "حفظ قانونی فعال مانع حذف می‌شود.",
    approve: "تأیید", deny: "رد", reject: "رد کردن", execute: "اجرای اقدام تأییدشده", reason: "دلیل تصمیم",
    reasonPolicy: "شرایط پالیسی تأیید شد", reasonEvidence: "مدارک ناکافی است", reasonConflict: "تعارض منافع",
    working: "ثبت اقدام…", success: "اقدام ثبت شد", successBody: "سرور اقدام قابل بررسی را پذیرفت و نما تازه شد.", conflict: "داده‌ها تغییر کرد", conflictBody: "نسخهٔ تازه‌تری بار شد. پیش از تصمیم دوباره آن را بررسی کنید.",
  },
  "fa-IR": {
    title: "اقدام‌های مدیریتی", intro: "هر اقدام در حسابرسی ثبت می‌شود و به نسخهٔ فعلی منبع نیاز دارد.", pendingActions: "اقدام‌های در انتظار تأیید",
    capability: "دسترسی", change: "نوع تغییر", grant: "اعطا", revoke: "لغو", submitRequest: "ارسال برای تأیید",
    verified: "تأییدشده", suspended: "تعلیق‌شده", revokedStatus: "لغوشده", activate: "فعال‌سازی", deactivate: "غیرفعال‌سازی",
    requestApproval: "درخواست تأیید حذف", verificationMethod: "روش راستی‌آزمایی", recordVerification: "ثبت راستی‌آزمایی هویت", retryExecution: "تلاش دوباره برای حذف فیزیکی", identityRequired: "ابتدا راستی‌آزمایی مستقل هویت را کامل کنید.", legalHold: "دستور نگهداری قانونی فعال مانع حذف است.",
    approve: "تأیید", deny: "عدم تأیید", reject: "رد", execute: "اجرای اقدام تأییدشده", reason: "دلیل تصمیم",
    reasonPolicy: "الزامات سیاست تأیید شد", reasonEvidence: "شواهد کافی نیست", reasonConflict: "تعارض منافع",
    working: "در حال ثبت اقدام…", success: "اقدام ثبت شد", successBody: "سرور اقدام حسابرسی‌شده را پذیرفت و نما تازه شد.", conflict: "داده‌ها تغییر کرد", conflictBody: "نسخهٔ جدیدتری بارگذاری شد. پیش از تصمیم دوباره آن را بررسی کنید.",
  },
  ps: {
    title: "اداري کړنې", intro: "هره کړنه په پلټنه کې ثبتېږي او د سرچینې اوسنۍ بڼه غواړي.", pendingActions: "د تایید په تمه کړنې",
    capability: "صلاحیت", change: "د بدلون ډول", grant: "ورکول", revoke: "بېرته اخیستل", submitRequest: "د تایید لپاره لېږل",
    verified: "تایید شوې", suspended: "ځنډول شوې", revokedStatus: "بېرته اخیستل شوې", activate: "فعالول", deactivate: "غیرفعالول",
    requestApproval: "د ړنګولو تایید وغواړئ", verificationMethod: "د تایید طریقه", recordVerification: "د هویت تایید ثبتول", retryExecution: "فزیکي ړنګول بیا هڅول", identityRequired: "لومړی د هویت خپلواکه تایید بشپړ کړئ.", legalHold: "فعاله قانوني ساتنه ړنګول بندوي.",
    approve: "تاییدول", deny: "نه منل", reject: "ردول", execute: "تایید شوې کړنه اجرا کول", reason: "د پرېکړې دلیل",
    reasonPolicy: "د پالیسۍ شرطونه تایید شول", reasonEvidence: "شواهد کافي نه دي", reasonConflict: "د ګټو ټکر",
    working: "کړنه ثبتېږي…", success: "کړنه ثبت شوه", successBody: "سرور د پلټنې وړ کړنه ومنله او لید تازه شو.", conflict: "معلومات بدل شوي", conflictBody: "نوې بڼه پورته شوه. له بیا پرېکړې مخکې یې وګورئ.",
  },
  ur: {
    title: "انتظامی کارروائیاں", intro: "ہر کارروائی آڈٹ میں درج ہوتی ہے اور وسیلے کا موجودہ نسخہ درکار ہوتا ہے۔", pendingActions: "منظوری کی منتظر کارروائیاں",
    capability: "اختیار", change: "تبدیلی کی قسم", grant: "دینا", revoke: "واپس لینا", submitRequest: "منظوری کے لیے بھیجیں",
    verified: "تصدیق شدہ", suspended: "معطل", revokedStatus: "منسوخ", activate: "فعال کریں", deactivate: "غیر فعال کریں",
    requestApproval: "حذف کی منظوری مانگیں", verificationMethod: "تصدیق کا طریقہ", recordVerification: "شناخت کی تصدیق درج کریں", retryExecution: "جسمانی حذف دوبارہ چلائیں", identityRequired: "پہلے شناخت کی آزادانہ تصدیق مکمل کریں۔", legalHold: "فعال قانونی پابندی حذف کو روکتی ہے۔",
    approve: "منظور کریں", deny: "انکار کریں", reject: "مسترد کریں", execute: "منظور شدہ کارروائی چلائیں", reason: "فیصلے کی وجہ",
    reasonPolicy: "پالیسی کی شرائط کی تصدیق ہو گئی", reasonEvidence: "ثبوت ناکافی ہیں", reasonConflict: "مفادات کا ٹکراؤ",
    working: "کارروائی درج ہو رہی ہے…", success: "کارروائی درج ہو گئی", successBody: "سرور نے آڈٹ شدہ کارروائی قبول کی اور منظر تازہ کر دیا۔", conflict: "ڈیٹا بدل گیا", conflictBody: "نیا نسخہ لوڈ ہوا ہے۔ دوبارہ فیصلہ کرنے سے پہلے اسے دیکھیں۔",
  },
  so: {
    title: "Tallaabooyinka maamulka", intro: "Tallaabo kasta waa la diiwaangeliyaa waxayna u baahan tahay nooca hadda ee kheyraadka.", pendingActions: "Tallaabooyin sugaya oggolaansho",
    capability: "Awood", change: "Nooca isbeddelka", grant: "Sii", revoke: "Ka noqo", submitRequest: "U dir oggolaansho",
    verified: "La xaqiijiyey", suspended: "La hakiyey", revokedStatus: "Laga noqday", activate: "Hawl geli", deactivate: "Hawl ka saar",
    requestApproval: "Codso oggolaanshaha tirtiridda", verificationMethod: "Habka xaqiijinta", recordVerification: "Diiwaangeli xaqiijinta aqoonsiga", retryExecution: "Ku celi tirtiridda jirka", identityRequired: "Marka hore dhammaystir xaqiijinta aqoonsiga ee madaxbannaan.", legalHold: "Haynta sharciga ee firfircoon ayaa joojinaysa tirtiridda.",
    approve: "Oggolow", deny: "Diid", reject: "Ka reeb", execute: "Fulinta tallaabada la oggolaaday", reason: "Sababta go’aanka",
    reasonPolicy: "Shuruudaha siyaasadda waa la xaqiijiyey", reasonEvidence: "Caddeyn kuma filna", reasonConflict: "Iskahorimaad daneed",
    working: "Tallaabada waa la diiwaangelinayaa…", success: "Tallaabada waa la diiwaangeliyey", successBody: "Seerfarku wuxuu aqbalay tallaabada la hubiyey, muuqaalkana waa la cusboonaysiiyey.", conflict: "Xogtu way isbeddeshay", conflictBody: "Nooc cusub ayaa la soo raray. Dib u eeg ka hor go’aan kale.",
  },
  am: {
    title: "የአስተዳደር እርምጃዎች", intro: "እያንዳንዱ እርምጃ በኦዲት ይመዘገባል እና የሀብቱን ወቅታዊ ስሪት ይፈልጋል።", pendingActions: "ማጽደቅ የሚጠብቁ እርምጃዎች",
    capability: "ፈቃድ", change: "የለውጥ ዓይነት", grant: "ስጥ", revoke: "ሰርዝ", submitRequest: "ለማጽደቅ ላክ",
    verified: "የተረጋገጠ", suspended: "የታገደ", revokedStatus: "የተሰረዘ", activate: "አግብር", deactivate: "አቦዝን",
    requestApproval: "የመሰረዝ ፈቃድ ጠይቅ", verificationMethod: "የማረጋገጫ ዘዴ", recordVerification: "የማንነት ማረጋገጫን መዝግብ", retryExecution: "አካላዊ መሰረዝን እንደገና ሞክር", identityRequired: "መጀመሪያ ገለልተኛውን የማንነት ማረጋገጫ ያጠናቅቁ።", legalHold: "ንቁ ሕጋዊ እገዳ መሰረዝን ይከለክላል።",
    approve: "አጽድቅ", deny: "ከልክል", reject: "ውድቅ አድርግ", execute: "የጸደቀውን እርምጃ ፈጽም", reason: "የውሳኔ ምክንያት",
    reasonPolicy: "የፖሊሲ መስፈርቶች ተረጋግጠዋል", reasonEvidence: "ማስረጃው በቂ አይደለም", reasonConflict: "የጥቅም ግጭት",
    working: "እርምጃው እየተመዘገበ ነው…", success: "እርምጃው ተመዝግቧል", successBody: "ሰርቨሩ ኦዲት የሚደረግበትን እርምጃ ተቀብሎ እይታውን አድሷል።", conflict: "ውሂቡ ተለውጧል", conflictBody: "አዲስ ስሪት ተጭኗል። እንደገና ከመወሰንዎ በፊት ይመልከቱት።",
  },
} as const satisfies Record<AzylGoLocale, StaffAdminActionMessages>;

export function staffAdminActionMessages(locale: unknown): StaffAdminActionMessages {
  return staffAdminActionCatalogRegistry[resolveAzylGoLocale(locale)];
}
