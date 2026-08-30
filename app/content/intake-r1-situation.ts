import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { messagesWithEnglishFallback } from "../../lib/i18n";

export type IntakeR1SituationMessages = {
  navigation: string;
  eyebrow: string;
  title: string;
  lead: string;
  save: string;
  success: string;
  conflict: string;
};

export const intakeR1SituationLocaleRegistry: Record<
  AzylGoLocale,
  IntakeR1SituationMessages
> = {
  pl: {
    navigation: "Zmień obecną sytuację",
    eyebrow: "OBECNA SYTUACJA",
    title: "Zaktualizuj dwie najważniejsze odpowiedzi",
    lead: "Wolność lub detencja oraz status procedury to dwie niezależne informacje. Zmienimy tylko te odpowiedzi; pozostałe dane i dokumenty pozostaną bez zmian.",
    save: "Zapisz zmiany",
    success: "Zmiany zapisane. Wracamy do konta.",
    conflict: "Sytuacja zmieniła się w innej karcie. Zachowaliśmy wybrane przez Ciebie odpowiedzi. Sprawdź je i zapisz ponownie.",
  },
  en: {
    navigation: "Update current situation",
    eyebrow: "CURRENT SITUATION",
    title: "Update two important answers",
    lead: "Liberty or detention and procedure status are two independent facts. Only these answers will change; your other information and documents will stay unchanged.",
    save: "Save changes",
    success: "Changes saved. Returning to your account.",
    conflict: "The situation changed in another tab. We kept the answers you selected. Review them and save again.",
  },
  uk: {
    navigation: "Змінити поточну ситуацію",
    eyebrow: "ПОТОЧНА СИТУАЦІЯ",
    title: "Оновіть дві важливі відповіді",
    lead: "Свобода або детенція та статус процедури — це дві незалежні відомості. Зміняться лише ці відповіді; інші дані й документи залишаться без змін.",
    save: "Зберегти зміни",
    success: "Зміни збережено. Повертаємося до вашого облікового запису.",
    conflict: "Ситуація змінилася в іншій вкладці. Вибрані вами відповіді збережено. Перевірте їх і збережіть ще раз.",
  },
  ru: {
    navigation: "Изменить текущую ситуацию",
    eyebrow: "ТЕКУЩАЯ СИТУАЦИЯ",
    title: "Обновите два важных ответа",
    lead: "Свобода или детенция и статус процедуры — две независимые характеристики. Изменятся только эти ответы; остальные данные и документы останутся без изменений.",
    save: "Сохранить изменения",
    success: "Изменения сохранены. Возвращаемся в ваш аккаунт.",
    conflict: "Ситуация изменилась в другой вкладке. Выбранные вами ответы сохранены. Проверьте их и сохраните ещё раз.",
  },
  be: {
    navigation: "Змяніць бягучую сітуацыю",
    eyebrow: "БЯГУЧАЯ СІТУАЦЫЯ",
    title: "Абнавіце два важныя адказы",
    lead: "Воля або дэтэнцыя і статус працэдуры — дзве незалежныя звесткі. Зменяцца толькі гэтыя адказы; астатнія даныя і дакументы застануцца без змен.",
    save: "Захаваць змены",
    success: "Змены захаваны. Вяртаемся да вашага акаўнта.",
    conflict: "Сітуацыя змянілася ў іншай укладцы. Выбраныя вамі адказы захаваны. Праверце іх і захавайце яшчэ раз.",
  },
  fr: {
    navigation: "Mettre à jour la situation actuelle",
    eyebrow: "SITUATION ACTUELLE",
    title: "Mettez à jour deux réponses importantes",
    lead: "La liberté ou la détention et le statut de la procédure sont deux informations indépendantes. Seules ces réponses changeront ; vos autres données et documents resteront inchangés.",
    save: "Enregistrer les modifications",
    success: "Modifications enregistrées. Retour à votre compte.",
    conflict: "La situation a changé dans un autre onglet. Nous avons conservé les réponses sélectionnées. Vérifiez-les et enregistrez à nouveau.",
  },
  ar: {
    navigation: "تحديث الوضع الحالي",
    eyebrow: "الوضع الحالي",
    title: "حدّث إجابتين مهمتين",
    lead: "الحرية أو الاحتجاز وحالة إجراءات الحماية معلومتان مستقلتان. ستتغير هاتان الإجابتان فقط، وستبقى بياناتك ووثائقك الأخرى دون تغيير.",
    save: "حفظ التغييرات",
    success: "تم حفظ التغييرات. نعود إلى حسابك.",
    conflict: "تغيّر الوضع في علامة تبويب أخرى. احتفظنا بالإجابات التي اخترتها. راجعها واحفظها مرة أخرى.",
  },
  "fa-AF": {
    navigation: "به‌روزرسانی وضعیت فعلی",
    eyebrow: "وضعیت فعلی",
    title: "دو پاسخ مهم را به‌روز کنید",
    lead: "آزادی یا بازداشت و وضعیت روند حمایت دو معلومات مستقل اند. تنها همین پاسخ‌ها تغییر می‌کنند؛ سایر معلومات و اسناد شما بدون تغییر می‌مانند.",
    save: "ذخیره تغییرات",
    success: "تغییرات ذخیره شد. به حساب شما برمی‌گردیم.",
    conflict: "وضعیت در برگه دیگری تغییر کرده است. پاسخ‌های انتخاب‌شده شما حفظ شده‌اند. آن‌ها را بررسی و دوباره ذخیره کنید.",
  },
  "fa-IR": {
    navigation: "به‌روزرسانی وضعیت فعلی",
    eyebrow: "وضعیت فعلی",
    title: "دو پاسخ مهم را به‌روز کنید",
    lead: "آزادی یا بازداشت و وضعیت روند حمایت دو موضوع مستقل هستند. فقط همین پاسخ‌ها تغییر می‌کنند؛ سایر اطلاعات و مدارک شما بدون تغییر می‌مانند.",
    save: "ذخیره تغییرات",
    success: "تغییرات ذخیره شد. به حساب شما بازمی‌گردیم.",
    conflict: "وضعیت در برگه دیگری تغییر کرده است. پاسخ‌های انتخابی شما حفظ شده‌اند. آن‌ها را بررسی و دوباره ذخیره کنید.",
  },
  ps: {
    navigation: "اوسنی حالت تازه کول",
    eyebrow: "اوسنی حالت",
    title: "دوه مهم ځوابونه تازه کړئ",
    lead: "ازادي یا توقیف او د خوندیتوب د پروسې حالت دوه جلا معلومات دي. یوازې همدا ځوابونه بدلېږي؛ نور معلومات او اسناد مو پر خپل حال پاتې کېږي.",
    save: "بدلونونه خوندي کړئ",
    success: "بدلونونه خوندي شول. بېرته خپل حساب ته ځو.",
    conflict: "حالت په بل ټب کې بدل شوی دی. ستاسو ټاکلي ځوابونه مو ساتلي دي. بیا یې وګورئ او خوندي یې کړئ.",
  },
  ur: {
    navigation: "موجودہ صورتِ حال تبدیل کریں",
    eyebrow: "موجودہ صورتِ حال",
    title: "دو اہم جوابات اپ ڈیٹ کریں",
    lead: "آزادی یا حراست اور تحفظ کے طریقۂ کار کی حیثیت دو الگ معلومات ہیں۔ صرف یہی جوابات تبدیل ہوں گے؛ آپ کی باقی معلومات اور دستاویزات تبدیل نہیں ہوں گی۔",
    save: "تبدیلیاں محفوظ کریں",
    success: "تبدیلیاں محفوظ ہو گئیں۔ آپ کے اکاؤنٹ پر واپس جا رہے ہیں۔",
    conflict: "صورتِ حال کسی دوسرے ٹیب میں بدل گئی ہے۔ آپ کے منتخب جوابات محفوظ ہیں۔ انہیں دیکھ کر دوبارہ محفوظ کریں۔",
  },
  so: {
    navigation: "Cusboonaysii xaaladda hadda",
    eyebrow: "XAALADDA HADDA",
    title: "Cusboonaysii laba jawaabood oo muhiim ah",
    lead: "Xorriyad ama xabsi iyo xaaladda habraaca magangelyadu waa laba xogood oo kala madax bannaan. Jawaabahan oo keliya ayaa is beddelaya; xogtaada iyo dukumentiyada kale sidooday ahaanayaan.",
    save: "Kaydi isbeddellada",
    success: "Isbeddellada waa la kaydiyey. Waxaan ku noqonaynaa akoonkaaga.",
    conflict: "Xaaladdu waxay ku beddeshay tab kale. Jawaabihii aad dooratay waan haynay. Dib u eeg oo mar kale kaydi.",
  },
  am: {
    navigation: "የአሁኑን ሁኔታ ያዘምኑ",
    eyebrow: "የአሁኑ ሁኔታ",
    title: "ሁለት አስፈላጊ መልሶችን ያዘምኑ",
    lead: "ነፃነት ወይም እስር እና የጥበቃ ሂደቱ ሁኔታ ሁለት የተለያዩ መረጃዎች ናቸው። እነዚህ መልሶች ብቻ ይቀየራሉ፤ ሌሎች መረጃዎችዎና ሰነዶችዎ አይቀየሩም።",
    save: "ለውጦቹን ያስቀምጡ",
    success: "ለውጦቹ ተቀምጠዋል። ወደ መለያዎ እየተመለስን ነው።",
    conflict: "ሁኔታው በሌላ ትር ተቀይሯል። የመረጧቸውን መልሶች ጠብቀናል። ይፈትሹና እንደገና ያስቀምጡ።",
  },
};

export function intakeR1SituationMessages(locale: AzylGoLocale) {
  return messagesWithEnglishFallback(intakeR1SituationLocaleRegistry, locale);
}
