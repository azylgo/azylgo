import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { messagesWithEnglishFallback } from "../../lib/i18n";

export const intakeR1En = {
  eyebrow: "START YOUR CASE",
  title: "Tell us only what you know for certain.",
  lead: "One question at a time. Your answers are saved in your protected account.",
  progress: "Step {current} of {total}",
  back: "Back",
  next: "Save and continue",
  saving: "Saving…",
  saved: "Saved",
  retry: "Try again",
  required: "Choose an answer to continue.",
  saveFailed: "We could not save this answer. Your earlier answers are still saved.",
  changedElsewhere: "Your answers changed in another tab. We loaded the newest version.",
  location: {
    title: "Where are you now?",
    lead: "Choose your current situation.",
    liberty: "I am at liberty",
    libertyHelp: "I am not in a guarded detention centre.",
    detention: "I am in detention",
    detentionHelp: "I am in a guarded centre or another place I cannot freely leave.",
  },
  housing: {
    title: "Where are you living now?",
    lead: "Choose the answer that best describes tonight.",
    openCentre: "In an open reception centre",
    privateAccommodation: "Outside an open centre — in a flat, room or hostel",
    noStableHousing: "On the street or without a stable place",
  },
  protection: {
    title: "Are you currently in the international protection procedure?",
    lead: "This is separate from whether you are at liberty or in detention.",
    yes: "Yes, I am in the procedure",
    no: "No, I am not in the procedure",
    unknown: "I do not know",
  },
  returnDecision: {
    title: "Have you received a return decision?",
    lead: "The document may also use the Polish name “decyzja o zobowiązaniu do powrotu”.",
    yes: "Yes",
    no: "No",
    unknown: "I do not know",
  },
  identityMethod: {
    title: "How would you like to enter your personal data?",
    lead: "You will confirm every value before it is saved.",
    photo: "Photograph my TZTC",
    photoHelp: "Take a clear photo of your TZTC. Then check and confirm the recognized data.",
    photoUnavailable: "Take a clear photo of your TZTC. Then check and confirm the recognized data.",
    manual: "Enter the data manually",
    manualHelp: "Type your names, birth date and TZTC details.",
    noTztc: "I do not have a TZTC",
    noTztcHelp: "Enter your names and birth date only.",
    detentionLead: "TZTC cards are normally kept in deposit in detention, so enter your details manually.",
  },
  identity: {
    title: "Enter your personal data",
    lead: "Write the data exactly as it appears in your documents.",
    givenNames: "Given name(s)",
    familyName: "Family name",
    birthDate: "Date of birth",
    tztcNumber: "TZTC number",
    issuedAt: "Date of issue",
    expiresAt: "Valid until",
    photoLabel: "Photo of the front of your TZTC",
    photoAction: "Take a photo or choose a file",
    photoFormats: "JPG, PNG, WebP or HEIC. Make sure all corners are visible.",
    photoPending: "The photo is saved. Confirm or correct the fields below.",
  },
  citizenship: {
    title: "What citizenship do you have?",
    lead: "Choose every citizenship you currently have.",
    stateless: "I am stateless",
    search: "Search for a country",
    add: "Add citizenship",
    selected: "Selected citizenships",
    remove: "Remove {country}",
    noneFound: "No matching country.",
  },
  phone: {
    title: "What phone number can we use?",
    lead: "The number is optional. Include the country code, for example +48.",
    label: "Phone number",
    placeholder: "+48 123 456 789",
    noPhone: "I do not have a phone number",
    invalid: "Enter a number with a country code, for example +48 123 456 789.",
  },
  summary: {
    title: "Check your answers",
    lead: "Correct anything that is wrong before continuing to documents.",
    edit: "Edit",
    confirm: "Everything is correct — continue",
    location: "Current situation",
    housing: "Housing",
    protection: "International protection procedure",
    returnDecision: "Return decision",
    identity: "Personal data",
    citizenship: "Citizenship",
    phone: "Phone",
    noPhone: "No phone number",
  },
  detention: {
    warning: "For your safety, this session will close in {seconds} seconds unless you continue using the page.",
    continue: "Continue securely",
    expired: "The secure session has ended.",
  },
} as const;

type DeepStrings<T> = {
  [K in keyof T]: T[K] extends string ? string : T[K] extends object ? DeepStrings<T[K]> : T[K];
};
export type IntakeR1Messages = DeepStrings<typeof intakeR1En>;

type Core = {
  title: string; back: string; next: string; required: string;
  locationTitle: string; liberty: string; detention: string;
  housingTitle: string; openCentre: string; privateAccommodation: string; noStableHousing: string;
  protectionTitle: string; protectionYes: string; protectionNo: string;
  returnTitle: string; returnLead: string; yes: string; no: string; unknown: string;
  identityMethodTitle: string; photo: string; photoUnavailable: string; manual: string; noTztc: string;
  identityTitle: string; citizenshipTitle: string; phoneTitle: string; summaryTitle: string;
  detentionWarning: string; detentionContinue: string; detentionExpired: string;
};

type Supplement = {
  eyebrow: string; lead: string; progress: string; saving: string; saved: string; retry: string;
  saveFailed: string; changedElsewhere: string;
  locationLead: string; libertyHelp: string; detentionHelp: string; housingLead: string; protectionLead: string;
  identityMethodLead: string; manualHelp: string; noTztcHelp: string; detentionLead: string;
  identityLead: string; givenNames: string; familyName: string; birthDate: string; tztcNumber: string;
  issuedAt: string; expiresAt: string; photoLabel: string; photoAction: string; photoFormats: string; photoPending: string;
  citizenshipLead: string; stateless: string; search: string; add: string; selected: string; remove: string; noneFound: string;
  phoneLead: string; phoneLabel: string; noPhone: string; invalidPhone: string;
  summaryLead: string; edit: string; confirm: string; summaryLocation: string; summaryHousing: string;
  summaryProtection: string; summaryReturnDecision: string; summaryIdentity: string;
  summaryCitizenship: string; summaryPhone: string; summaryNoPhone: string;
};

function localized(value: Core, extra: Supplement): IntakeR1Messages {
  return {
    eyebrow: extra.eyebrow,
    title: value.title,
    lead: extra.lead,
    progress: extra.progress,
    back: value.back,
    next: value.next,
    saving: extra.saving,
    saved: extra.saved,
    retry: extra.retry,
    required: value.required,
    saveFailed: extra.saveFailed,
    changedElsewhere: extra.changedElsewhere,
    location: { title: value.locationTitle, lead: extra.locationLead, liberty: value.liberty, libertyHelp: extra.libertyHelp, detention: value.detention, detentionHelp: extra.detentionHelp },
    housing: { title: value.housingTitle, lead: extra.housingLead, openCentre: value.openCentre, privateAccommodation: value.privateAccommodation, noStableHousing: value.noStableHousing },
    protection: { title: value.protectionTitle, lead: extra.protectionLead, yes: value.protectionYes, no: value.protectionNo, unknown: value.unknown },
    returnDecision: { title: value.returnTitle, lead: value.returnLead, yes: value.yes, no: value.no, unknown: value.unknown },
    identityMethod: {
      title: value.identityMethodTitle, lead: extra.identityMethodLead, photo: value.photo,
      photoHelp: value.photoUnavailable, photoUnavailable: value.photoUnavailable,
      manual: value.manual, manualHelp: extra.manualHelp, noTztc: value.noTztc,
      noTztcHelp: extra.noTztcHelp, detentionLead: extra.detentionLead,
    },
    identity: {
      title: value.identityTitle, lead: extra.identityLead, givenNames: extra.givenNames,
      familyName: extra.familyName, birthDate: extra.birthDate, tztcNumber: extra.tztcNumber,
      issuedAt: extra.issuedAt, expiresAt: extra.expiresAt, photoLabel: extra.photoLabel,
      photoAction: extra.photoAction, photoFormats: extra.photoFormats, photoPending: extra.photoPending,
    },
    citizenship: {
      title: value.citizenshipTitle, lead: extra.citizenshipLead, stateless: extra.stateless,
      search: extra.search, add: extra.add, selected: extra.selected, remove: extra.remove, noneFound: extra.noneFound,
    },
    phone: { title: value.phoneTitle, lead: extra.phoneLead, label: extra.phoneLabel, placeholder: "+48 123 456 789", noPhone: extra.noPhone, invalid: extra.invalidPhone },
    summary: {
      title: value.summaryTitle, lead: extra.summaryLead, edit: extra.edit, confirm: extra.confirm,
      location: extra.summaryLocation, housing: extra.summaryHousing, protection: extra.summaryProtection,
      returnDecision: extra.summaryReturnDecision, identity: extra.summaryIdentity,
      citizenship: extra.summaryCitizenship, phone: extra.summaryPhone, noPhone: extra.summaryNoPhone,
    },
    detention: { warning: value.detentionWarning, continue: value.detentionContinue, expired: value.detentionExpired },
  };
}

const core: Record<Exclude<AzylGoLocale, "en">, Core> = {
  pl: {
    title: "Powiedz nam tylko to, co wiesz na pewno.", back: "Wstecz", next: "Zapisz i dalej", required: "Wybierz odpowiedź, aby przejść dalej.",
    locationTitle: "Gdzie teraz jesteś?", liberty: "Jestem na wolności", detention: "Jestem w detencji",
    housingTitle: "Gdzie teraz mieszkasz?", openCentre: "W otwartym ośrodku", privateAccommodation: "Poza otwartym ośrodkiem — w mieszkaniu, pokoju lub hostelu", noStableHousing: "Na ulicy lub bez stałego miejsca",
    protectionTitle: "Czy jesteś teraz w procedurze ochrony międzynarodowej?", protectionYes: "Tak, jestem w procedurze", protectionNo: "Nie, jestem poza procedurą",
    returnTitle: "Czy otrzymałeś(-aś) decyzję powrotową?", returnLead: "Dokument może mieć nazwę „decyzja o zobowiązaniu do powrotu”.", yes: "Tak", no: "Nie", unknown: "Nie wiem",
    identityMethodTitle: "Jak chcesz wprowadzić dane osobowe?", photo: "Sfotografuj moją TZTC", photoUnavailable: "Zrób wyraźne zdjęcie TZTC. Następnie sprawdź i potwierdź rozpoznane dane.", manual: "Wpisz dane ręcznie", noTztc: "Nie mam TZTC",
    identityTitle: "Wprowadź dane osobowe", citizenshipTitle: "Jakie masz obywatelstwo?", phoneTitle: "Z jakiego numeru telefonu możemy skorzystać?", summaryTitle: "Sprawdź swoje odpowiedzi",
    detentionWarning: "Dla Twojego bezpieczeństwa sesja zamknie się za {seconds} s, jeśli nie będziesz korzystać ze strony.", detentionContinue: "Kontynuuj bezpiecznie", detentionExpired: "Bezpieczna sesja została zakończona.",
  },
  uk: {
    title: "Розкажіть лише те, що знаєте напевно.", back: "Назад", next: "Зберегти й далі", required: "Оберіть відповідь, щоб продовжити.",
    locationTitle: "Де ви зараз перебуваєте?", liberty: "Я на свободі", detention: "Я в детенції",
    housingTitle: "Де ви зараз живете?", openCentre: "У відкритому центрі", privateAccommodation: "Поза відкритим центром — у квартирі, кімнаті або хостелі", noStableHousing: "На вулиці або без постійного місця",
    protectionTitle: "Ви зараз у процедурі міжнародного захисту?", protectionYes: "Так, я у процедурі", protectionNo: "Ні, я поза процедурою",
    returnTitle: "Чи отримали ви рішення про повернення?", returnLead: "Документ також може мати польську назву «decyzja o zobowiązaniu do powrotu».", yes: "Так", no: "Ні", unknown: "Не знаю",
    identityMethodTitle: "Як ви хочете ввести особисті дані?", photo: "Сфотографувати мою TZTC", photoUnavailable: "Зробіть чітке фото вашої TZTC. Потім перевірте й підтвердьте розпізнані дані.", manual: "Ввести дані вручну", noTztc: "У мене немає TZTC",
    identityTitle: "Введіть особисті дані", citizenshipTitle: "Яке у вас громадянство?", phoneTitle: "Який номер телефону ми можемо використовувати?", summaryTitle: "Перевірте свої відповіді",
    detentionWarning: "Для вашої безпеки сесію буде закрито через {seconds} с, якщо ви не продовжите користуватися сторінкою.", detentionContinue: "Продовжити безпечно", detentionExpired: "Безпечну сесію завершено.",
  },
  ru: {
    title: "Расскажите только то, что знаете наверняка.", back: "Назад", next: "Сохранить и продолжить", required: "Выберите ответ, чтобы продолжить.",
    locationTitle: "Где вы сейчас находитесь?", liberty: "Я на свободе", detention: "Я в детенции",
    housingTitle: "Где вы сейчас живёте?", openCentre: "В открытом центре", privateAccommodation: "Вне открытого центра — в квартире, комнате или хостеле", noStableHousing: "На улице или без постоянного места",
    protectionTitle: "Вы сейчас в процедуре международной защиты?", protectionYes: "Да, я в процедуре", protectionNo: "Нет, я вне процедуры",
    returnTitle: "Получали ли вы решение о возвращении?", returnLead: "Документ также может называться по-польски «decyzja o zobowiązaniu do powrotu».", yes: "Да", no: "Нет", unknown: "Не знаю",
    identityMethodTitle: "Как вы хотите ввести личные данные?", photo: "Сфотографировать мою TZTC", photoUnavailable: "Сделайте чёткое фото вашей TZTC. Затем проверьте и подтвердите распознанные данные.", manual: "Ввести данные вручную", noTztc: "У меня нет TZTC",
    identityTitle: "Введите личные данные", citizenshipTitle: "Какое у вас гражданство?", phoneTitle: "Какой номер телефона мы можем использовать?", summaryTitle: "Проверьте свои ответы",
    detentionWarning: "Для вашей безопасности сессия закроется через {seconds} с, если вы не продолжите пользоваться страницей.", detentionContinue: "Продолжить безопасно", detentionExpired: "Безопасная сессия завершена.",
  },
  be: {
    title: "Раскажыце толькі тое, што ведаеце напэўна.", back: "Назад", next: "Захаваць і працягнуць", required: "Выберыце адказ, каб працягнуць.",
    locationTitle: "Дзе вы цяпер знаходзіцеся?", liberty: "Я на волі", detention: "Я ў дэтэнцыі",
    housingTitle: "Дзе вы цяпер жывяце?", openCentre: "У адкрытым цэнтры", privateAccommodation: "Па-за адкрытым цэнтрам — у кватэры, пакоі або хостэле", noStableHousing: "На вуліцы або без сталага месца",
    protectionTitle: "Вы цяпер у працэдуры міжнароднай абароны?", protectionYes: "Так, я ў працэдуры", protectionNo: "Не, я па-за працэдурай",
    returnTitle: "Ці атрымалі вы рашэнне аб вяртанні?", returnLead: "Дакумент таксама можа мець польскую назву «decyzja o zobowiązaniu do powrotu».", yes: "Так", no: "Не", unknown: "Не ведаю",
    identityMethodTitle: "Як вы хочаце ўвесці асабістыя даныя?", photo: "Сфатаграфаваць маю TZTC", photoUnavailable: "Зрабіце выразнае фота вашай TZTC. Затым праверце і пацвердзіце распазнаныя даныя.", manual: "Увесці даныя ўручную", noTztc: "У мяне няма TZTC",
    identityTitle: "Увядзіце асабістыя даныя", citizenshipTitle: "Якое ў вас грамадзянства?", phoneTitle: "Які нумар тэлефона мы можам выкарыстоўваць?", summaryTitle: "Праверце свае адказы",
    detentionWarning: "Для вашай бяспекі сесія закрыецца праз {seconds} с, калі вы не працягнеце карыстацца старонкай.", detentionContinue: "Працягнуць бяспечна", detentionExpired: "Бяспечная сесія завершана.",
  },
  fr: {
    title: "Dites-nous uniquement ce que vous savez avec certitude.", back: "Retour", next: "Enregistrer et continuer", required: "Choisissez une réponse pour continuer.",
    locationTitle: "Où êtes-vous actuellement ?", liberty: "Je suis en liberté", detention: "Je suis en détention",
    housingTitle: "Où vivez-vous actuellement ?", openCentre: "Dans un centre d’accueil ouvert", privateAccommodation: "Hors d’un centre ouvert — dans un appartement, une chambre ou une auberge", noStableHousing: "Dans la rue ou sans lieu stable",
    protectionTitle: "Êtes-vous actuellement dans la procédure de protection internationale ?", protectionYes: "Oui, je suis dans la procédure", protectionNo: "Non, je ne suis pas dans la procédure",
    returnTitle: "Avez-vous reçu une décision de retour ?", returnLead: "Le document peut aussi porter le nom polonais « decyzja o zobowiązaniu do powrotu ».", yes: "Oui", no: "Non", unknown: "Je ne sais pas",
    identityMethodTitle: "Comment souhaitez-vous saisir vos données personnelles ?", photo: "Photographier ma TZTC", photoUnavailable: "Prenez une photo nette de votre TZTC. Vérifiez ensuite et confirmez les données reconnues.", manual: "Saisir les données manuellement", noTztc: "Je n’ai pas de TZTC",
    identityTitle: "Saisissez vos données personnelles", citizenshipTitle: "Quelle est votre nationalité ?", phoneTitle: "Quel numéro de téléphone pouvons-nous utiliser ?", summaryTitle: "Vérifiez vos réponses",
    detentionWarning: "Pour votre sécurité, cette session se fermera dans {seconds} s si vous n’utilisez pas la page.", detentionContinue: "Continuer en sécurité", detentionExpired: "La session sécurisée est terminée.",
  },
  ar: {
    title: "أخبرنا فقط بما تعرفه يقينًا.", back: "رجوع", next: "حفظ ومتابعة", required: "اختر إجابة للمتابعة.",
    locationTitle: "أين أنت الآن؟", liberty: "أنا حر ولست في الاحتجاز", detention: "أنا في الاحتجاز",
    housingTitle: "أين تقيم الآن؟", openCentre: "في مركز استقبال مفتوح", privateAccommodation: "خارج مركز مفتوح — في شقة أو غرفة أو نُزل", noStableHousing: "في الشارع أو بلا مكان إقامة ثابت",
    protectionTitle: "هل أنت الآن في إجراءات الحماية الدولية؟", protectionYes: "نعم، أنا في الإجراء", protectionNo: "لا، أنا خارج الإجراء",
    returnTitle: "هل استلمت قرارًا بالعودة؟", returnLead: "قد يحمل المستند أيضًا الاسم البولندي «decyzja o zobowiązaniu do powrotu».", yes: "نعم", no: "لا", unknown: "لا أعرف",
    identityMethodTitle: "كيف تريد إدخال بياناتك الشخصية؟", photo: "تصوير بطاقة TZTC", photoUnavailable: "التقط صورة واضحة لبطاقة TZTC. ثم راجع البيانات التي تم التعرّف عليها وأكّدها.", manual: "إدخال البيانات يدويًا", noTztc: "ليست لدي بطاقة TZTC",
    identityTitle: "أدخل بياناتك الشخصية", citizenshipTitle: "ما جنسيتك؟", phoneTitle: "ما رقم الهاتف الذي يمكننا استخدامه؟", summaryTitle: "راجع إجاباتك",
    detentionWarning: "لأمانك، ستُغلق هذه الجلسة خلال {seconds} ثانية إذا لم تواصل استخدام الصفحة.", detentionContinue: "متابعة آمنة", detentionExpired: "انتهت الجلسة الآمنة.",
  },
  "fa-AF": {
    title: "فقط چیزهایی را بگویید که با اطمینان می‌دانید.", back: "بازگشت", next: "ذخیره و ادامه", required: "برای ادامه یک پاسخ را انتخاب کنید.",
    locationTitle: "اکنون کجا هستید؟", liberty: "آزاد هستم", detention: "در بازداشت هستم",
    housingTitle: "اکنون کجا زندگی می‌کنید؟", openCentre: "در مرکز پذیرش باز", privateAccommodation: "بیرون از مرکز باز — در آپارتمان، اتاق یا هاستل", noStableHousing: "در سرک یا بدون جای ثابت",
    protectionTitle: "آیا اکنون در روند حمایت بین‌المللی هستید؟", protectionYes: "بلی، در روند هستم", protectionNo: "نخیر، خارج از روند هستم",
    returnTitle: "آیا تصمیم بازگشت دریافت کرده‌اید؟", returnLead: "این سند ممکن است نام پولندی «decyzja o zobowiązaniu do powrotu» را داشته باشد.", yes: "بلی", no: "نخیر", unknown: "نمی‌دانم",
    identityMethodTitle: "چگونه می‌خواهید معلومات شخصی‌تان را وارد کنید؟", photo: "از کارت TZTC عکس بگیرم", photoUnavailable: "یک عکس واضح از کارت TZTC خود بگیرید. سپس معلومات تشخیص‌شده را بررسی و تأیید کنید.", manual: "معلومات را دستی وارد کنم", noTztc: "کارت TZTC ندارم",
    identityTitle: "معلومات شخصی‌تان را وارد کنید", citizenshipTitle: "تابعیت شما چیست؟", phoneTitle: "از کدام شماره تیلفون می‌توانیم استفاده کنیم؟", summaryTitle: "پاسخ‌هایتان را بررسی کنید",
    detentionWarning: "برای امنیت شما، اگر از صفحه استفاده نکنید این نشست پس از {seconds} ثانیه بسته می‌شود.", detentionContinue: "ادامه امن", detentionExpired: "نشست امن پایان یافت.",
  },
  "fa-IR": {
    title: "فقط چیزهایی را بگویید که با اطمینان می‌دانید.", back: "بازگشت", next: "ذخیره و ادامه", required: "برای ادامه یک پاسخ را انتخاب کنید.",
    locationTitle: "اکنون کجا هستید؟", liberty: "آزاد هستم", detention: "در بازداشت هستم",
    housingTitle: "اکنون کجا زندگی می‌کنید؟", openCentre: "در مرکز پذیرش باز", privateAccommodation: "بیرون از مرکز باز — در آپارتمان، اتاق یا هاستل", noStableHousing: "در خیابان یا بدون محل ثابت",
    protectionTitle: "آیا اکنون در روند حمایت بین‌المللی هستید؟", protectionYes: "بله، در روند هستم", protectionNo: "نه، خارج از روند هستم",
    returnTitle: "آیا تصمیم بازگشت دریافت کرده‌اید؟", returnLead: "ممکن است سند با نام لهستانی «decyzja o zobowiązaniu do powrotu» نوشته شده باشد.", yes: "بله", no: "نه", unknown: "نمی‌دانم",
    identityMethodTitle: "چگونه می‌خواهید اطلاعات شخصی را وارد کنید؟", photo: "از کارت TZTC عکس بگیرم", photoUnavailable: "از کارت TZTC خود یک عکس واضح بگیرید. سپس اطلاعات شناسایی‌شده را بررسی و تأیید کنید.", manual: "اطلاعات را دستی وارد کنم", noTztc: "کارت TZTC ندارم",
    identityTitle: "اطلاعات شخصی را وارد کنید", citizenshipTitle: "تابعیت شما چیست؟", phoneTitle: "از چه شماره تلفنی می‌توانیم استفاده کنیم؟", summaryTitle: "پاسخ‌ها را بررسی کنید",
    detentionWarning: "برای امنیت شما، اگر از صفحه استفاده نکنید این نشست پس از {seconds} ثانیه بسته می‌شود.", detentionContinue: "ادامه امن", detentionExpired: "نشست امن پایان یافت.",
  },
  ps: {
    title: "یوازې هغه څه راته ووایئ چې په ډاډ یې پوهېږئ.", back: "شاته", next: "خوندي او دوام", required: "د دوام لپاره یو ځواب وټاکئ.",
    locationTitle: "اوس چېرته یاست؟", liberty: "زه آزاد یم", detention: "زه په توقیف کې یم",
    housingTitle: "اوس چېرته اوسېږئ؟", openCentre: "په پرانیستي استوګنیز مرکز کې", privateAccommodation: "له پرانیستي مرکز بهر — په اپارتمان، کوټه یا هاسټل کې", noStableHousing: "په سړک یا بې له ثابت ځایه",
    protectionTitle: "ایا اوس د نړیوال خوندیتوب په پروسه کې یاست؟", protectionYes: "هو، په پروسه کې یم", protectionNo: "نه، له پروسې بهر یم",
    returnTitle: "آیا د بېرته ستنېدو پرېکړه مو ترلاسه کړې؟", returnLead: "په سند کې کېدای شي پولنډۍ نوم «decyzja o zobowiązaniu do powrotu» لیکل شوی وي.", yes: "هو", no: "نه", unknown: "نه پوهېږم",
    identityMethodTitle: "شخصي معلومات څنګه داخلول غواړئ؟", photo: "د TZTC کارت عکس واخلم", photoUnavailable: "د خپل TZTC کارت روښانه عکس واخلئ. بیا پېژندل شوي معلومات وګورئ او تایید یې کړئ.", manual: "معلومات په لاس داخل کړم", noTztc: "TZTC کارت نه لرم",
    identityTitle: "خپل شخصي معلومات داخل کړئ", citizenshipTitle: "ستاسې تابعیت څه دی؟", phoneTitle: "کومه د ټیلیفون شمېره کارولی شو؟", summaryTitle: "خپل ځوابونه وګورئ",
    detentionWarning: "ستاسې د خوندیتوب لپاره، که پاڼه ونه کاروئ دا ناسته به په {seconds} ثانیو کې وتړل شي.", detentionContinue: "په خوندي ډول دوام", detentionExpired: "خوندي ناسته پای ته ورسېده.",
  },
  ur: {
    title: "ہمیں صرف وہی بتائیں جو آپ یقین سے جانتے ہیں۔", back: "واپس", next: "محفوظ کریں اور آگے بڑھیں", required: "آگے بڑھنے کے لیے جواب منتخب کریں۔",
    locationTitle: "آپ اس وقت کہاں ہیں؟", liberty: "میں آزاد ہوں", detention: "میں حراست میں ہوں",
    housingTitle: "آپ اس وقت کہاں رہ رہے ہیں؟", openCentre: "کھلے استقبالیہ مرکز میں", privateAccommodation: "کھلے مرکز سے باہر — فلیٹ، کمرے یا ہاسٹل میں", noStableHousing: "سڑک پر یا مستقل جگہ کے بغیر",
    protectionTitle: "کیا آپ اس وقت بین الاقوامی تحفظ کے عمل میں ہیں؟", protectionYes: "ہاں، میں عمل میں ہوں", protectionNo: "نہیں، میں عمل سے باہر ہوں",
    returnTitle: "کیا آپ کو واپسی کا فیصلہ ملا ہے؟", returnLead: "دستاویز پر پولش نام «decyzja o zobowiązaniu do powrotu» بھی ہو سکتا ہے۔", yes: "ہاں", no: "نہیں", unknown: "مجھے معلوم نہیں",
    identityMethodTitle: "آپ ذاتی معلومات کیسے درج کرنا چاہتے ہیں؟", photo: "اپنے TZTC کی تصویر لیں", photoUnavailable: "اپنے TZTC کی واضح تصویر لیں۔ پھر شناخت شدہ معلومات کو چیک کریں اور تصدیق کریں۔", manual: "معلومات خود درج کریں", noTztc: "میرے پاس TZTC نہیں ہے",
    identityTitle: "اپنی ذاتی معلومات درج کریں", citizenshipTitle: "آپ کی شہریت کیا ہے؟", phoneTitle: "ہم کون سا فون نمبر استعمال کر سکتے ہیں؟", summaryTitle: "اپنے جوابات چیک کریں",
    detentionWarning: "آپ کی حفاظت کے لیے، اگر آپ صفحہ استعمال نہ کریں تو یہ سیشن {seconds} سیکنڈ میں بند ہو جائے گا۔", detentionContinue: "محفوظ طریقے سے جاری رکھیں", detentionExpired: "محفوظ سیشن ختم ہو گیا۔",
  },
  so: {
    title: "Noo sheeg keliya waxa aad hubto.", back: "Dib u noqo", next: "Kaydi oo sii wad", required: "Dooro jawaab si aad u sii waddo.",
    locationTitle: "Xaggee ayaad hadda joogtaa?", liberty: "Xorriyad ayaan ku joogaa", detention: "Waxaan ku jiraa xarun xiran",
    housingTitle: "Xaggee ayaad hadda degan tahay?", openCentre: "Xarun soo-dhaweyn oo furan", privateAccommodation: "Bannaanka xarun furan — guri, qol ama hostel", noStableHousing: "Waddada ama meel joogto ah la’aan",
    protectionTitle: "Hadda ma ku jirtaa habraaca magangelyada caalamiga ah?", protectionYes: "Haa, habraaca ayaan ku jiraa", protectionNo: "Maya, habraaca kuma jiro",
    returnTitle: "Ma heshay go’aan celin ah?", returnLead: "Dukumentigu wuxuu yeelan karaa magaca Polish-ka «decyzja o zobowiązaniu do powrotu».", yes: "Haa", no: "Maya", unknown: "Ma aqaan",
    identityMethodTitle: "Sidee ayaad u rabtaa inaad geliso xogtaada gaarka ah?", photo: "Sawir ka qaad TZTC-gayga", photoUnavailable: "Sawir cad ka qaad TZTC-gaaga. Kadib hubi oo xaqiiji xogta la aqoonsaday.", manual: "Xogta gacanta ku geli", noTztc: "Ma haysto TZTC",
    identityTitle: "Geli xogtaada gaarka ah", citizenshipTitle: "Waa maxay jinsiyaddaadu?", phoneTitle: "Lambarkee telefoon ayaan adeegsan karnaa?", summaryTitle: "Hubi jawaabahaaga",
    detentionWarning: "Badbaadadaada awgeed, fadhigan wuxuu xirmayaa {seconds} ilbiriqsi gudahood haddii aadan bogga isticmaalin.", detentionContinue: "Si ammaan ah u sii wad", detentionExpired: "Fadhigii amniga ahaa wuu dhammaaday.",
  },
  am: {
    title: "በእርግጠኝነት የሚያውቁትን ብቻ ይንገሩን።", back: "ተመለስ", next: "አስቀምጥ እና ቀጥል", required: "ለመቀጠል መልስ ይምረጡ።",
    locationTitle: "አሁን የት ነዎት?", liberty: "በነጻነት ነኝ", detention: "በእስር ላይ ነኝ",
    housingTitle: "አሁን የት ይኖራሉ?", openCentre: "በክፍት መቀበያ ማዕከል", privateAccommodation: "ከክፍት ማዕከል ውጭ — በአፓርታማ፣ ክፍል ወይም ሆስቴል", noStableHousing: "በመንገድ ላይ ወይም ያለ ቋሚ ቦታ",
    protectionTitle: "አሁን በዓለም አቀፍ ጥበቃ ሂደት ውስጥ ነዎት?", protectionYes: "አዎ፣ በሂደቱ ውስጥ ነኝ", protectionNo: "አይ፣ ከሂደቱ ውጭ ነኝ",
    returnTitle: "የመመለሻ ውሳኔ ደርሶዎታል?", returnLead: "ሰነዱ የፖላንድ ስም «decyzja o zobowiązaniu do powrotu» ሊኖረው ይችላል።", yes: "አዎ", no: "አይ", unknown: "አላውቅም",
    identityMethodTitle: "የግል መረጃዎን እንዴት ማስገባት ይፈልጋሉ?", photo: "የTZTC ካርዴን ፎቶ ማንሳት", photoUnavailable: "የTZTC ካርድዎን ግልጽ ፎቶ ያንሱ። ከዚያ የታወቀውን መረጃ ይፈትሹ እና ያረጋግጡ።", manual: "መረጃውን በእጅ ማስገባት", noTztc: "TZTC የለኝም",
    identityTitle: "የግል መረጃዎን ያስገቡ", citizenshipTitle: "ዜግነትዎ ምንድን ነው?", phoneTitle: "የትኛውን ስልክ ቁጥር መጠቀም እንችላለን?", summaryTitle: "መልሶችዎን ያረጋግጡ",
    detentionWarning: "ለደህነትዎ፣ ገጹን ካልተጠቀሙ ይህ ክፍለ ጊዜ በ{seconds} ሰከንድ ውስጥ ይዘጋል።", detentionContinue: "በደህነት ቀጥል", detentionExpired: "የደህነት ክፍለ ጊዜው አብቅቷል።",
  },
};

const supplement: Record<Exclude<AzylGoLocale, "en">, Supplement> = {
  pl: {
    eyebrow: "POCZĄTEK TWOJEJ SPRAWY", lead: "Jedno pytanie na raz. Odpowiedzi zapisujemy na Twoim chronionym koncie.", progress: "Krok {current} z {total}", saving: "Zapisywanie…", saved: "Zapisano", retry: "Spróbuj ponownie",
    saveFailed: "Nie udało się zapisać tej odpowiedzi. Wcześniejsze odpowiedzi pozostają zapisane.", changedElsewhere: "Odpowiedzi zmieniły się w innej karcie. Wczytaliśmy najnowszą wersję.",
    locationLead: "Wybierz swoją obecną sytuację.", libertyHelp: "Nie przebywam w strzeżonym ośrodku.", detentionHelp: "Jestem w strzeżonym ośrodku lub innym miejscu, którego nie mogę swobodnie opuścić.", housingLead: "Wybierz odpowiedź, która najlepiej opisuje dzisiejszą noc.", protectionLead: "To osobna informacja od tego, czy jesteś na wolności, czy w detencji.",
    identityMethodLead: "Przed zapisem potwierdzisz każdą wartość.", manualHelp: "Wpisz imiona, nazwisko, datę urodzenia i dane TZTC.", noTztcHelp: "Wpisz tylko imiona, nazwisko i datę urodzenia.", detentionLead: "W detencji karta TZTC zwykle jest w depozycie, dlatego wpisz dane ręcznie.",
    identityLead: "Wpisz dane dokładnie tak, jak widnieją w dokumentach.", givenNames: "Imię lub imiona", familyName: "Nazwisko", birthDate: "Data urodzenia", tztcNumber: "Numer TZTC", issuedAt: "Data wydania", expiresAt: "Ważna do", photoLabel: "Zdjęcie przedniej strony TZTC", photoAction: "Zrób zdjęcie lub wybierz plik", photoFormats: "JPG, PNG, WebP lub HEIC. Wszystkie rogi muszą być widoczne.", photoPending: "Zdjęcie zapisano. Potwierdź lub popraw pola poniżej.",
    citizenshipLead: "Wybierz wszystkie obywatelstwa, które obecnie posiadasz.", stateless: "Jestem osobą bez obywatelstwa", search: "Wyszukaj kraj", add: "Dodaj obywatelstwo", selected: "Wybrane obywatelstwa", remove: "Usuń {country}", noneFound: "Nie znaleziono kraju.",
    phoneLead: "Numer jest opcjonalny. Dodaj kod kraju, na przykład +48.", phoneLabel: "Numer telefonu", noPhone: "Nie mam numeru telefonu", invalidPhone: "Wpisz numer z kodem kraju, na przykład +48 123 456 789.",
    summaryLead: "Popraw błędne dane, zanim przejdziesz do dokumentów.", edit: "Popraw", confirm: "Wszystko się zgadza — dalej", summaryLocation: "Obecna sytuacja", summaryHousing: "Miejsce pobytu", summaryProtection: "Procedura ochrony międzynarodowej", summaryReturnDecision: "Decyzja powrotowa", summaryIdentity: "Dane osobowe", summaryCitizenship: "Obywatelstwo", summaryPhone: "Telefon", summaryNoPhone: "Brak numeru telefonu",
  },
  uk: {
    eyebrow: "ПОЧАТОК ВАШОЇ СПРАВИ", lead: "Одне запитання за раз. Відповіді зберігаються у вашому захищеному акаунті.", progress: "Крок {current} із {total}", saving: "Збереження…", saved: "Збережено", retry: "Спробувати ще раз",
    saveFailed: "Не вдалося зберегти цю відповідь. Попередні відповіді залишилися збереженими.", changedElsewhere: "Відповіді змінилися в іншій вкладці. Ми завантажили найновішу версію.",
    locationLead: "Оберіть свою поточну ситуацію.", libertyHelp: "Я не перебуваю в охоронюваному центрі.", detentionHelp: "Я перебуваю в охоронюваному центрі або іншому місці, яке не можу вільно залишити.", housingLead: "Оберіть варіант, який найкраще описує місце вашої ночівлі.", protectionLead: "Це окрема інформація від того, чи ви на свободі, чи в детенції.",
    identityMethodLead: "Перед збереженням ви підтвердите кожне значення.", manualHelp: "Введіть імена, прізвище, дату народження та дані TZTC.", noTztcHelp: "Введіть лише імена, прізвище та дату народження.", detentionLead: "У детенції картку TZTC зазвичай зберігають у депозиті, тому введіть дані вручну.",
    identityLead: "Введіть дані точно так, як вони зазначені в документах.", givenNames: "Ім’я або імена", familyName: "Прізвище", birthDate: "Дата народження", tztcNumber: "Номер TZTC", issuedAt: "Дата видачі", expiresAt: "Дійсна до", photoLabel: "Фото лицьового боку TZTC", photoAction: "Зробити фото або вибрати файл", photoFormats: "JPG, PNG, WebP або HEIC. Усі кути мають бути видимі.", photoPending: "Фото збережено. Підтвердьте або виправте поля нижче.",
    citizenshipLead: "Оберіть усі громадянства, які ви зараз маєте.", stateless: "Я особа без громадянства", search: "Знайти країну", add: "Додати громадянство", selected: "Обрані громадянства", remove: "Видалити {country}", noneFound: "Країну не знайдено.",
    phoneLead: "Номер необов’язковий. Вкажіть код країни, наприклад +48.", phoneLabel: "Номер телефону", noPhone: "У мене немає номера телефону", invalidPhone: "Введіть номер із кодом країни, наприклад +48 123 456 789.",
    summaryLead: "Виправте помилки, перш ніж перейти до документів.", edit: "Виправити", confirm: "Усе правильно — продовжити", summaryLocation: "Поточна ситуація", summaryHousing: "Місце проживання", summaryProtection: "Процедура міжнародного захисту", summaryReturnDecision: "Рішення про повернення", summaryIdentity: "Особисті дані", summaryCitizenship: "Громадянство", summaryPhone: "Телефон", summaryNoPhone: "Немає номера телефону",
  },
  ru: {
    eyebrow: "НАЧАЛО ВАШЕГО ДЕЛА", lead: "Один вопрос за раз. Ответы сохраняются в вашем защищённом аккаунте.", progress: "Шаг {current} из {total}", saving: "Сохранение…", saved: "Сохранено", retry: "Попробовать снова",
    saveFailed: "Не удалось сохранить этот ответ. Предыдущие ответы остались сохранены.", changedElsewhere: "Ответы изменились в другой вкладке. Мы загрузили последнюю версию.",
    locationLead: "Выберите свою текущую ситуацию.", libertyHelp: "Я не нахожусь в охраняемом закрытом центре.", detentionHelp: "Я нахожусь в охраняемом центре или другом месте, которое не могу свободно покинуть.", housingLead: "Выберите вариант, который лучше всего описывает место вашей ночёвки.", protectionLead: "Это отдельная информация от того, на свободе вы или в детенции.",
    identityMethodLead: "Перед сохранением вы подтвердите каждое значение.", manualHelp: "Введите имена, фамилию, дату рождения и данные TZTC.", noTztcHelp: "Введите только имена, фамилию и дату рождения.", detentionLead: "В детенции карту TZTC обычно хранят в депозите, поэтому введите данные вручную.",
    identityLead: "Введите данные точно так, как они указаны в документах.", givenNames: "Имя или имена", familyName: "Фамилия", birthDate: "Дата рождения", tztcNumber: "Номер TZTC", issuedAt: "Дата выдачи", expiresAt: "Действительна до", photoLabel: "Фото лицевой стороны TZTC", photoAction: "Сделать фото или выбрать файл", photoFormats: "JPG, PNG, WebP или HEIC. Все углы должны быть видны.", photoPending: "Фото сохранено. Подтвердите или исправьте поля ниже.",
    citizenshipLead: "Выберите все гражданства, которые у вас есть сейчас.", stateless: "Я лицо без гражданства", search: "Найти страну", add: "Добавить гражданство", selected: "Выбранные гражданства", remove: "Удалить {country}", noneFound: "Страна не найдена.",
    phoneLead: "Номер необязателен. Укажите код страны, например +48.", phoneLabel: "Номер телефона", noPhone: "У меня нет номера телефона", invalidPhone: "Введите номер с кодом страны, например +48 123 456 789.",
    summaryLead: "Исправьте ошибки, прежде чем перейти к документам.", edit: "Исправить", confirm: "Всё верно — продолжить", summaryLocation: "Текущая ситуация", summaryHousing: "Место проживания", summaryProtection: "Процедура международной защиты", summaryReturnDecision: "Решение о возвращении", summaryIdentity: "Личные данные", summaryCitizenship: "Гражданство", summaryPhone: "Телефон", summaryNoPhone: "Нет номера телефона",
  },
  be: {
    eyebrow: "ПАЧАТАК ВАШАЙ СПРАВЫ", lead: "Адно пытанне за раз. Адказы захоўваюцца ў вашым абароненым акаўнце.", progress: "Крок {current} з {total}", saving: "Захаванне…", saved: "Захавана", retry: "Паспрабаваць зноў",
    saveFailed: "Не ўдалося захаваць гэты адказ. Папярэднія адказы засталіся захаванымі.", changedElsewhere: "Адказы змяніліся ў іншай укладцы. Мы загрузілі найноўшую версію.",
    locationLead: "Выберыце сваю цяперашнюю сітуацыю.", libertyHelp: "Я не знаходжуся ў ахоўным закрытым цэнтры.", detentionHelp: "Я знаходжуся ў ахоўным цэнтры або іншым месцы, якое не магу свабодна пакінуць.", housingLead: "Выберыце варыянт, які найлепш апісвае месца вашай начоўкі.", protectionLead: "Гэта асобная інфармацыя ад таго, на волі вы ці ў дэтэнцыі.",
    identityMethodLead: "Перад захаваннем вы пацвердзіце кожнае значэнне.", manualHelp: "Увядзіце імёны, прозвішча, дату нараджэння і даныя TZTC.", noTztcHelp: "Увядзіце толькі імёны, прозвішча і дату нараджэння.", detentionLead: "У дэтэнцыі картка TZTC звычайна захоўваецца ў дэпазіце, таму ўвядзіце даныя ўручную.",
    identityLead: "Увядзіце даныя дакладна так, як яны пазначаны ў дакументах.", givenNames: "Імя або імёны", familyName: "Прозвішча", birthDate: "Дата нараджэння", tztcNumber: "Нумар TZTC", issuedAt: "Дата выдачы", expiresAt: "Сапраўдная да", photoLabel: "Фота пярэдняга боку TZTC", photoAction: "Зрабіць фота або выбраць файл", photoFormats: "JPG, PNG, WebP або HEIC. Усе вуглы павінны быць бачныя.", photoPending: "Фота захавана. Пацвердзіце або выпраўце палі ніжэй.",
    citizenshipLead: "Выберыце ўсе грамадзянствы, якія ў вас ёсць цяпер.", stateless: "Я асоба без грамадзянства", search: "Знайсці краіну", add: "Дадаць грамадзянства", selected: "Выбраныя грамадзянствы", remove: "Выдаліць {country}", noneFound: "Краіна не знойдзена.",
    phoneLead: "Нумар неабавязковы. Укажыце код краіны, напрыклад +48.", phoneLabel: "Нумар тэлефона", noPhone: "У мяне няма нумара тэлефона", invalidPhone: "Увядзіце нумар з кодам краіны, напрыклад +48 123 456 789.",
    summaryLead: "Выпраўце памылкі, перш чым перайсці да дакументаў.", edit: "Выправіць", confirm: "Усё правільна — працягнуць", summaryLocation: "Цяперашняя сітуацыя", summaryHousing: "Месца пражывання", summaryProtection: "Працэдура міжнароднай абароны", summaryReturnDecision: "Рашэнне аб вяртанні", summaryIdentity: "Асабістыя даныя", summaryCitizenship: "Грамадзянства", summaryPhone: "Тэлефон", summaryNoPhone: "Няма нумара тэлефона",
  },
  fr: {
    eyebrow: "COMMENCEZ VOTRE DOSSIER", lead: "Une question à la fois. Vos réponses sont enregistrées dans votre compte protégé.", progress: "Étape {current} sur {total}", saving: "Enregistrement…", saved: "Enregistré", retry: "Réessayer",
    saveFailed: "Impossible d’enregistrer cette réponse. Vos réponses précédentes restent enregistrées.", changedElsewhere: "Vos réponses ont changé dans un autre onglet. Nous avons chargé la version la plus récente.",
    locationLead: "Choisissez votre situation actuelle.", libertyHelp: "Je ne suis pas dans un centre de détention surveillé.", detentionHelp: "Je suis dans un centre surveillé ou un autre lieu que je ne peux pas quitter librement.", housingLead: "Choisissez la réponse qui décrit le mieux l’endroit où vous dormez ce soir.", protectionLead: "Cette information est distincte du fait d’être en liberté ou en détention.",
    identityMethodLead: "Vous confirmerez chaque valeur avant son enregistrement.", manualHelp: "Saisissez vos prénoms, votre nom, votre date de naissance et les données de la TZTC.", noTztcHelp: "Saisissez uniquement vos prénoms, votre nom et votre date de naissance.", detentionLead: "En détention, la carte TZTC est généralement conservée au dépôt ; saisissez donc les données manuellement.",
    identityLead: "Saisissez les données exactement comme elles figurent dans vos documents.", givenNames: "Prénom(s)", familyName: "Nom de famille", birthDate: "Date de naissance", tztcNumber: "Numéro TZTC", issuedAt: "Date de délivrance", expiresAt: "Valable jusqu’au", photoLabel: "Photo du recto de votre TZTC", photoAction: "Prendre une photo ou choisir un fichier", photoFormats: "JPG, PNG, WebP ou HEIC. Tous les coins doivent être visibles.", photoPending: "La photo est enregistrée. Confirmez ou corrigez les champs ci-dessous.",
    citizenshipLead: "Choisissez toutes les nationalités que vous possédez actuellement.", stateless: "Je suis apatride", search: "Rechercher un pays", add: "Ajouter une nationalité", selected: "Nationalités sélectionnées", remove: "Supprimer {country}", noneFound: "Aucun pays correspondant.",
    phoneLead: "Le numéro est facultatif. Indiquez l’indicatif du pays, par exemple +48.", phoneLabel: "Numéro de téléphone", noPhone: "Je n’ai pas de numéro de téléphone", invalidPhone: "Saisissez un numéro avec l’indicatif du pays, par exemple +48 123 456 789.",
    summaryLead: "Corrigez les erreurs avant de passer aux documents.", edit: "Modifier", confirm: "Tout est correct — continuer", summaryLocation: "Situation actuelle", summaryHousing: "Hébergement", summaryProtection: "Procédure de protection internationale", summaryReturnDecision: "Décision de retour", summaryIdentity: "Données personnelles", summaryCitizenship: "Nationalité", summaryPhone: "Téléphone", summaryNoPhone: "Aucun numéro de téléphone",
  },
  ar: {
    eyebrow: "ابدأ قضيتك", lead: "سؤال واحد في كل مرة. تُحفظ إجاباتك في حسابك المحمي.", progress: "الخطوة {current} من {total}", saving: "جارٍ الحفظ…", saved: "تم الحفظ", retry: "حاول مرة أخرى",
    saveFailed: "تعذّر حفظ هذه الإجابة. ما زالت إجاباتك السابقة محفوظة.", changedElsewhere: "تغيّرت إجاباتك في علامة تبويب أخرى. حمّلنا أحدث نسخة.",
    locationLead: "اختر وضعك الحالي.", libertyHelp: "لست في مركز احتجاز خاضع للحراسة.", detentionHelp: "أنا في مركز خاضع للحراسة أو مكان آخر لا أستطيع مغادرته بحرية.", housingLead: "اختر الإجابة التي تصف مكان نومك الليلة على أفضل وجه.", protectionLead: "هذه معلومة منفصلة عن كونك حرًا أو في الاحتجاز.",
    identityMethodLead: "ستؤكد كل قيمة قبل حفظها.", manualHelp: "أدخل أسماءك واسم العائلة وتاريخ الميلاد وبيانات TZTC.", noTztcHelp: "أدخل أسماءك واسم العائلة وتاريخ الميلاد فقط.", detentionLead: "في الاحتجاز تُحفظ بطاقة TZTC عادةً في الأمانات، لذلك أدخل البيانات يدويًا.",
    identityLead: "أدخل البيانات تمامًا كما تظهر في مستنداتك.", givenNames: "الاسم أو الأسماء", familyName: "اسم العائلة", birthDate: "تاريخ الميلاد", tztcNumber: "رقم TZTC", issuedAt: "تاريخ الإصدار", expiresAt: "صالحة حتى", photoLabel: "صورة الوجه الأمامي لبطاقة TZTC", photoAction: "التقاط صورة أو اختيار ملف", photoFormats: "JPG أو PNG أو WebP أو HEIC. يجب أن تظهر جميع الزوايا.", photoPending: "حُفظت الصورة. أكد الحقول أدناه أو صححها.",
    citizenshipLead: "اختر جميع الجنسيات التي تحملها حاليًا.", stateless: "أنا عديم الجنسية", search: "ابحث عن دولة", add: "أضف جنسية", selected: "الجنسيات المختارة", remove: "إزالة {country}", noneFound: "لم يتم العثور على دولة مطابقة.",
    phoneLead: "الرقم اختياري. أضف رمز الدولة، مثل +48.", phoneLabel: "رقم الهاتف", noPhone: "ليس لدي رقم هاتف", invalidPhone: "أدخل رقمًا مع رمز الدولة، مثل +48 123 456 789.",
    summaryLead: "صحح أي خطأ قبل الانتقال إلى المستندات.", edit: "تعديل", confirm: "كل شيء صحيح — متابعة", summaryLocation: "الوضع الحالي", summaryHousing: "مكان الإقامة", summaryProtection: "إجراءات الحماية الدولية", summaryReturnDecision: "قرار العودة", summaryIdentity: "البيانات الشخصية", summaryCitizenship: "الجنسية", summaryPhone: "الهاتف", summaryNoPhone: "لا يوجد رقم هاتف",
  },
  "fa-AF": {
    eyebrow: "آغاز پرونده شما", lead: "هر بار یک پرسش. پاسخ‌های شما در حساب محافظت‌شده‌تان ذخیره می‌شود.", progress: "مرحله {current} از {total}", saving: "در حال ذخیره…", saved: "ذخیره شد", retry: "دوباره کوشش کنید",
    saveFailed: "این پاسخ ذخیره نشد. پاسخ‌های قبلی شما همچنان ذخیره است.", changedElsewhere: "پاسخ‌ها در صفحه دیگری تغییر کرد. تازه‌ترین نسخه را بار کردیم.",
    locationLead: "وضعیت فعلی خود را انتخاب کنید.", libertyHelp: "در مرکز بازداشت محافظت‌شده نیستم.", detentionHelp: "در مرکز محافظت‌شده یا جای دیگری هستم که نمی‌توانم آزادانه ترک کنم.", housingLead: "پاسخی را انتخاب کنید که جای خواب امشب شما را بهتر توضیح می‌دهد.", protectionLead: "این معلومات جدا از آزاد بودن یا در بازداشت بودن شماست.",
    identityMethodLead: "پیش از ذخیره، هر مقدار را تأیید می‌کنید.", manualHelp: "نام‌ها، نام خانوادگی، تاریخ تولد و معلومات TZTC را وارد کنید.", noTztcHelp: "فقط نام‌ها، نام خانوادگی و تاریخ تولد را وارد کنید.", detentionLead: "در بازداشت، کارت TZTC معمولاً در امانت نگهداری می‌شود؛ معلومات را دستی وارد کنید.",
    identityLead: "معلومات را دقیقاً همان‌طور که در اسناد شما آمده است وارد کنید.", givenNames: "نام یا نام‌ها", familyName: "نام خانوادگی", birthDate: "تاریخ تولد", tztcNumber: "شماره TZTC", issuedAt: "تاریخ صدور", expiresAt: "اعتبار تا", photoLabel: "عکس روی کارت TZTC", photoAction: "عکس بگیرید یا فایل انتخاب کنید", photoFormats: "JPG، PNG، WebP یا HEIC. همه گوشه‌ها باید دیده شود.", photoPending: "عکس ذخیره شد. بخش‌های زیر را تأیید یا اصلاح کنید.",
    citizenshipLead: "همه تابعیت‌هایی را که اکنون دارید انتخاب کنید.", stateless: "بدون تابعیت هستم", search: "کشور را جستجو کنید", add: "تابعیت اضافه کنید", selected: "تابعیت‌های انتخاب‌شده", remove: "حذف {country}", noneFound: "کشور مطابق پیدا نشد.",
    phoneLead: "شماره اختیاری است. کود کشور را اضافه کنید، مثلاً +48.", phoneLabel: "شماره تیلفون", noPhone: "شماره تیلفون ندارم", invalidPhone: "شماره را با کود کشور وارد کنید، مثلاً +48 123 456 789.",
    summaryLead: "پیش از رفتن به اسناد، اشتباه‌ها را اصلاح کنید.", edit: "اصلاح", confirm: "همه‌چیز درست است — ادامه", summaryLocation: "وضعیت فعلی", summaryHousing: "محل اقامت", summaryProtection: "روند حمایت بین‌المللی", summaryReturnDecision: "تصمیم بازگشت", summaryIdentity: "معلومات شخصی", summaryCitizenship: "تابعیت", summaryPhone: "تیلفون", summaryNoPhone: "شماره تیلفون نیست",
  },
  "fa-IR": {
    eyebrow: "شروع پرونده شما", lead: "هر بار یک پرسش. پاسخ‌ها در حساب محافظت‌شده شما ذخیره می‌شوند.", progress: "مرحله {current} از {total}", saving: "در حال ذخیره…", saved: "ذخیره شد", retry: "دوباره تلاش کنید",
    saveFailed: "این پاسخ ذخیره نشد. پاسخ‌های قبلی شما همچنان ذخیره هستند.", changedElsewhere: "پاسخ‌ها در برگه دیگری تغییر کردند. تازه‌ترین نسخه را بارگذاری کردیم.",
    locationLead: "وضعیت فعلی خود را انتخاب کنید.", libertyHelp: "در مرکز بازداشت حفاظت‌شده نیستم.", detentionHelp: "در مرکز حفاظت‌شده یا جای دیگری هستم که نمی‌توانم آزادانه ترک کنم.", housingLead: "پاسخی را انتخاب کنید که محل خواب امشب شما را بهتر توصیف می‌کند.", protectionLead: "این اطلاعات جدا از آزاد بودن یا در بازداشت بودن شماست.",
    identityMethodLead: "پیش از ذخیره، هر مقدار را تأیید می‌کنید.", manualHelp: "نام‌ها، نام خانوادگی، تاریخ تولد و اطلاعات TZTC را وارد کنید.", noTztcHelp: "فقط نام‌ها، نام خانوادگی و تاریخ تولد را وارد کنید.", detentionLead: "در بازداشت، کارت TZTC معمولاً در امانت نگهداری می‌شود؛ اطلاعات را دستی وارد کنید.",
    identityLead: "اطلاعات را دقیقاً همان‌طور که در مدارک شما آمده است وارد کنید.", givenNames: "نام یا نام‌ها", familyName: "نام خانوادگی", birthDate: "تاریخ تولد", tztcNumber: "شماره TZTC", issuedAt: "تاریخ صدور", expiresAt: "معتبر تا", photoLabel: "عکس روی کارت TZTC", photoAction: "عکس بگیرید یا فایل انتخاب کنید", photoFormats: "JPG، PNG، WebP یا HEIC. همه گوشه‌ها باید دیده شوند.", photoPending: "عکس ذخیره شد. فیلدهای زیر را تأیید یا اصلاح کنید.",
    citizenshipLead: "همه تابعیت‌هایی را که اکنون دارید انتخاب کنید.", stateless: "بدون تابعیت هستم", search: "جستجوی کشور", add: "افزودن تابعیت", selected: "تابعیت‌های انتخاب‌شده", remove: "حذف {country}", noneFound: "کشور مطابقی پیدا نشد.",
    phoneLead: "شماره اختیاری است. کد کشور را اضافه کنید، مثلاً +48.", phoneLabel: "شماره تلفن", noPhone: "شماره تلفن ندارم", invalidPhone: "شماره را با کد کشور وارد کنید، مثلاً +48 123 456 789.",
    summaryLead: "پیش از رفتن به مدارک، اشتباه‌ها را اصلاح کنید.", edit: "اصلاح", confirm: "همه‌چیز درست است — ادامه", summaryLocation: "وضعیت فعلی", summaryHousing: "محل اقامت", summaryProtection: "روند حمایت بین‌المللی", summaryReturnDecision: "تصمیم بازگشت", summaryIdentity: "اطلاعات شخصی", summaryCitizenship: "تابعیت", summaryPhone: "تلفن", summaryNoPhone: "شماره تلفنی ثبت نشده",
  },
  ps: {
    eyebrow: "ستاسې د قضیې پیل", lead: "هر ځل یوه پوښتنه. ځوابونه مو په خوندي حساب کې ساتل کېږي.", progress: "ګام {current} له {total}", saving: "خوندي کېږي…", saved: "خوندي شو", retry: "بیا هڅه وکړئ",
    saveFailed: "دا ځواب خوندي نه شو. پخواني ځوابونه مو لا هم خوندي دي.", changedElsewhere: "ځوابونه په بله پاڼه کې بدل شوي. موږ وروستۍ بڼه راوړې ده.",
    locationLead: "خپل اوسنی حالت وټاکئ.", libertyHelp: "زه په ساتل شوي توقیفي مرکز کې نه یم.", detentionHelp: "زه په ساتل شوي مرکز یا بل ځای کې یم چې په خپله ترې وتلی نه شم.", housingLead: "هغه ځواب وټاکئ چې د نن شپې د خوب ځای مو ښه بیانوي.", protectionLead: "دا له آزادۍ یا توقیف سره جلا معلومات دي.",
    identityMethodLead: "د خوندي کولو مخکې به هر ارزښت تایید کړئ.", manualHelp: "نومونه، تخلص، د زېږېدو نېټه او د TZTC معلومات ولیکئ.", noTztcHelp: "یوازې نومونه، تخلص او د زېږېدو نېټه ولیکئ.", detentionLead: "په توقیف کې د TZTC کارت عموماً په امانت کې ساتل کېږي؛ معلومات په لاس داخل کړئ.",
    identityLead: "معلومات بالکل د خپلو اسنادو په شان ولیکئ.", givenNames: "نوم یا نومونه", familyName: "تخلص", birthDate: "د زېږېدو نېټه", tztcNumber: "د TZTC شمېره", issuedAt: "د صادرېدو نېټه", expiresAt: "تر دې نېټې معتبر", photoLabel: "د TZTC د مخ عکس", photoAction: "عکس واخلئ یا فایل وټاکئ", photoFormats: "JPG، PNG، WebP یا HEIC. ټولې څنډې باید ښکاره وي.", photoPending: "عکس خوندي شو. لاندې برخې تایید یا سمې کړئ.",
    citizenshipLead: "ټول هغه تابعیتونه وټاکئ چې اوس یې لرئ.", stateless: "زه بې تابعیته یم", search: "هېواد ولټوئ", add: "تابعیت زیات کړئ", selected: "ټاکل شوي تابعیتونه", remove: "{country} لرې کړئ", noneFound: "ورته هېواد ونه موندل شو.",
    phoneLead: "شمېره اختیاري ده. د هېواد کود ورسره ولیکئ، لکه +48.", phoneLabel: "د ټیلیفون شمېره", noPhone: "د ټیلیفون شمېره نه لرم", invalidPhone: "شمېره د هېواد له کود سره ولیکئ، لکه +48 123 456 789.",
    summaryLead: "اسنادو ته له تلو مخکې تېروتنې سمې کړئ.", edit: "سمول", confirm: "هر څه سم دي — دوام", summaryLocation: "اوسنی حالت", summaryHousing: "د اوسېدو ځای", summaryProtection: "د نړیوال خوندیتوب پروسه", summaryReturnDecision: "د بېرته ستنېدو پرېکړه", summaryIdentity: "شخصي معلومات", summaryCitizenship: "تابعیت", summaryPhone: "ټیلیفون", summaryNoPhone: "د ټیلیفون شمېره نشته",
  },
  ur: {
    eyebrow: "اپنا کیس شروع کریں", lead: "ایک وقت میں ایک سوال۔ جوابات آپ کے محفوظ اکاؤنٹ میں محفوظ ہوتے ہیں۔", progress: "مرحلہ {current} از {total}", saving: "محفوظ کیا جا رہا ہے…", saved: "محفوظ ہو گیا", retry: "دوبارہ کوشش کریں",
    saveFailed: "یہ جواب محفوظ نہیں ہو سکا۔ آپ کے پچھلے جوابات محفوظ ہیں۔", changedElsewhere: "جوابات دوسری ٹیب میں بدل گئے۔ ہم نے تازہ ترین صورت حال لوڈ کر دی ہے۔",
    locationLead: "اپنی موجودہ حالت منتخب کریں۔", libertyHelp: "میں کسی محافظت والے حراستی مرکز میں نہیں ہوں۔", detentionHelp: "میں محافظت والے مرکز یا ایسی جگہ ہوں جسے آزادانہ نہیں چھوڑ سکتا۔", housingLead: "وہ جواب منتخب کریں جو آج رات کے رہنے کی جگہ کو بہتر بیان کرتا ہے۔", protectionLead: "یہ آزادی یا حراست سے الگ معلومات ہے۔",
    identityMethodLead: "محفوظ کرنے سے پہلے آپ ہر قدر کی تصدیق کریں گے۔", manualHelp: "اپنے نام، خاندانی نام، تاریخ پیدائش اور TZTC کی تفصیل درج کریں۔", noTztcHelp: "صرف اپنے نام، خاندانی نام اور تاریخ پیدائش درج کریں۔", detentionLead: "حراست میں TZTC عموماً امانت میں رکھا جاتا ہے، اس لیے معلومات خود درج کریں۔",
    identityLead: "معلومات بالکل ویسے درج کریں جیسے آپ کی دستاویزات میں ہیں۔", givenNames: "نام یا نام", familyName: "خاندانی نام", birthDate: "تاریخ پیدائش", tztcNumber: "TZTC نمبر", issuedAt: "اجرا کی تاریخ", expiresAt: "میعاد", photoLabel: "TZTC کے سامنے والے رخ کی تصویر", photoAction: "تصویر لیں یا فائل منتخب کریں", photoFormats: "JPG، PNG، WebP یا HEIC۔ تمام کونے نظر آنے چاہییں۔", photoPending: "تصویر محفوظ ہو گئی۔ نیچے کے خانے درست یا تصدیق کریں۔",
    citizenshipLead: "وہ تمام شہریتیں منتخب کریں جو اس وقت آپ کے پاس ہیں۔", stateless: "میں بے وطن ہوں", search: "ملک تلاش کریں", add: "شہریت شامل کریں", selected: "منتخب شہریتیں", remove: "{country} ہٹائیں", noneFound: "کوئی مماثل ملک نہیں ملا۔",
    phoneLead: "نمبر اختیاری ہے۔ ملک کا کوڈ شامل کریں، مثلاً +48۔", phoneLabel: "فون نمبر", noPhone: "میرے پاس فون نمبر نہیں ہے", invalidPhone: "ملک کے کوڈ کے ساتھ نمبر درج کریں، مثلاً +48 123 456 789۔",
    summaryLead: "دستاویزات پر جانے سے پہلے غلطیاں درست کریں۔", edit: "درست کریں", confirm: "سب درست ہے — آگے بڑھیں", summaryLocation: "موجودہ حالت", summaryHousing: "رہائش", summaryProtection: "بین الاقوامی تحفظ کا عمل", summaryReturnDecision: "واپسی کا فیصلہ", summaryIdentity: "ذاتی معلومات", summaryCitizenship: "شہریت", summaryPhone: "فون", summaryNoPhone: "فون نمبر موجود نہیں",
  },
  so: {
    eyebrow: "BILOW KIISKAAGA", lead: "Hal su’aal markiiba. Jawaabaha waxaa lagu kaydiyaa akoonkaaga la ilaaliyo.", progress: "Tallaabada {current} ee {total}", saving: "Waa la kaydinayaa…", saved: "Waa la kaydiyey", retry: "Mar kale isku day",
    saveFailed: "Jawaabtan lama kaydin. Jawaabihii hore weli way kaydsan yihiin.", changedElsewhere: "Jawaabaha waxay ku beddelmeen tab kale. Waxaan soo qaadnay nooca ugu dambeeya.",
    locationLead: "Dooro xaaladdaada hadda.", libertyHelp: "Kuma jiro xarun xiran oo la ilaaliyo.", detentionHelp: "Waxaan ku jiraa xarun la ilaaliyo ama meel kale oo aanan si xor ah uga bixi karin.", housingLead: "Dooro jawaabta sida ugu fiican u sheegaysa meesha aad caawa seexanayso.", protectionLead: "Tani way ka madax bannaan tahay inaad xor tahay ama xiran tahay.",
    identityMethodLead: "Waxaad xaqiijin doontaa xog kasta ka hor kaydinta.", manualHelp: "Geli magacyada, magaca qoyska, taariikhda dhalashada iyo faahfaahinta TZTC.", noTztcHelp: "Geli oo keliya magacyada, magaca qoyska iyo taariikhda dhalashada.", detentionLead: "Xarunta xiran, kaarka TZTC badanaa kayd ayaa lagu hayaa; xogta gacanta ku geli.",
    identityLead: "Xogta u geli sida saxda ah ee ay dukumentiyadaada ugu qoran tahay.", givenNames: "Magaca ama magacyada", familyName: "Magaca qoyska", birthDate: "Taariikhda dhalashada", tztcNumber: "Lambarka TZTC", issuedAt: "Taariikhda bixinta", expiresAt: "Wuxuu dhacayaa", photoLabel: "Sawirka wejiga hore ee TZTC", photoAction: "Sawir qaad ama fayl dooro", photoFormats: "JPG, PNG, WebP ama HEIC. Dhammaan geesuhu waa inay muuqdaan.", photoPending: "Sawirka waa la kaydiyey. Xaqiiji ama sax meelaha hoose.",
    citizenshipLead: "Dooro dhammaan jinsiyadaha aad hadda haysato.", stateless: "Waxaan ahay qof aan jinsiyad lahayn", search: "Raadi dal", add: "Ku dar jinsiyad", selected: "Jinsiyadaha la doortay", remove: "Ka saar {country}", noneFound: "Dal u dhigma lama helin.",
    phoneLead: "Lambarku waa ikhtiyaari. Ku dar furaha dalka, tusaale +48.", phoneLabel: "Lambarka telefoonka", noPhone: "Ma haysto lambar telefoon", invalidPhone: "Geli lambar leh furaha dalka, tusaale +48 123 456 789.",
    summaryLead: "Sax wixii qaldan ka hor intaadan u gudbin dukumentiyada.", edit: "Sax", confirm: "Wax walba waa sax — sii wad", summaryLocation: "Xaaladda hadda", summaryHousing: "Hoyga", summaryProtection: "Habraaca magangelyada caalamiga ah", summaryReturnDecision: "Go’aanka celinta", summaryIdentity: "Xogta gaarka ah", summaryCitizenship: "Jinsiyadda", summaryPhone: "Telefoonka", summaryNoPhone: "Lambar telefoon ma jiro",
  },
  am: {
    eyebrow: "ጉዳይዎን ይጀምሩ", lead: "በአንድ ጊዜ አንድ ጥያቄ። መልሶችዎ በተጠበቀው መለያዎ ውስጥ ይቀመጣሉ።", progress: "ደረጃ {current} ከ{total}", saving: "በማስቀመጥ ላይ…", saved: "ተቀምጧል", retry: "እንደገና ይሞክሩ",
    saveFailed: "ይህን መልስ ማስቀመጥ አልተቻለም። ቀደም ያሉ መልሶችዎ እንደተቀመጡ ናቸው።", changedElsewhere: "መልሶችዎ በሌላ ትር ተቀይረዋል። አዲሱን ስሪት ጭነናል።",
    locationLead: "አሁን ያሉበትን ሁኔታ ይምረጡ።", libertyHelp: "በሚጠበቅ የእስር ማዕከል ውስጥ አይደለሁም።", detentionHelp: "በሚጠበቅ ማዕከል ወይም በነፃነት መውጣት በማልችልበት ሌላ ቦታ ነኝ።", housingLead: "የዛሬ ማታ መኝታዎን በተሻለ የሚገልጸውን መልስ ይምረጡ።", protectionLead: "ይህ ከነፃነት ወይም ከእስር ሁኔታ የተለየ መረጃ ነው።",
    identityMethodLead: "ከመቀመጡ በፊት እያንዳንዱን መረጃ ያረጋግጣሉ።", manualHelp: "ስሞችዎን፣ የቤተሰብ ስም፣ የትውልድ ቀን እና የTZTC መረጃ ያስገቡ።", noTztcHelp: "ስሞችዎን፣ የቤተሰብ ስም እና የትውልድ ቀን ብቻ ያስገቡ።", detentionLead: "በእስር ቦታ TZTC ካርድ ብዙውን ጊዜ በአደራ ይቀመጣል፤ መረጃዎን በእጅ ያስገቡ።",
    identityLead: "መረጃውን በሰነዶችዎ ላይ እንደተጻፈው በትክክል ያስገቡ።", givenNames: "ስም ወይም ስሞች", familyName: "የቤተሰብ ስም", birthDate: "የትውልድ ቀን", tztcNumber: "የTZTC ቁጥር", issuedAt: "የተሰጠበት ቀን", expiresAt: "የሚያበቃበት ቀን", photoLabel: "የTZTC የፊት ገጽ ፎቶ", photoAction: "ፎቶ ያንሱ ወይም ፋይል ይምረጡ", photoFormats: "JPG፣ PNG፣ WebP ወይም HEIC። ሁሉም ጠርዞች መታየት አለባቸው።", photoPending: "ፎቶው ተቀምጧል። ከታች ያሉትን መስኮች ያረጋግጡ ወይም ያስተካክሉ።",
    citizenshipLead: "አሁን ያሉዎትን ዜግነቶች በሙሉ ይምረጡ።", stateless: "ዜግነት የለኝም", search: "አገር ይፈልጉ", add: "ዜግነት ያክሉ", selected: "የተመረጡ ዜግነቶች", remove: "{country}ን ያስወግዱ", noneFound: "የሚዛመድ አገር አልተገኘም።",
    phoneLead: "ቁጥሩ አማራጭ ነው። የአገር ኮድ ያክሉ፣ ለምሳሌ +48።", phoneLabel: "ስልክ ቁጥር", noPhone: "ስልክ ቁጥር የለኝም", invalidPhone: "ከአገር ኮድ ጋር ቁጥር ያስገቡ፣ ለምሳሌ +48 123 456 789።",
    summaryLead: "ወደ ሰነዶች ከመቀጠልዎ በፊት ስህተቶችን ያስተካክሉ።", edit: "አስተካክል", confirm: "ሁሉም ትክክል ነው — ቀጥል", summaryLocation: "የአሁኑ ሁኔታ", summaryHousing: "መኖሪያ", summaryProtection: "የዓለም አቀፍ ጥበቃ ሂደት", summaryReturnDecision: "የመመለሻ ውሳኔ", summaryIdentity: "የግል መረጃ", summaryCitizenship: "ዜግነት", summaryPhone: "ስልክ", summaryNoPhone: "ስልክ ቁጥር የለም",
  },
};

export const intakeR1LocaleRegistry: Record<AzylGoLocale, IntakeR1Messages> = {
  pl: localized(core.pl, supplement.pl),
  en: intakeR1En,
  uk: localized(core.uk, supplement.uk),
  ru: localized(core.ru, supplement.ru),
  be: localized(core.be, supplement.be),
  fr: localized(core.fr, supplement.fr),
  ar: localized(core.ar, supplement.ar),
  "fa-AF": localized(core["fa-AF"], supplement["fa-AF"]),
  "fa-IR": localized(core["fa-IR"], supplement["fa-IR"]),
  ps: localized(core.ps, supplement.ps),
  ur: localized(core.ur, supplement.ur),
  so: localized(core.so, supplement.so),
  am: localized(core.am, supplement.am),
};

export function intakeR1Messages(locale: AzylGoLocale): IntakeR1Messages {
  return messagesWithEnglishFallback(intakeR1LocaleRegistry, locale);
}
