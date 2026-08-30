import {
  AZYLGO_FALLBACK_LOCALE,
  type AzylGoLocale,
} from "../../lib/azylgo-locale";
import {
  AZYLGO_CAPABILITY_LOCALES,
  supportsAzylGoCapability,
} from "../../lib/i18n-capabilities";

export type LifeToLawMessages = {
  eyebrow: string; title: string; lead: string; placeholder: string; explain: string;
  textMode: string; voiceMode: string; photoMode: string; photoHint: string; send: string; listening: string;
  unsupportedVoice: string; understood: string; yes: string; no: string; why: string;
  unknown: string; later: string; next: string; back: string; edit: string; saveError: string; loading: string;
  active: string; resume: string; reviewTitle: string; reviewLead: string; answers: string; downloadPrepared: string;
  needed: string; source: string; official: string; freeForm: string; downloadDraft: string;
  nextStage: string; signed: string; readyToSend: string; addProof: string; chooseProof: string; noProof: string; proofSaved: string; sent: string; waiting: string; complete: string;
  clarification: string; urgentDetention: string; urgentDecision: string;
  fromIntake: string; fromUser: string; submitTitle: string; recipient: string; channels: string; signDateNote: string;
  preparedBoundary: string; checkedAt: string;
};

export const lifeToLawR1LocaleRegistry = {
  pl: {
    eyebrow: "CO SIĘ ZMIENIŁO?", title: "Powiedz, co się wydarzyło.", lead: "Nie musisz znać nazwy wniosku. Najpierw sprawdzimy, czy dobrze Cię rozumiemy.",
    placeholder: "Np. przeprowadziłem się, zgubiłam TZTC albo dziecko potrzebuje podręczników…", explain: "Jedna sytuacja własnymi słowami.",
    textMode: "Napisz", voiceMode: "Powiedz", photoMode: "Dodaj zdjęcie lub dokument", photoHint: "Plik zapisujemy jako dokument. Rodzaj procedury ustalamy dopiero po Twoim opisie i potwierdzeniu.", send: "Sprawdź, co zrobić", listening: "Słucham…",
    unsupportedVoice: "Ta przeglądarka nie obsługuje rozpoznawania mowy. Możesz nadal wpisać wiadomość.", understood: "Czy dobrze rozumiem?", yes: "Tak, dokładnie", no: "Nie, doprecyzuję", why: "Dlaczego pytamy",
    unknown: "Nie wiem", later: "Wrócę później", next: "Dalej", back: "Wstecz", edit: "Zmień", saveError: "Nie udało się bezpiecznie zapisać. Odpowiedzi pozostają na ekranie — spróbuj ponownie.", loading: "Zapisuję…",
    active: "ROZPOCZĘTE SPRAWY", resume: "Kontynuuj", reviewTitle: "Sprawdź odpowiedzi", reviewLead: "Nic nie zostanie wysłane automatycznie. Najpierw sprawdź dane i załączniki.", answers: "Twoje odpowiedzi", downloadPrepared: "Pobierz wypełniony dokument PDF",
    needed: "Co trzeba dołączyć", source: "Oficjalne źródło UdSC", official: "Oficjalny formularz UdSC", freeForm: "Pismo bez urzędowego formularza", downloadDraft: "Pobierz przygotowaną treść pisma",
    nextStage: "Dane sprawdzone — przejdź do podpisu", signed: "Dokument podpisany", readyToSend: "Gotowe do złożenia", addProof: "Dodaj potwierdzenie wysłania", chooseProof: "Wybierz zapisany plik potwierdzenia", noProof: "Najpierw dodaj potwierdzenie w dokumentach", proofSaved: "Zapisz ten dowód i czekaj na odpowiedź", sent: "Oznacz jako wysłane", waiting: "Czekam na odpowiedź", complete: "Zakończ sprawę",
    clarification: "Której części dotyczy ta zmiana? Napisz jeszcze jedno zdanie: pomoc, dokument, szkoła, praca, przesłuchanie czy dane osobowe.", urgentDetention: "To może wymagać pilnej ścieżki dotyczącej detencji.", urgentDecision: "To może wymagać pilnego sprawdzenia decyzji i terminu odwołania.",
    fromIntake: "Z profilu — sprawdź", fromUser: "Podane przez Ciebie", submitTitle: "Gdzie i jak złożyć", recipient: "Odbiorca", channels: "Sposoby złożenia", signDateNote: "Datę i podpis wpisz dopiero w chwili podpisywania lub wysyłki.",
    preparedBoundary: "To przygotowana kopia, nie dokument wysłany. AzylGo nie jest urzędem: sprawdź dane, podpisz dokument i złóż go wskazanym kanałem.", checkedAt: "Źródło sprawdzone przez AzylGo",
  },
  en: {
    eyebrow: "WHAT CHANGED?", title: "Tell us what happened.", lead: "You do not need to know the form name. First we will check that we understood you correctly.",
    placeholder: "For example: I moved, lost my TZTC, or my child needs textbooks…", explain: "One situation, in your own words.", textMode: "Type", voiceMode: "Speak", photoMode: "Add a photo or document", photoHint: "We save the file as a document. We choose a procedure only after your description and confirmation.", send: "Check what to do", listening: "Listening…",
    unsupportedVoice: "This browser does not support speech recognition. You can still type your message.", understood: "Did I understand correctly?", yes: "Yes, exactly", no: "No, I will clarify", why: "Why we ask",
    unknown: "I do not know", later: "Come back later", next: "Next", back: "Back", edit: "Change", saveError: "We could not save safely. Your answers remain on screen — try again.", loading: "Saving…",
    active: "STARTED MATTERS", resume: "Continue", reviewTitle: "Check your answers", reviewLead: "Nothing is sent automatically. Check the details and attachments first.", answers: "Your answers", downloadPrepared: "Download the completed PDF document",
    needed: "What to attach", source: "Official UdSC source", official: "Official UdSC form", freeForm: "Written request with no official form", downloadDraft: "Download the prepared letter text",
    nextStage: "Details checked — continue to signature", signed: "Document signed", readyToSend: "Ready to file", addProof: "Add proof of sending", chooseProof: "Choose the stored proof file", noProof: "First add the proof under Documents", proofSaved: "Save this proof and wait for a reply", sent: "Mark as sent", waiting: "I am waiting for a reply", complete: "Close this matter",
    clarification: "What did this change concern? Add one sentence: assistance, document, school, work, interview, or personal data.", urgentDetention: "This may need the urgent detention route.", urgentDecision: "This may need an urgent decision and appeal-deadline check.",
    fromIntake: "From your profile — check", fromUser: "Provided by you", submitTitle: "Where and how to file", recipient: "Recipient", channels: "Filing methods", signDateNote: "Add the date and signature only when you actually sign or send the document.",
    preparedBoundary: "This is a prepared copy, not a filed document. AzylGo is not an authority: check the details, sign the document, and file it through one of the listed channels.", checkedAt: "Source checked by AzylGo",
  },
  ru: {
    eyebrow: "ЧТО ИЗМЕНИЛОСЬ?", title: "Расскажите, что произошло.", lead: "Не нужно знать название бланка. Сначала мы проверим, правильно ли вас поняли.",
    placeholder: "Например: я переехал, потеряла TZTC или ребёнку нужны учебники…", explain: "Одна ситуация — своими словами.", textMode: "Написать", voiceMode: "Сказать", photoMode: "Добавить фото или документ", photoHint: "Файл сохраняется как документ. Процедуру выбираем только после вашего описания и подтверждения.", send: "Проверить, что делать", listening: "Слушаю…",
    unsupportedVoice: "Этот браузер не поддерживает распознавание речи. Сообщение можно ввести текстом.", understood: "Я правильно понял?", yes: "Да, именно так", no: "Нет, уточню", why: "Почему мы спрашиваем",
    unknown: "Не знаю", later: "Вернуться позже", next: "Дальше", back: "Назад", edit: "Изменить", saveError: "Не удалось безопасно сохранить. Ответы остались на экране — попробуйте ещё раз.", loading: "Сохраняю…",
    active: "НАЧАТЫЕ ДЕЛА", resume: "Продолжить", reviewTitle: "Проверьте ответы", reviewLead: "Ничего не отправляется автоматически. Сначала проверьте данные и приложения.", answers: "Ваши ответы", downloadPrepared: "Скачать заполненный документ PDF",
    needed: "Что приложить", source: "Официальный источник UdSC", official: "Официальный бланк UdSC", freeForm: "Письмо без официального бланка", downloadDraft: "Скачать подготовленный текст письма",
    nextStage: "Данные проверены — перейти к подписи", signed: "Документ подписан", readyToSend: "Готово к подаче", addProof: "Добавить подтверждение отправки", chooseProof: "Выберите сохранённый файл подтверждения", noProof: "Сначала добавьте подтверждение в Документы", proofSaved: "Сохранить этот файл и ждать ответа", sent: "Отметить как отправленное", waiting: "Жду ответа", complete: "Завершить дело",
    clarification: "Чего касается изменение? Добавьте одно предложение: помощь, документ, школа, работа, интервью или персональные данные.", urgentDetention: "Возможно, нужна срочная ветка по детенции.", urgentDecision: "Возможно, нужно срочно проверить решение и срок обжалования.",
    fromIntake: "Из профиля — проверьте", fromUser: "Указано вами", submitTitle: "Куда и как подать", recipient: "Получатель", channels: "Способы подачи", signDateNote: "Дату и подпись ставьте только в момент фактического подписания или отправки.",
    preparedBoundary: "Это подготовленная копия, а не поданный документ. AzylGo не является органом власти: проверьте данные, подпишите документ и подайте его одним из указанных способов.", checkedAt: "Источник проверен AzylGo",
  },
  uk: {
    eyebrow: "ЩО ЗМІНИЛОСЯ?", title: "Розкажіть, що сталося.", lead: "Не потрібно знати назву бланка. Спочатку ми перевіримо, чи правильно вас зрозуміли.",
    placeholder: "Наприклад: я переїхав, втратила TZTC або дитині потрібні підручники…", explain: "Одна ситуація — своїми словами.", textMode: "Написати", voiceMode: "Сказати", photoMode: "Додати фото або документ", photoHint: "Файл зберігається як документ. Процедуру обираємо лише після вашого опису й підтвердження.", send: "Перевірити, що робити", listening: "Слухаю…",
    unsupportedVoice: "Цей браузер не підтримує розпізнавання мовлення. Повідомлення можна ввести текстом.", understood: "Я правильно зрозумів?", yes: "Так, саме так", no: "Ні, уточню", why: "Чому ми запитуємо",
    unknown: "Не знаю", later: "Повернутися пізніше", next: "Далі", back: "Назад", edit: "Змінити", saveError: "Не вдалося безпечно зберегти. Відповіді залишилися на екрані — спробуйте ще раз.", loading: "Зберігаю…",
    active: "РОЗПОЧАТІ СПРАВИ", resume: "Продовжити", reviewTitle: "Перевірте відповіді", reviewLead: "Нічого не надсилається автоматично. Спочатку перевірте дані й додатки.", answers: "Ваші відповіді", downloadPrepared: "Завантажити заповнений документ PDF",
    needed: "Що додати", source: "Офіційне джерело UdSC", official: "Офіційний бланк UdSC", freeForm: "Лист без офіційного бланка", downloadDraft: "Завантажити підготовлений текст листа",
    nextStage: "Дані перевірено — перейти до підпису", signed: "Документ підписано", readyToSend: "Готово до подання", addProof: "Додати підтвердження надсилання", chooseProof: "Виберіть збережений файл підтвердження", noProof: "Спочатку додайте підтвердження в Документи", proofSaved: "Зберегти цей файл і чекати відповіді", sent: "Позначити як надіслане", waiting: "Чекаю на відповідь", complete: "Завершити справу",
    clarification: "Чого стосується зміна? Додайте одне речення: допомога, документ, школа, робота, інтерв’ю або персональні дані.", urgentDetention: "Можливо, потрібна термінова гілка щодо детенції.", urgentDecision: "Можливо, потрібно терміново перевірити рішення й строк оскарження.",
    fromIntake: "Із профілю — перевірте", fromUser: "Вказано вами", submitTitle: "Куди і як подати", recipient: "Одержувач", channels: "Способи подання", signDateNote: "Дату й підпис ставте лише під час фактичного підписання або надсилання.",
    preparedBoundary: "Це підготовлена копія, а не поданий документ. AzylGo не є органом влади: перевірте дані, підпишіть документ і подайте його одним із зазначених способів.", checkedAt: "Джерело перевірено AzylGo",
  },
} satisfies Record<
  (typeof AZYLGO_CAPABILITY_LOCALES.lifeToLaw)[number],
  LifeToLawMessages
>;

export function lifeToLawMessages(locale: AzylGoLocale): LifeToLawMessages {
  if (supportsAzylGoCapability("lifeToLaw", locale)) {
    return lifeToLawR1LocaleRegistry[
      locale as (typeof AZYLGO_CAPABILITY_LOCALES.lifeToLaw)[number]
    ];
  }
  return lifeToLawR1LocaleRegistry[AZYLGO_FALLBACK_LOCALE];
}
