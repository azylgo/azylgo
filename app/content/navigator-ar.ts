import type { navigatorPl } from "./navigator-pl";
import { LEGAL_SOURCES } from "../../lib/legal-assurance";
import { AZYLGO_RELEASE } from "../../lib/release";

type DeepStrings<T> = T extends string
  ? string
  : T extends readonly (infer Item)[]
    ? readonly DeepStrings<Item>[]
    : T extends object
      ? { [Key in keyof T]: DeepStrings<T[Key]> }
      : T;

type NavigatorMessages = DeepStrings<typeof navigatorPl>;

const yesNoUnknown = [
  { value: "yes", label: "نعم" },
  { value: "no", label: "لا" },
  { value: "unknown", label: "لا أعرف" },
] as const;
const yesNo = yesNoUnknown.slice(0, 2);

export const navigatorAr = {
  ui: {
    languageShort: "AR",
    backHome: "الصفحة الرئيسية",
    status: "الموجّه",
    version: `AzylGo ${AZYLGO_RELEASE} · العربية`,
    chooseLanguage: "اختر اللغة",
    chooseLanguageLead: "اختر اللغة التي تريد استخدامها في التقييم القصير لوضعك.",
    languageNote: "نعرض أسماء اللغات من دون أعلام. ينطبق الاختيار على هذه الصفحة المفتوحة فقط ولا يتم حفظه.",
    changeLanguage: "تغيير اللغة",
    officialDocumentsPolish: "الوثائق الرسمية وأقسام الحساب المحمية متاحة حالياً باللغة البولندية.",
    welcomeEyebrow: "مساعدة من دون حساب",
    welcomeTitle: "لنبدأ بالتحقق مما إذا كان هناك ما يتطلب إجراءً فورياً.",
    welcomeLead: "تساعد خمسة أسئلة قصيرة على اكتشاف الخطر المباشر أو الموعد العاجل أو خطر الترحيل أو عدم توفر مكان آمن للنوم والاحتياجات الأساسية.",
    welcomeTrust: [
      "من دون اسم أو رقم قضية أو وصف حر لما حدث.",
      "من دون رفع وثائق أو إنشاء حساب أو حفظ الإجابات.",
      "نحدد الخطر العاجل أولاً، ثم نعطيك خطوة تالية واحدة واضحة.",
    ],
    startSafety: "تحقق من الخطر العاجل",
    notEmergencyService: "AzylGo ليست خدمة طوارئ ولا مكتب محاماة، ولا تضمن نتيجة القضية.",
    startTitle: "ماذا حدث؟",
    startLead: "اختر الوضع الأقرب إلى ما تحتاج إليه الآن.",
    privacyTitle: "من دون حفظ البيانات",
    privacyText: "لا نطلب بيانات تعريفية أو وثائق. تبقى الإجابات في ذاكرة هذه الصفحة فقط وتختفي عند تحديثها أو إغلاقها.",
    choose: "اختر إجابة",
    question: "السؤال",
    of: "من",
    back: "رجوع",
    restart: "ابدأ من جديد",
    result: "خطوتك التالية",
    findings: "ما الذي تشير إليه إجاباتك",
    actions: "ما الذي ينبغي فعله الآن",
    documents: "ما الذي ينبغي تحضيره",
    sources: "المصادر الرسمية",
    sourceReviewed: "تم التحقق",
    sourceOpen: "افتح المصدر",
    copy: "نسخ الملخص",
    copied: "تم النسخ",
    copyFailed: "تعذر النسخ",
    urgent: "عاجل",
    important: "مهم",
    standard: "خطة العمل",
    humanNote: "ينظم AzylGo المعلومات، لكنه لا يحل محل المحامي أو الطبيب أو خدمات الطوارئ.",
    summaryTitle: "ملخص AzylGo",
    answers: "الإجابات",
    summaryActions: "الخطوات التالية",
    continueInAccount: "سجّل الدخول وتابع بأمان",
    createAccount: "إنشاء حساب",
    accountNote: "لا تحتاج إلى حساب إلا لحفظ القضية والوثائق والمواعيد والعمل على المراسلات.",
  },
  safety: {
    questionEyebrow: "السلامة أولاً",
    questions: [
      { id: "immediateDanger", label: "هل هناك شخص مصاب الآن، أو هل تتعرض للتهديد بالعنف، أو تحتاج إلى طبيب بشكل عاجل، أو تخشى أن تؤذي نفسك؟", hint: "أجب فقط بالقدر الذي يمكنك الإجابة عنه بأمان. لا نطلب وصف ما حدث.", options: [{ value: "yes", label: "نعم" }, { value: "no", label: "لا" }, { value: "preferNot", label: "أفضل عدم الإجابة" }] },
      { id: "removalSoon", label: "هل يمكن أن يحدث الترحيل أو النقل اليوم أو قريباً جداً؟", options: yesNoUnknown },
      { id: "deadlineSoon", label: "هل قد تتطلب رسالة أو قرار إجراءً اليوم أو غداً، أو أنك لا تعرف الموعد النهائي؟", hint: "لا يحسب الموجّه المواعيد القانونية. يجب أن يراجع شخص مختص الوثيقة الكاملة والتعليمات.", options: yesNoUnknown },
      { id: "safeTonight", label: "هل لديك مكان آمن للنوم الليلة؟", options: yesNoUnknown },
      { id: "essentials", label: "هل لديك الأدوية والطعام اللازمان ووسيلة للوصول إلى مكان آمن خلال الساعات الأربع والعشرين القادمة؟", options: yesNoUnknown },
    ],
    result: {
      criticalTitle: "اطلب المساعدة العاجلة أولاً.",
      criticalLead: "تشير إجابتك إلى احتمال وجود خطر مباشر. لا تنتظر بقية أسئلة الموجّه.",
      urgentTitle: "يتطلب هذا الوضع إجراءً اليوم.",
      urgentLead: "نحن لا نقرر النتيجة القانونية. نوضح أول جهة اتصال أكثر أماناً بناءً على إجاباتك.",
      clearTitle: "يمكنك متابعة تحديد المشكلة.",
      clearLead: "لم يظهر في إجاباتك ما يستدعي إيقاف التقييم. إذا تغير الوضع، عد إلى فحص الخطر.",
      continue: "متابعة التقييم",
      continueAfterEmergency: "تابع فقط إذا كان ذلك آمناً لك",
      signalsTitle: "لماذا تأتي هذه الخطوة أولاً",
      signals: {
        immediateDanger: "قد يوجد خطر مباشر على الحياة أو الصحة أو السلامة.", uncertainDanger: "لا يمكن استبعاد وجود خطر مباشر.", removalSoon: "قد يحدث الترحيل أو النقل قريباً جداً.", uncertainRemoval: "لا يُعرف إن كان الترحيل أو النقل سيحدث قريباً.", deadlineSoon: "قد تتطلب الرسالة أو القرار إجراءً اليوم أو غداً.", uncertainDeadline: "الموعد النهائي الوارد في الرسالة أو القرار غير معروف.", noSafeSleep: "لا يوجد تأكيد لمكان آمن للنوم اليوم.", uncertainSleep: "لا يُعرف إن كان مكان النوم الآمن متوفراً اليوم.", essentialsMissing: "هناك نقص في الدواء أو الطعام أو النقل الآمن خلال الساعات الأربع والعشرين القادمة.", uncertainEssentials: "لا يُعرف إن كانت الاحتياجات الأساسية مؤمّنة خلال الساعات الأربع والعشرين القادمة.", none: "لم يظهر خطر مباشر أو موعد عاجل أو نقص في الاحتياجات الأساسية.",
      },
      actions: {
        callEmergency: "إذا كان ذلك آمناً، اتصل بالرقم 112 أو اطلب من شخص موجود أو من الموظفين طلب المساعدة فوراً.",
        contactLegalHelp: "تواصل اليوم مع محامٍ أو مركز موثوق للمساعدة القانونية المجانية واعرض الرسالة كاملة. لا تنتظر نتيجة الموجّه.",
        contactSocialHelp: "تواصل اليوم مع مركز المساعدة الاجتماعية المحلي أو منظمة موثوقة لتأمين السكن أو الدواء أو الطعام.",
        continueDiagnosis: "تابع تحديد المشكلة. لا تذكر بيانات شخصية أو محتوى الوثائق.",
      },
      actionCtas: { callEmergency: "اتصل بالرقم 112", contactLegalHelp: "ابحث عن مساعدة قانونية مجانية", contactSocialHelp: "تحقق من المساعدة الاجتماعية", continueDiagnosis: "متابعة التقييم" },
    },
  },
  issues: {
    money: { label: "لم تصل المساعدة المالية", description: "الإعانة أو تغيير العنوان أو مشكلة في المراسلات.", mark: "750 zł", tone: "standard" },
    decision: { label: "تلقيت قراراً سلبياً", description: "قد يكون الموعد قد بدأ. نتحقق أولاً من التبليغ واكتمال الوثيقة.", mark: "!", tone: "urgent" },
    detention: { label: "أنا محتجز", description: "الصحة والترحيل والتواصل مع المقربين والوصول إلى المساعدة القانونية.", mark: "⌂", tone: "urgent" },
    complex: { label: "لدي عدة مشكلات معاً", description: "السكن والطعام والعمل والوثائق والرسائل والمواعيد في خطة واحدة.", mark: "↗", tone: "important" },
  },
  questions: {
    money: [
      { id: "application", label: "هل قدمت طلباً للحصول على المساعدة المالية؟", hint: "المقصود هو الإعانة الشهرية من مكتب شؤون الأجانب.", options: yesNoUnknown },
      { id: "receivedBefore", label: "هل كنت تتلقى هذه الأموال من قبل؟", options: yesNoUnknown },
      { id: "moved", label: "هل غيرت مكان سكنك منذ تقديم الطلب أو منذ آخر دفعة؟", options: yesNoUnknown },
      { id: "addressReported", label: "هل أبلغت مكتب شؤون الأجانب بالعنوان الجديد؟", hint: "إذا لم تنتقل، اختر «لا ينطبق».", options: [...yesNoUnknown, { value: "notApplicable", label: "لا ينطبق" }] },
      { id: "letters", label: "هل تلقيت مؤخراً رسالة أو إشعاراً عن بريد لم يتم تسليمه؟", options: yesNoUnknown },
      { id: "basicNeeds", label: "هل يعني نقص المال أنك لا تملك اليوم طعاماً أو مكاناً آمناً للنوم؟", options: yesNo },
    ],
    decision: [
      { id: "receivedWhen", label: "متى استلمت القرار فعلياً؟", hint: "المهم هو تاريخ التبليغ، وليس فقط التاريخ المطبوع على القرار.", options: [{ value: "today", label: "اليوم" }, { value: "threeDays", label: "منذ 1–3 أيام" }, { value: "sevenDays", label: "منذ 4–7 أيام" }, { value: "older", label: "منذ أكثر من أسبوع" }, { value: "unknown", label: "لا أعرف" }] },
      { id: "allPages", label: "هل لديك صور لجميع صفحات القرار، بما في ذلك تعليمات الطعن والصفحة الأخيرة؟", options: yesNoUnknown },
      { id: "envelope", label: "هل لديك الظرف أو إثبات التبليغ؟", options: yesNoUnknown },
      { id: "detained", label: "هل أنت الآن في مركز حراسة أو مركز احتجاز للأجانب؟", options: yesNo },
      { id: "removal", label: "هل أُبلغت بترحيل مخطط له أو بموعد المغادرة؟", options: yesNoUnknown },
    ],
    detention: [
      { id: "removal", label: "هل تعرف تاريخ الترحيل المخطط له أو نقلك إلى المطار؟", options: yesNoUnknown },
      { id: "medical", label: "هل تحتاج الآن إلى مساعدة طبية عاجلة؟", options: yesNo },
      { id: "selfHarm", label: "هل تخشى أن تؤذي نفسك؟", hint: "إذا كانت الإجابة نعم، أخبر الموظفين فوراً واطلب طبيباً.", options: [...yesNo, { value: "preferNot", label: "أفضل عدم الإجابة" }] },
      { id: "contact", label: "هل يمكنك التواصل مع محامٍ أو شخص قريب أو منظمة موثوقة؟", options: [{ value: "yes", label: "نعم" }, { value: "limited", label: "أحياناً فقط" }, { value: "no", label: "لا" }] },
      { id: "documents", label: "هل لديك القرارات وأوامر المحكمة ورقم قضيتك؟", options: yesNoUnknown },
    ],
    complex: [
      { id: "housing", label: "هل لديك مكان آمن للنوم الليلة؟", options: yesNoUnknown },
      { id: "essentials", label: "هل لديك طعام واحتياجات أساسية لليومين القادمين؟", options: yesNoUnknown },
      { id: "officialLetter", label: "هل تلقيت رسالة أو قراراً أو استدعاءً لا تفهمه؟", options: yesNoUnknown },
      { id: "documents", label: "ما وضع وثائقك؟", options: [{ value: "ok", label: "لدي الوثائق" }, { value: "lost", label: "فُقدت" }, { value: "expiring", label: "ستنتهي صلاحيتها قريباً" }, { value: "unknown", label: "لا أعرف" }] },
      { id: "work", label: "هل فقدت مؤخراً عملك أو السكن الذي كان يوفره صاحب العمل؟", options: [...yesNoUnknown, { value: "notApplicable", label: "لا ينطبق" }] },
      { id: "payments", label: "هل تتلقى مساعدة مالية شهرية من مكتب شؤون الأجانب؟", options: [...yesNoUnknown, { value: "stopped", label: "توقفت الدفعات" }] },
    ],
  },
  results: {
    moneyTitle: "تحقق من الطلب والعنوان والمراسلات.", moneyLead: "قد يكون لتوقف الدفعة عدة أسباب. تشير إجاباتك إلى ما ينبغي التحقق منه أولاً.", noApplication: "ربما لم يتم تقديم طلب المساعدة المالية.", applicationUnknown: "لا يوجد تأكيد بأن المكتب لديه طلب المساعدة المالية.", addressRisk: "ربما لم يتم الإبلاغ عن العنوان الجديد بشكل صحيح بعد الانتقال.", letterRisk: "قد تتضمن مراسلات المكتب سبب توقف الدفعات.", unclearCause: "لا يمكن تحديد السبب بثقة من هذه الإجابات وحدها.", urgentNeeds: "تسبب الدفعة المفقودة مشكلة عاجلة في الطعام أو السكن.", apply: "حضّر طلب المساعدة المالية أو تأكد من تقديمه.", reportAddress: "حضّر إشعاراً بالعنوان الحالي إلى مكتب شؤون الأجانب.", checkLetter: "التقط صوراً واضحة لجميع الرسائل والأظرف التي تلقيتها.", arrears: "إذا بقي السبب غير واضح، حضّر طلباً لتحديد السبب ودفع المبالغ المتأخرة.", emergencySupport: "تواصل اليوم مع منظمة موثوقة بشأن الطعام أو مكان آمن للنوم.", moneyDocs: ["بطاقة TZTC", "قرار الحماية", "الرسائل والأظرف", "إثبات العنوان الحالي"],
    decisionTitle: "لا تنتظر قبل عرض القرار على محامٍ.", decisionLead: "قد يبدأ الموعد بعد تبليغ القرار السلبي. لا يحسب النظام الموعد من دون تعليمات الطعن.", oldDecision: "تم تبليغ القرار منذ أكثر من أسبوع، ويحتاج الموعد إلى تقييم فوري.", dateUnknown: "تاريخ التبليغ الفعلي غير معروف.", missingPages: "لا يوجد تأكيد بأن جميع صفحات القرار وتعليمات الطعن متوفرة.", missingEnvelope: "الظرف أو إثبات التبليغ مفقود، وقد يساعد في تحديد التاريخ.", removalRisk: "توجد معلومات عن ترحيل أو مغادرة.", photographDecision: "التقط صوراً لكل صفحة من القرار وتعليمات الطعن والتواقيع والمرفقات.", preserveEnvelope: "احتفظ بالظرف أو إثبات التبليغ والتقط صورة له.", lawyerToday: "أرسل المجموعة كاملة اليوم إلى محامٍ أو منظمة واطلب حساب الموعد.", removalAction: "نبّه المحامي بوضوح إلى معلومات الترحيل أو المغادرة المخطط لها.", decisionDocs: ["جميع صفحات القرار", "تعليمات الطعن", "الظرف أو إثبات التبليغ", "رقم القضية"],
    detentionTitle: "السلامة والمواعيد العاجلة أولاً.", detentionLead: "في الاحتجاز، من المهم توثيق الخطر بسرعة والتواصل وإرسال القرارات.", medicalRisk: "تحتاج إلى مساعدة طبية عاجلة.", selfHarmRisk: "أشرت إلى خطر إيذاء نفسك.", noContact: "لا يمكنك التواصل بحرية مع محامٍ أو شخص موثوق.", noDocuments: "ليست لديك مجموعة كاملة من القرارات أو أوامر المحكمة أو رقم القضية.", tellStaff: "أخبر الموظفين فوراً أنك تحتاج إلى طبيب واطلب تسجيل طلبك.", immediateDanger: "إذا كان هناك خطر مباشر على الحياة، اطلب فوراً الاتصال بالرقم 112.", contactTrusted: "اطلب التواصل مع محامٍ أو شخص قريب أو منظمة موثوقة.", collectDetentionDocs: "اجمع القرارات وأوامر المحكمة ورقم القضية ومعلومات الترحيل المخطط له.", detentionDocs: ["القرارات وأوامر المحكمة", "رقم القضية", "وثيقة طبية أو قائمة الأدوية", "معلومات الترحيل"],
    complexTitle: "أمّن وضعك اليوم أولاً.", complexLead: "ترتب الخطة الأولويات: السلامة، ثم المواعيد، ثم الوثائق والإعانات والعمل.", noHousing: "لا يوجد تأكيد لمكان آمن للنوم اليوم.", noEssentials: "لا يتوفر الطعام أو الاحتياجات الأساسية للأيام القادمة.", officialLetter: "لديك رسالة غير مفهومة قد تتضمن موعداً أو التزاماً.", lostDocuments: "فُقدت الوثائق.", expiringDocuments: "ستنتهي صلاحية الوثائق قريباً.", lostWork: "قد يؤدي فقدان العمل أيضاً إلى فقدان السكن أو المال.", stoppedPayments: "توقفت الدفعات الشهرية.", secureHousing: "تواصل اليوم مع منظمة أو مكان إقامة آمن.", secureFood: "أبلغ عن الحاجة العاجلة للطعام والاحتياجات الأساسية للساعات الثماني والأربعين القادمة.", inspectLetter: "التقط صوراً لجميع صفحات الرسالة والظرف، وتحقق من الموعد مع محامٍ أو منظمة.", recoverDocuments: "أبلغ عن فقدان الوثائق وحدد أي وثيقة يجب استبدالها أولاً.", renewDocuments: "تحقق من تواريخ الصلاحية وابدأ الإجراء المناسب قبل انتهائها.", workPlan: "افصل مشكلة فقدان العمل عن السكن والتأمين وقانونية العمل.", paymentPlan: "ابدأ فحصاً منفصلاً لتوقف الدفعة: الطلب والعنوان والمراسلات.", complexDocs: ["بطاقة TZTC ووثائق أخرى", "الرسائل والأظرف", "تواريخ الصلاحية", "معلومات السكن والعمل"],
  },
  sources: {
    emergency112: { label: "رقم الطوارئ 112 — معلومات رسمية", href: LEGAL_SOURCES.emergency112.url, reviewedAt: LEGAL_SOURCES.emergency112.reviewedAt },
    freeLegalHelp: { label: "المساعدة القانونية المجانية — معلومات وحجز", href: LEGAL_SOURCES.freeLegalHelp.url, reviewedAt: LEGAL_SOURCES.freeLegalHelp.reviewedAt },
    udscDecision: { label: "مكتب شؤون الأجانب — قرار الحماية", href: LEGAL_SOURCES.udscDecision.url, reviewedAt: LEGAL_SOURCES.udscDecision.reviewedAt },
    udscLegalAid: { label: "مكتب شؤون الأجانب — المساعدة القانونية المجانية", href: LEGAL_SOURCES.udscLegalAid.url, reviewedAt: LEGAL_SOURCES.udscLegalAid.reviewedAt },
    udscRights: { label: "مكتب شؤون الأجانب — حقوق وواجبات طالب الحماية", href: LEGAL_SOURCES.udscRights.url, reviewedAt: LEGAL_SOURCES.udscRights.reviewedAt },
    socialAssistance: { label: "المساعدة الاجتماعية — معلومات رسمية", href: LEGAL_SOURCES.socialAssistance.url, reviewedAt: LEGAL_SOURCES.socialAssistance.reviewedAt },
    udscSocialSupport: { label: "مكتب شؤون الأجانب — الدعم الاجتماعي أثناء إجراءات اللجوء", href: LEGAL_SOURCES.udscSocialSupport.url, reviewedAt: LEGAL_SOURCES.udscSocialSupport.reviewedAt },
  },
} as const satisfies NavigatorMessages;
