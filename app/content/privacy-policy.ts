import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { messagesWithEnglishFallback } from "../../lib/i18n";
// The binding Polish document stays in privacy-policy-pl.ts because the
// private-AI DPIA approval record references that exact path and digest.
import { privacyPolicyPl as fixedPolishPrivacyPolicyDocument } from "./privacy-policy-pl";

export const fixedPolishPrivacyPolicy = fixedPolishPrivacyPolicyDocument;

export type PrivacyPolicyShellMessages = {
  metadata: { title: string; description: string };
  navigation: { homeAriaLabel: string; logoAlt: string; homeLabel: string };
  languageNotice: { eyebrow: string; title: string; body: string };
};

export const privacyPolicyShellLocaleRegistry = {
  en: {
    metadata: { title: "Privacy policy | AzylGo", description: "How AzylGo collects, uses, stores, and protects personal data." },
    navigation: { homeAriaLabel: "AzylGo home page", logoAlt: "AzylGo", homeLabel: "Back to home" },
    languageNotice: { eyebrow: "DOCUMENT LANGUAGE", title: "The binding policy below is in Polish.", body: "The surrounding controls use your interface language. We keep the legal document in its approved Polish version and do not silently replace it with an unreviewed translation." },
  },
  pl: {
    metadata: { title: "Polityka prywatności | AzylGo", description: "Jak AzylGo zbiera, wykorzystuje, przechowuje i chroni dane osobowe." },
    navigation: { homeAriaLabel: "AzylGo — strona główna", logoAlt: "AzylGo", homeLabel: "Wróć na stronę główną" },
    languageNotice: { eyebrow: "JĘZYK DOKUMENTU", title: "Poniżej znajduje się wiążąca polityka w języku polskim.", body: "Elementy nawigacji są w wybranym języku interfejsu. Dokument prawny pozostaje w zatwierdzonej wersji polskiej i nie zastępujemy go po cichu niesprawdzonym tłumaczeniem." },
  },
  uk: {
    metadata: { title: "Політика конфіденційності | AzylGo", description: "Як AzylGo збирає, використовує, зберігає та захищає персональні дані." },
    navigation: { homeAriaLabel: "Головна сторінка AzylGo", logoAlt: "AzylGo", homeLabel: "Повернутися на головну" },
    languageNotice: { eyebrow: "МОВА ДОКУМЕНТА", title: "Нижче наведено чинну політику польською мовою.", body: "Навігація відображається мовою вашого інтерфейсу. Юридичний документ зберігається у затвердженій польській версії; ми не підміняємо її неперевіреним перекладом." },
  },
  ru: {
    metadata: { title: "Политика конфиденциальности | AzylGo", description: "Как AzylGo собирает, использует, хранит и защищает персональные данные." },
    navigation: { homeAriaLabel: "Главная страница AzylGo", logoAlt: "AzylGo", homeLabel: "Вернуться на главную" },
    languageNotice: { eyebrow: "ЯЗЫК ДОКУМЕНТА", title: "Ниже приведена действующая политика на польском языке.", body: "Навигация показана на языке вашего интерфейса. Юридический документ остаётся в утверждённой польской версии; мы не подменяем её непроверенным переводом." },
  },
  be: {
    metadata: { title: "Палітыка прыватнасці | AzylGo", description: "Як AzylGo збірае, выкарыстоўвае, захоўвае і абараняе персанальныя даныя." },
    navigation: { homeAriaLabel: "Галоўная старонка AzylGo", logoAlt: "AzylGo", homeLabel: "Вярнуцца на галоўную" },
    languageNotice: { eyebrow: "МОВА ДАКУМЕНТА", title: "Ніжэй пададзена дзейная палітыка на польскай мове.", body: "Навігацыя паказана на мове вашага інтэрфейсу. Юрыдычны дакумент застаецца ў зацверджанай польскай версіі; мы не замяняем яе неправераным перакладам." },
  },
  fr: {
    metadata: { title: "Politique de confidentialité | AzylGo", description: "Comment AzylGo collecte, utilise, conserve et protège les données personnelles." },
    navigation: { homeAriaLabel: "Accueil AzylGo", logoAlt: "AzylGo", homeLabel: "Retour à l’accueil" },
    languageNotice: { eyebrow: "LANGUE DU DOCUMENT", title: "La politique faisant foi ci-dessous est en polonais.", body: "La navigation utilise la langue de votre interface. Le document juridique reste dans sa version polonaise approuvée et n’est pas remplacé silencieusement par une traduction non vérifiée." },
  },
  ar: {
    metadata: { title: "سياسة الخصوصية | AzylGo", description: "كيفية جمع AzylGo للبيانات الشخصية واستخدامها وحفظها وحمايتها." },
    navigation: { homeAriaLabel: "الصفحة الرئيسية لـ AzylGo", logoAlt: "AzylGo", homeLabel: "العودة إلى الصفحة الرئيسية" },
    languageNotice: { eyebrow: "لغة الوثيقة", title: "السياسة الملزمة أدناه مكتوبة باللغة البولندية.", body: "تظهر عناصر التنقل بلغة واجهتك. نُبقي الوثيقة القانونية في نسختها البولندية المعتمدة ولا نستبدلها بصمت بترجمة غير مُراجعة." },
  },
  "fa-AF": {
    metadata: { title: "سیاست محرمیت | AzylGo", description: "چگونگی جمع‌آوری، استفاده، نگهداری و حفاظت اطلاعات شخصی توسط AzylGo." },
    navigation: { homeAriaLabel: "صفحۀ اصلی AzylGo", logoAlt: "AzylGo", homeLabel: "بازگشت به صفحۀ اصلی" },
    languageNotice: { eyebrow: "زبان سند", title: "سیاست معتبر زیر به زبان پولندی است.", body: "بخش‌های راهبری به زبان رابط شما نمایش داده می‌شود. سند حقوقی در نسخۀ تأییدشدۀ پولندی باقی می‌ماند و آن را پنهانی با ترجمۀ بازبینی‌نشده عوض نمی‌کنیم." },
  },
  "fa-IR": {
    metadata: { title: "سیاست حفظ حریم خصوصی | AzylGo", description: "نحوۀ جمع‌آوری، استفاده، نگهداری و حفاظت از داده‌های شخصی توسط AzylGo." },
    navigation: { homeAriaLabel: "صفحۀ اصلی AzylGo", logoAlt: "AzylGo", homeLabel: "بازگشت به صفحۀ اصلی" },
    languageNotice: { eyebrow: "زبان سند", title: "سیاست معتبر زیر به زبان لهستانی است.", body: "بخش‌های ناوبری به زبان رابط شما نمایش داده می‌شوند. سند حقوقی در نسخۀ تأییدشدۀ لهستانی باقی می‌ماند و بی‌اطلاع شما با ترجمه‌ای بازبینی‌نشده جایگزین نمی‌شود." },
  },
  ps: {
    metadata: { title: "د محرمیت تګلاره | AzylGo", description: "AzylGo څنګه شخصي معلومات راټولوي، کاروي، ساتي او خوندي کوي." },
    navigation: { homeAriaLabel: "د AzylGo کورپاڼه", logoAlt: "AzylGo", homeLabel: "کورپاڼې ته ستنېدل" },
    languageNotice: { eyebrow: "د سند ژبه", title: "لاندې نافذه تګلاره په پولنډي ژبه ده.", body: "لارموندنه ستاسو د انټرېفس په ژبه ښکاري. حقوقي سند په خپلې تایید شوې پولنډي بڼې کې ساتو او په پټه یې له نه‌کتل شوې ژباړې سره نه بدلوو." },
  },
  ur: {
    metadata: { title: "رازداری کی پالیسی | AzylGo", description: "AzylGo ذاتی ڈیٹا کیسے جمع، استعمال، محفوظ اور اس کی حفاظت کرتا ہے۔" },
    navigation: { homeAriaLabel: "AzylGo کا ہوم پیج", logoAlt: "AzylGo", homeLabel: "ہوم پیج پر واپس جائیں" },
    languageNotice: { eyebrow: "دستاویز کی زبان", title: "ذیل کی نافذ پالیسی پولش زبان میں ہے۔", body: "رہنمائی کے بٹن آپ کی انٹرفیس زبان میں ہیں۔ قانونی دستاویز اپنی منظور شدہ پولش شکل میں رہتی ہے اور ہم اسے خاموشی سے غیر جانچ شدہ ترجمے سے تبدیل نہیں کرتے۔" },
  },
  so: {
    metadata: { title: "Siyaasadda asturnaanta | AzylGo", description: "Sida AzylGo u ururiyo, u isticmaalo, u kaydiyo una ilaaliyo xogta shakhsiga." },
    navigation: { homeAriaLabel: "Bogga hore ee AzylGo", logoAlt: "AzylGo", homeLabel: "Ku noqo bogga hore" },
    languageNotice: { eyebrow: "LUQADDA DUKUMENTIGA", title: "Siyaasadda dhaqan-galka ah ee hoose waxay ku qoran tahay Boolish.", body: "Hagistu waxay ku muuqataa luqadda aad u dooratay interfazka. Dukumentiga sharcigu wuxuu ku sii jiraa nuqulkiisa Boolishka ee la ansixiyey, mana ku beddelayno si qarsoodi ah turjumaad aan la hubin." },
  },
  am: {
    metadata: { title: "የግላዊነት ፖሊሲ | AzylGo", description: "AzylGo የግል መረጃን እንዴት እንደሚሰበስብ፣ እንደሚጠቀም፣ እንደሚያከማችና እንደሚጠብቅ።" },
    navigation: { homeAriaLabel: "የAzylGo መነሻ ገጽ", logoAlt: "AzylGo", homeLabel: "ወደ መነሻ ገጽ ተመለስ" },
    languageNotice: { eyebrow: "የሰነዱ ቋንቋ", title: "ከታች ያለው ተፈጻሚ ፖሊሲ በፖላንድኛ ነው።", body: "የመዳረሻ መቆጣጠሪያዎች በመገናኛዎ ቋንቋ ይታያሉ። ሕጋዊውን ሰነድ በጸደቀው የፖላንድኛ ቅጂ እናቆየዋለን፤ ባልተገመገመ ትርጉም በድብቅ አንተካውም።" },
  },
} as const satisfies Record<AzylGoLocale, PrivacyPolicyShellMessages>;

export function privacyPolicyShellMessages(locale: AzylGoLocale): PrivacyPolicyShellMessages {
  return messagesWithEnglishFallback(privacyPolicyShellLocaleRegistry, locale);
}
