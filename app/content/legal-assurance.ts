import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { messagesWithEnglishFallback } from "../../lib/i18n";

export type LegalAssuranceMessages = {
  ariaLabel: string;
  status: { required: string; beforeSending: string };
  sourcesChecked: string;
  fixedPolishNotice: string;
};

export const legalAssuranceLocaleRegistry = {
  en: { ariaLabel: "Legal review and sources", status: { required: "HUMAN REVIEW REQUIRED", beforeSending: "REVIEW BEFORE SENDING" }, sourcesChecked: "Official sources checked:", fixedPolishNotice: "The review instruction below is the approved Polish legal text." },
  pl: { ariaLabel: "Kontrola prawna i źródła", status: { required: "KONTROLA CZŁOWIEKA: WYMAGANA", beforeSending: "KONTROLA PRZED WYSŁANIEM" }, sourcesChecked: "Źródła urzędowe sprawdzone:", fixedPolishNotice: "Poniższa instrukcja kontroli jest zatwierdzonym polskim tekstem prawnym." },
  uk: { ariaLabel: "Юридична перевірка та джерела", status: { required: "ПОТРІБНА ПЕРЕВІРКА ЛЮДИНОЮ", beforeSending: "ПЕРЕВІРТЕ ПЕРЕД НАДСИЛАННЯМ" }, sourcesChecked: "Офіційні джерела перевірено:", fixedPolishNotice: "Наведена нижче інструкція з перевірки є затвердженим польським юридичним текстом." },
  ru: { ariaLabel: "Юридическая проверка и источники", status: { required: "ТРЕБУЕТСЯ ПРОВЕРКА ЧЕЛОВЕКОМ", beforeSending: "ПРОВЕРЬТЕ ПЕРЕД ОТПРАВКОЙ" }, sourcesChecked: "Официальные источники проверены:", fixedPolishNotice: "Инструкция по проверке ниже — утверждённый польский юридический текст." },
  be: { ariaLabel: "Юрыдычная праверка і крыніцы", status: { required: "ПАТРАБУЕЦЦА ПРАВЕРКА ЧАЛАВЕКАМ", beforeSending: "ПРАВЕРЦЕ ПЕРАД АДПРАЎКАЙ" }, sourcesChecked: "Афіцыйныя крыніцы правераны:", fixedPolishNotice: "Ніжэйшая інструкцыя праверкі з'яўляецца зацверджаным польскім юрыдычным тэкстам." },
  fr: { ariaLabel: "Contrôle juridique et sources", status: { required: "CONTRÔLE HUMAIN OBLIGATOIRE", beforeSending: "VÉRIFIER AVANT L’ENVOI" }, sourcesChecked: "Sources officielles vérifiées :", fixedPolishNotice: "L’instruction de contrôle ci-dessous est le texte juridique polonais approuvé." },
  ar: { ariaLabel: "المراجعة القانونية والمصادر", status: { required: "المراجعة البشرية مطلوبة", beforeSending: "راجِع قبل الإرسال" }, sourcesChecked: "تم التحقق من المصادر الرسمية:", fixedPolishNotice: "تعليمات المراجعة أدناه هي النص القانوني البولندي المعتمد." },
  "fa-AF": { ariaLabel: "بررسی حقوقی و منابع", status: { required: "بررسی انسانی ضروری است", beforeSending: "پیش از ارسال بررسی کنید" }, sourcesChecked: "منابع رسمی بررسی شد:", fixedPolishNotice: "رهنمود بررسی زیر متن حقوقی تأییدشدۀ پولندی است." },
  "fa-IR": { ariaLabel: "بازبینی حقوقی و منابع", status: { required: "بازبینی انسانی الزامی است", beforeSending: "پیش از ارسال بازبینی کنید" }, sourcesChecked: "منابع رسمی بررسی شدند:", fixedPolishNotice: "دستور بازبینی زیر متن حقوقی تأییدشدۀ لهستانی است." },
  ps: { ariaLabel: "حقوقي کتنه او سرچینې", status: { required: "د انسان کتنه اړینه ده", beforeSending: "له لېږلو مخکې یې وګورئ" }, sourcesChecked: "رسمي سرچینې کتل شوې:", fixedPolishNotice: "لاندې د کتنې لارښوونه تایید شوی پولنډي حقوقي متن دی." },
  ur: { ariaLabel: "قانونی جائزہ اور ذرائع", status: { required: "انسانی جائزہ لازمی ہے", beforeSending: "بھیجنے سے پہلے جائزہ لیں" }, sourcesChecked: "سرکاری ذرائع کی جانچ کی گئی:", fixedPolishNotice: "ذیل کی جائزہ ہدایت منظور شدہ پولش قانونی متن ہے۔" },
  so: { ariaLabel: "Dib-u-eegista sharciga iyo ilaha", status: { required: "DIB-U-EEGIS QOF AYAA LOO BAAHAN YAHAY", beforeSending: "EEG KA HOR INTAAD DIRIN" }, sourcesChecked: "Ilaha rasmiga ah waa la hubiyey:", fixedPolishNotice: "Tilmaanta dib-u-eegista ee hoose waa qoraalka sharciyeed ee Boolishka ee la ansixiyey." },
  am: { ariaLabel: "የሕግ ግምገማ እና ምንጮች", status: { required: "የሰው ግምገማ ያስፈልጋል", beforeSending: "ከመላክዎ በፊት ይገምግሙ" }, sourcesChecked: "ኦፊሴላዊ ምንጮች ተረጋግጠዋል፦", fixedPolishNotice: "ከታች ያለው የግምገማ መመሪያ የጸደቀው የፖላንድኛ የሕግ ጽሑፍ ነው።" },
} as const satisfies Record<AzylGoLocale, LegalAssuranceMessages>;

export function legalAssuranceMessages(locale: AzylGoLocale): LegalAssuranceMessages {
  return messagesWithEnglishFallback(legalAssuranceLocaleRegistry, locale);
}
