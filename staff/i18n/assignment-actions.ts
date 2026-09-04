import { resolveAzylGoLocale, type AzylGoLocale } from "../../lib/azylgo-locale";

export type AssignmentActionMessages = Readonly<{
  title: string;
  dossier: string;
  staffMember: string;
  queue: string;
  assign: string;
  pause: string;
  resume: string;
  complete: string;
}>;

export const assignmentActionCatalogRegistry = Object.freeze({
  pl: { title: "Przydziały kolejki", dossier: "Sprawa", staffMember: "Pracownik", queue: "Klucz kolejki", assign: "Przydziel sprawę", pause: "Wstrzymaj", resume: "Wznów", complete: "Zakończ" },
  en: { title: "Queue assignments", dossier: "Dossier", staffMember: "Staff member", queue: "Queue key", assign: "Assign dossier", pause: "Pause", resume: "Resume", complete: "Complete" },
  uk: { title: "Призначення черги", dossier: "Справа", staffMember: "Працівник", queue: "Ключ черги", assign: "Призначити справу", pause: "Призупинити", resume: "Поновити", complete: "Завершити" },
  ru: { title: "Назначения очереди", dossier: "Дело", staffMember: "Сотрудник", queue: "Ключ очереди", assign: "Назначить дело", pause: "Приостановить", resume: "Возобновить", complete: "Завершить" },
  be: { title: "Прызначэнні чаргі", dossier: "Справа", staffMember: "Супрацоўнік", queue: "Ключ чаргі", assign: "Прызначыць справу", pause: "Прыпыніць", resume: "Аднавіць", complete: "Завяршыць" },
  fr: { title: "Affectations de file", dossier: "Dossier", staffMember: "Membre du personnel", queue: "Clé de file", assign: "Affecter le dossier", pause: "Suspendre", resume: "Reprendre", complete: "Terminer" },
  ar: { title: "تعيينات قائمة الانتظار", dossier: "الملف", staffMember: "الموظف", queue: "مفتاح قائمة الانتظار", assign: "تعيين الملف", pause: "إيقاف مؤقت", resume: "استئناف", complete: "إكمال" },
  "fa-AF": { title: "سپردن‌های صف", dossier: "پرونده", staffMember: "کارمند", queue: "کلید صف", assign: "سپردن پرونده", pause: "توقف", resume: "ادامه", complete: "تکمیل" },
  "fa-IR": { title: "تخصیص‌های صف", dossier: "پرونده", staffMember: "کارشناس", queue: "کلید صف", assign: "تخصیص پرونده", pause: "توقف", resume: "ادامه", complete: "تکمیل" },
  ps: { title: "د کتار سپارنې", dossier: "قضیه", staffMember: "کارکوونکی", queue: "د کتار کیلي", assign: "قضیه وسپارئ", pause: "ودرول", resume: "بیا پیل", complete: "بشپړول" },
  ur: { title: "قطار کی تفویض", dossier: "مقدمہ", staffMember: "عملے کا رکن", queue: "قطار کلید", assign: "مقدمہ تفویض کریں", pause: "روکیں", resume: "دوبارہ شروع کریں", complete: "مکمل کریں" },
  so: { title: "Qoondeynta safka", dossier: "Kiiska", staffMember: "Shaqaalaha", queue: "Furaha safka", assign: "Qoondee kiiska", pause: "Hakad geli", resume: "Dib u bilow", complete: "Dhammaystir" },
  am: { title: "የወረፋ ምደባዎች", dossier: "መዝገብ", staffMember: "ሠራተኛ", queue: "የወረፋ ቁልፍ", assign: "መዝገቡን መድብ", pause: "አቁም", resume: "ቀጥል", complete: "አጠናቅቅ" },
} satisfies Readonly<Record<AzylGoLocale, AssignmentActionMessages>>);

export const ASSIGNMENT_ACTIONS_UNTRANSLATED_ENGLISH_WHITELIST = ["dossier"] as const;

export function assignmentActionMessages(locale: unknown): AssignmentActionMessages {
  return assignmentActionCatalogRegistry[resolveAzylGoLocale(locale)];
}
