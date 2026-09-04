import { resolveAzylGoLocale, type AzylGoLocale } from "../../lib/azylgo-locale";

export type ReviewActionMessages = Readonly<{
  claim: string;
  renewClaim: string;
  requestChanges: string;
  escalate: string;
  note: string;
  leaseHelp: string;
}>;

export const reviewActionCatalogRegistry = Object.freeze({
  pl: { claim: "Przejmij do oceny", renewClaim: "Odnów sesję oceny", requestChanges: "Poproś o poprawki", escalate: "Przekaż do wyższego poziomu", note: "Notatka do decyzji (opcjonalnie)", leaseHelp: "Decyzję można zapisać tylko w aktywnej, 15-minutowej sesji przypisanej do Ciebie." },
  en: { claim: "Claim for review", renewClaim: "Renew review session", requestChanges: "Request changes", escalate: "Escalate review", note: "Decision note (optional)", leaseHelp: "A decision can be recorded only in an active 15-minute review session assigned to you." },
  uk: { claim: "Взяти на перевірку", renewClaim: "Поновити сеанс перевірки", requestChanges: "Запросити виправлення", escalate: "Передати на вищий рівень", note: "Примітка до рішення (необов’язково)", leaseHelp: "Рішення можна зберегти лише в активному 15-хвилинному сеансі перевірки, призначеному вам." },
  ru: { claim: "Взять на проверку", renewClaim: "Обновить сессию проверки", requestChanges: "Запросить исправления", escalate: "Передать на более высокий уровень", note: "Примечание к решению (необязательно)", leaseHelp: "Решение можно сохранить только в активной 15-минутной сессии проверки, назначенной вам." },
  be: { claim: "Узяць на праверку", renewClaim: "Аднавіць сеанс праверкі", requestChanges: "Запытаць выпраўленні", escalate: "Перадаць на вышэйшы ўзровень", note: "Заўвага да рашэння (неабавязкова)", leaseHelp: "Рашэнне можна захаваць толькі ў актыўным 15-хвілінным сеансе праверкі, прызначаным вам." },
  fr: { claim: "Prendre en charge l’examen", renewClaim: "Renouveler la session d’examen", requestChanges: "Demander des corrections", escalate: "Transmettre au niveau supérieur", note: "Note de décision (facultative)", leaseHelp: "Une décision ne peut être enregistrée que dans une session d’examen active de 15 minutes qui vous est attribuée." },
  ar: { claim: "استلام المراجعة", renewClaim: "تجديد جلسة المراجعة", requestChanges: "طلب تعديلات", escalate: "إحالة إلى مستوى أعلى", note: "ملاحظة القرار (اختيارية)", leaseHelp: "لا يمكن تسجيل القرار إلا ضمن جلسة مراجعة نشطة مدتها 15 دقيقة ومُسندة إليك." },
  "fa-AF": { claim: "گرفتن برای بازبینی", renewClaim: "تمدید نشست بازبینی", requestChanges: "درخواست اصلاح", escalate: "ارجاع به سطح بالاتر", note: "یادداشت تصمیم (اختیاری)", leaseHelp: "تصمیم تنها در نشست فعال ۱۵ دقیقه‌ای بازبینی که به شما سپرده شده است ثبت می‌شود." },
  "fa-IR": { claim: "دریافت برای بازبینی", renewClaim: "تمدید نشست بازبینی", requestChanges: "درخواست اصلاح", escalate: "ارجاع به سطح بالاتر", note: "یادداشت تصمیم (اختیاری)", leaseHelp: "تصمیم فقط در نشست فعال ۱۵ دقیقه‌ای بازبینی که به شما واگذار شده است ثبت می‌شود." },
  ps: { claim: "د کتنې لپاره اخیستل", renewClaim: "د کتنې ناسته نوي کول", requestChanges: "د سمون غوښتنه", escalate: "لوړې کچې ته سپارل", note: "د پرېکړې یادښت (اختیاري)", leaseHelp: "پرېکړه یوازې په هغې فعالې ۱۵ دقیقې کتنې ناستې کې ثبتېږي چې تاسو ته سپارل شوې وي." },
  ur: { claim: "جائزے کے لیے لیں", renewClaim: "جائزہ سیشن کی تجدید کریں", requestChanges: "اصلاحات طلب کریں", escalate: "اعلیٰ سطح کو بھیجیں", note: "فیصلے کا نوٹ (اختیاری)", leaseHelp: "فیصلہ صرف آپ کے نام فعال 15 منٹ کے جائزہ سیشن میں درج کیا جا سکتا ہے۔" },
  so: { claim: "La wareeg dib-u-eegista", renewClaim: "Cusboonaysii fadhiga dib-u-eegista", requestChanges: "Codso sixid", escalate: "U gudbi heer sare", note: "Qoraalka go’aanka (ikhtiyaari)", leaseHelp: "Go’aan waxaa la diiwaangelin karaa oo keliya fadhi dib-u-eegis oo firfircoon, 15 daqiiqo ah, lagunaugu qoondeeyey." },
  am: { claim: "ለግምገማ ይውሰዱ", renewClaim: "የግምገማ ክፍለ ጊዜን ያድሱ", requestChanges: "ማስተካከያ ይጠይቁ", escalate: "ወደ ከፍተኛ ደረጃ ያስተላልፉ", note: "የውሳኔ ማስታወሻ (አማራጭ)", leaseHelp: "ውሳኔ ሊመዘገብ የሚችለው ለእርስዎ በተመደበ ንቁ የ15 ደቂቃ የግምገማ ክፍለ ጊዜ ብቻ ነው።" },
} satisfies Readonly<Record<AzylGoLocale, ReviewActionMessages>>);

export const REVIEW_ACTIONS_UNTRANSLATED_ENGLISH_WHITELIST = [] as const;

export function reviewActionMessages(locale: unknown): ReviewActionMessages {
  return reviewActionCatalogRegistry[resolveAzylGoLocale(locale)];
}
