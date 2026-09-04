import {
  AZYLGO_LOCALE_VALUES,
  resolveAzylGoLocale,
  type AzylGoLocale,
} from "../../lib/azylgo-locale";

export type GovernanceActionMessages = Readonly<{
  title: string;
  intro: string;
  providerKey: string;
  modelKey: string;
  releaseKey: string;
  riskTier: string;
  riskLow: string;
  riskMedium: string;
  riskHigh: string;
  riskProhibited: string;
  promptKey: string;
  version: string;
  template: string;
  schemaKey: string;
  schemaJson: string;
  evaluationKind: string;
  datasetVersion: string;
  modelRelease: string;
  promptRelease: string;
  schemaRelease: string;
  metricsJson: string;
  decision: string;
  createRelease: string;
  recordEvaluation: string;
}>;

const governanceActionBaseCatalogRegistry = Object.freeze({
  pl: { title: "Utwórz wydania AI", intro: "Wydania są niezmienne. Po ocenie wymagają niezależnego zatwierdzenia przed aktywacją.", providerKey: "Klucz dostawcy", modelKey: "Klucz modelu", releaseKey: "Klucz wydania", riskTier: "Poziom ryzyka", promptKey: "Klucz promptu", version: "Wersja", template: "Szablon promptu", schemaKey: "Klucz schematu", schemaJson: "Schemat JSON", evaluationKind: "Rodzaj oceny", datasetVersion: "Wersja zbioru testowego", modelRelease: "Wydanie modelu", promptRelease: "Wydanie promptu", schemaRelease: "Wydanie schematu", metricsJson: "Metryki JSON", decision: "Wynik oceny", createRelease: "Utwórz wydanie", recordEvaluation: "Zapisz ocenę" },
  en: { title: "Create AI releases", intro: "Releases are immutable. After evaluation, independent approval is required before activation.", providerKey: "Provider key", modelKey: "Model key", releaseKey: "Release key", riskTier: "Risk tier", promptKey: "Prompt key", version: "Version", template: "Prompt template", schemaKey: "Schema key", schemaJson: "JSON schema", evaluationKind: "Evaluation kind", datasetVersion: "Dataset version", modelRelease: "Model release", promptRelease: "Prompt release", schemaRelease: "Schema release", metricsJson: "Metrics JSON", decision: "Evaluation result", createRelease: "Create release", recordEvaluation: "Record evaluation" },
  uk: { title: "Створення випусків ШІ", intro: "Випуски незмінні. Після оцінювання для активації потрібне незалежне схвалення.", providerKey: "Ключ постачальника", modelKey: "Ключ моделі", releaseKey: "Ключ випуску", riskTier: "Рівень ризику", promptKey: "Ключ інструкції", version: "Версія", template: "Шаблон інструкції", schemaKey: "Ключ схеми", schemaJson: "Схема JSON", evaluationKind: "Тип оцінювання", datasetVersion: "Версія набору даних", modelRelease: "Випуск моделі", promptRelease: "Випуск інструкції", schemaRelease: "Випуск схеми", metricsJson: "Метрики JSON", decision: "Результат оцінювання", createRelease: "Створити випуск", recordEvaluation: "Записати оцінювання" },
  ru: { title: "Создание выпусков ИИ", intro: "Выпуски неизменяемы. После оценки для активации требуется независимое утверждение.", providerKey: "Ключ поставщика", modelKey: "Ключ модели", releaseKey: "Ключ выпуска", riskTier: "Уровень риска", promptKey: "Ключ инструкции", version: "Версия", template: "Шаблон инструкции", schemaKey: "Ключ схемы", schemaJson: "Схема JSON", evaluationKind: "Тип оценки", datasetVersion: "Версия набора данных", modelRelease: "Выпуск модели", promptRelease: "Выпуск инструкции", schemaRelease: "Выпуск схемы", metricsJson: "Метрики JSON", decision: "Результат оценки", createRelease: "Создать выпуск", recordEvaluation: "Записать оценку" },
  be: { title: "Стварэнне выпускаў ШІ", intro: "Выпускі нязменныя. Пасля ацэнкі для актывацыі патрэбна незалежнае зацвярджэнне.", providerKey: "Ключ пастаўшчыка", modelKey: "Ключ мадэлі", releaseKey: "Ключ выпуску", riskTier: "Узровень рызыкі", promptKey: "Ключ інструкцыі", version: "Версія", template: "Шаблон інструкцыі", schemaKey: "Ключ схемы", schemaJson: "Схема JSON", evaluationKind: "Тып ацэнкі", datasetVersion: "Версія набору даных", modelRelease: "Выпуск мадэлі", promptRelease: "Выпуск інструкцыі", schemaRelease: "Выпуск схемы", metricsJson: "Метрыкі JSON", decision: "Вынік ацэнкі", createRelease: "Стварыць выпуск", recordEvaluation: "Запісаць ацэнку" },
  fr: { title: "Créer des versions d’IA", intro: "Les versions sont immuables. Après l’évaluation, une approbation indépendante est requise avant l’activation.", providerKey: "Clé du fournisseur", modelKey: "Clé du modèle", releaseKey: "Clé de version", riskTier: "Niveau de risque", promptKey: "Clé d’instruction", version: "Version", template: "Modèle d’instruction", schemaKey: "Clé du schéma", schemaJson: "Schéma JSON", evaluationKind: "Type d’évaluation", datasetVersion: "Version du jeu de données", modelRelease: "Version du modèle", promptRelease: "Version de l’instruction", schemaRelease: "Version du schéma", metricsJson: "Mesures JSON", decision: "Résultat de l’évaluation", createRelease: "Créer la version", recordEvaluation: "Enregistrer l’évaluation" },
  ar: { title: "إنشاء إصدارات الذكاء الاصطناعي", intro: "الإصدارات غير قابلة للتغيير. بعد التقييم، تلزم موافقة مستقلة قبل التفعيل.", providerKey: "مفتاح المزوّد", modelKey: "مفتاح النموذج", releaseKey: "مفتاح الإصدار", riskTier: "مستوى المخاطر", promptKey: "مفتاح التعليمات", version: "الإصدار", template: "قالب التعليمات", schemaKey: "مفتاح المخطط", schemaJson: "مخطط JSON", evaluationKind: "نوع التقييم", datasetVersion: "إصدار مجموعة البيانات", modelRelease: "إصدار النموذج", promptRelease: "إصدار التعليمات", schemaRelease: "إصدار المخطط", metricsJson: "مقاييس JSON", decision: "نتيجة التقييم", createRelease: "إنشاء الإصدار", recordEvaluation: "تسجيل التقييم" },
  "fa-AF": { title: "ایجاد نسخه‌های هوش مصنوعی", intro: "نسخه‌ها تغییرناپذیر اند. پس از ارزیابی، پیش از فعال‌سازی تأیید مستقل لازم است.", providerKey: "کلید فراهم‌کننده", modelKey: "کلید مدل", releaseKey: "کلید نسخه", riskTier: "سطح خطر", promptKey: "کلید دستور", version: "نسخه", template: "قالب دستور", schemaKey: "کلید ساختار", schemaJson: "ساختار JSON", evaluationKind: "نوع ارزیابی", datasetVersion: "نسخهٔ مجموعه‌داده", modelRelease: "نسخهٔ مدل", promptRelease: "نسخهٔ دستور", schemaRelease: "نسخهٔ ساختار", metricsJson: "سنجش‌های JSON", decision: "نتیجهٔ ارزیابی", createRelease: "ایجاد نسخه", recordEvaluation: "ثبت ارزیابی" },
  "fa-IR": { title: "ایجاد نسخه‌های هوش مصنوعی", intro: "نسخه‌ها تغییرناپذیرند. پس از ارزیابی، پیش از فعال‌سازی تأیید مستقل لازم است.", providerKey: "کلید ارائه‌دهنده", modelKey: "کلید مدل", releaseKey: "کلید نسخه", riskTier: "سطح ریسک", promptKey: "کلید دستور", version: "نسخه", template: "الگوی دستور", schemaKey: "کلید طرح‌واره", schemaJson: "طرح‌واره JSON", evaluationKind: "نوع ارزیابی", datasetVersion: "نسخهٔ مجموعه‌داده", modelRelease: "نسخهٔ مدل", promptRelease: "نسخهٔ دستور", schemaRelease: "نسخهٔ طرح‌واره", metricsJson: "سنجه‌های JSON", decision: "نتیجهٔ ارزیابی", createRelease: "ایجاد نسخه", recordEvaluation: "ثبت ارزیابی" },
  ps: { title: "د مصنوعي ځیرکتیا نسخې جوړول", intro: "نسخې نه بدلېږي. له ارزونې وروسته د فعالولو لپاره خپلواکه تایید اړین دی.", providerKey: "د برابرونکي کیلي", modelKey: "د ماډل کیلي", releaseKey: "د نسخې کیلي", riskTier: "د خطر کچه", promptKey: "د لارښوونې کیلي", version: "نسخه", template: "د لارښوونې قالب", schemaKey: "د جوړښت کیلي", schemaJson: "د JSON جوړښت", evaluationKind: "د ارزونې ډول", datasetVersion: "د معلوماتو ټولګې نسخه", modelRelease: "د ماډل نسخه", promptRelease: "د لارښوونې نسخه", schemaRelease: "د جوړښت نسخه", metricsJson: "د JSON کچې", decision: "د ارزونې پایله", createRelease: "نسخه جوړه کړئ", recordEvaluation: "ارزونه ثبت کړئ" },
  ur: { title: "مصنوعی ذہانت کی ریلیز بنائیں", intro: "ریلیز تبدیل نہیں ہوتیں۔ جانچ کے بعد فعال کرنے سے پہلے آزاد منظوری درکار ہے۔", providerKey: "فراہم کنندہ کلید", modelKey: "ماڈل کلید", releaseKey: "ریلیز کلید", riskTier: "خطرے کی سطح", promptKey: "ہدایت کی کلید", version: "نسخہ", template: "ہدایت کا سانچہ", schemaKey: "اسکیما کلید", schemaJson: "JSON اسکیما", evaluationKind: "جانچ کی قسم", datasetVersion: "ڈیٹا مجموعے کا نسخہ", modelRelease: "ماڈل ریلیز", promptRelease: "ہدایت ریلیز", schemaRelease: "اسکیما ریلیز", metricsJson: "JSON پیمائشیں", decision: "جانچ کا نتیجہ", createRelease: "ریلیز بنائیں", recordEvaluation: "جانچ درج کریں" },
  so: { title: "Abuur sii-daynnada AI", intro: "Sii-daynnadu ma beddelmaan. Qiimeynta ka dib, oggolaansho madax-bannaan ayaa loo baahan yahay ka hor hawlgelinta.", providerKey: "Furaha adeeg-bixiyaha", modelKey: "Furaha moodeelka", releaseKey: "Furaha sii-daynta", riskTier: "Heerka khatarta", promptKey: "Furaha tilmaanta", version: "Nooca", template: "Qaabka tilmaanta", schemaKey: "Furaha qaab-dhismeedka", schemaJson: "Qaab-dhismeedka JSON", evaluationKind: "Nooca qiimeynta", datasetVersion: "Nooca xog-ururinta", modelRelease: "Sii-daynta moodeelka", promptRelease: "Sii-daynta tilmaanta", schemaRelease: "Sii-daynta qaab-dhismeedka", metricsJson: "Cabbirrada JSON", decision: "Natiijada qiimeynta", createRelease: "Abuur sii-dayn", recordEvaluation: "Diiwaangeli qiimeynta" },
  am: { title: "የAI ልቀቶችን ይፍጠሩ", intro: "ልቀቶች አይቀየሩም። ከግምገማ በኋላ ከማግበር በፊት ገለልተኛ ማጽደቅ ያስፈልጋል።", providerKey: "የአቅራቢ ቁልፍ", modelKey: "የሞዴል ቁልፍ", releaseKey: "የልቀት ቁልፍ", riskTier: "የአደጋ ደረጃ", promptKey: "የመመሪያ ቁልፍ", version: "ስሪት", template: "የመመሪያ አብነት", schemaKey: "የመዋቅር ቁልፍ", schemaJson: "የJSON መዋቅር", evaluationKind: "የግምገማ ዓይነት", datasetVersion: "የውሂብ ስብስብ ስሪት", modelRelease: "የሞዴል ልቀት", promptRelease: "የመመሪያ ልቀት", schemaRelease: "የመዋቅር ልቀት", metricsJson: "የJSON መለኪያዎች", decision: "የግምገማ ውጤት", createRelease: "ልቀት ይፍጠሩ", recordEvaluation: "ግምገማውን ይመዝግቡ" },
} satisfies Readonly<Record<AzylGoLocale, Omit<GovernanceActionMessages,
  "riskLow" | "riskMedium" | "riskHigh" | "riskProhibited">>>);

const governanceRiskLabels = Object.freeze({
  pl: { riskLow: "Niskie", riskMedium: "Średnie", riskHigh: "Wysokie", riskProhibited: "Zabronione" },
  en: { riskLow: "Low", riskMedium: "Medium", riskHigh: "High", riskProhibited: "Prohibited" },
  uk: { riskLow: "Низький", riskMedium: "Середній", riskHigh: "Високий", riskProhibited: "Заборонений" },
  ru: { riskLow: "Низкий", riskMedium: "Средний", riskHigh: "Высокий", riskProhibited: "Запрещённый" },
  be: { riskLow: "Нізкая", riskMedium: "Сярэдняя", riskHigh: "Высокая", riskProhibited: "Забароненая" },
  fr: { riskLow: "Faible", riskMedium: "Modéré", riskHigh: "Élevé", riskProhibited: "Interdit" },
  ar: { riskLow: "منخفض", riskMedium: "متوسط", riskHigh: "مرتفع", riskProhibited: "محظور" },
  "fa-AF": { riskLow: "کم", riskMedium: "متوسط", riskHigh: "زیاد", riskProhibited: "ممنوع" },
  "fa-IR": { riskLow: "کم", riskMedium: "متوسط", riskHigh: "زیاد", riskProhibited: "ممنوع" },
  ps: { riskLow: "ټیټ", riskMedium: "منځنی", riskHigh: "لوړ", riskProhibited: "منع شوی" },
  ur: { riskLow: "کم", riskMedium: "درمیانہ", riskHigh: "زیادہ", riskProhibited: "ممنوع" },
  so: { riskLow: "Hoose", riskMedium: "Dhexdhexaad", riskHigh: "Sare", riskProhibited: "Mamnuuc" },
  am: { riskLow: "ዝቅተኛ", riskMedium: "መካከለኛ", riskHigh: "ከፍተኛ", riskProhibited: "የተከለከለ" },
} satisfies Readonly<Record<AzylGoLocale, Pick<GovernanceActionMessages,
  "riskLow" | "riskMedium" | "riskHigh" | "riskProhibited">>>);

export const governanceActionCatalogRegistry = Object.freeze(Object.fromEntries(
  AZYLGO_LOCALE_VALUES.map((locale) => [locale, {
    ...governanceActionBaseCatalogRegistry[locale],
    ...governanceRiskLabels[locale],
  }]),
)) as Readonly<Record<AzylGoLocale, GovernanceActionMessages>>;

export const GOVERNANCE_ACTIONS_UNTRANSLATED_ENGLISH_WHITELIST = ["version"] as const;

export function governanceActionMessages(locale: unknown): GovernanceActionMessages {
  return governanceActionCatalogRegistry[resolveAzylGoLocale(locale)];
}
