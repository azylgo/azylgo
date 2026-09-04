import type { AzylGoLocale } from "../../lib/azylgo-locale";
import type {
  ApplicantRouteKey,
  CabinetMessages,
  CabinetRouteCopy,
  ProfessionalRouteKey,
} from "./cabinet";

type NonEnglishLocale = Exclude<AzylGoLocale, "en">;
type LocalizedCabinetBase = Omit<CabinetMessages, "assembly" | "drafting">;
type LocaleSpec = Pick<CabinetMessages, "shell" | "common" | "actions" | "nav"> & {
  applicantTitles: Record<ApplicantRouteKey, string>;
  professionalTitles: Record<ProfessionalRouteKey, string>;
  applicantLead: string;
  applicantEmptyTitle: string;
  applicantEmptyBody: string;
  professionalLead: string;
  professionalEmptyTitle: string;
  professionalEmptyBody: string;
};

function fill(template: string, title: string) {
  return template.replaceAll("{section}", title);
}

function route(title: string, lead: string, emptyTitle: string, emptyBody: string): CabinetRouteCopy {
  return {
    eyebrow: title,
    title,
    lead: fill(lead, title),
    emptyTitle: fill(emptyTitle, title),
    emptyBody: fill(emptyBody, title),
  };
}

function routes<K extends string>(
  titles: Record<K, string>,
  lead: string,
  emptyTitle: string,
  emptyBody: string,
) {
  return Object.fromEntries(
    (Object.entries(titles) as [K, string][]).map(([key, title]) => [
      key,
      route(title, lead, emptyTitle, emptyBody),
    ]),
  ) as Record<K, CabinetRouteCopy>;
}

function locale(spec: LocaleSpec): LocalizedCabinetBase {
  return {
    shell: spec.shell,
    common: spec.common,
    actions: spec.actions,
    nav: spec.nav,
    applicantRoutes: routes(
      spec.applicantTitles,
      spec.applicantLead,
      spec.applicantEmptyTitle,
      spec.applicantEmptyBody,
    ),
    professionalRoutes: routes(
      spec.professionalTitles,
      spec.professionalLead,
      spec.professionalEmptyTitle,
      spec.professionalEmptyBody,
    ),
  };
}

const pl = locale({
  shell: { applicantWorkspace: "Twoja sprawa w AzylGo", professionalWorkspace: "Panel profesjonalisty", navigation: "Nawigacja panelu", account: "Konto i język", openMenu: "Otwórz nawigację", closeMenu: "Zamknij nawigację" },
  common: { loading: "Ładowanie", loadingDetail: "Pobieramy najnowsze informacje. Niczego nie zmieniamy.", retry: "Spróbuj ponownie", back: "Wróć", open: "Otwórz", status: "Stan", updated: "Zaktualizowano", due: "Termin", unknown: "Brak danych", blockedTitle: "To konto nie ma dostępu do tych informacji", blockedBody: "Dostęp mógł wygasnąć albo wymagać aktualnego zaproszenia. Żadne dane nie zostały zmienione.", conflictTitle: "Dostępna jest nowsza wersja", conflictBody: "Zmiana nie została zapisana. Pobierz najnowszą wersję i sprawdź ją przed ponowną próbą.", errorTitle: "Nie udało się wczytać tej sekcji", errorBody: "Twoje dane są bezpieczne. Sprawdź połączenie i spróbuj ponownie.", requestReference: "Numer dla pomocy", reloadLatest: "Wczytaj najnowszą wersję", itemsCount: "Elementy", noTitle: "Element bez nazwy" },
  actions: { addDocuments: "Dodaj dokumenty", invite: "Zaproś zaufaną osobę", createExport: "Utwórz eksport", completeTask: "Oznacz zadanie jako wykonane", markRead: "Oznacz jako przeczytane", revokeAccess: "Cofnij dostęp", saveOrder: "Zapisz kolejność stron", rotate: "Obróć stronę", remove: "Usuń", chooseFiles: "Wybierz zdjęcia lub pliki PDF", uploadFiles: "Prześlij wybrane pliki", uploadPreparing: "Przygotowywanie bezpiecznego przesyłania", uploadActive: "Przesyłanie", uploadComplete: "Przesłano", uploadFailed: "Przesyłanie nie powiodło się", uploadUnsupported: "Ten typ pliku nie jest obsługiwany. Użyj JPEG, PNG, HEIC, WebP lub PDF.", createDocument: "Utwórz dokument z tych stron", downloadDocument: "Pobierz dokument PDF", moveEarlier: "Przenieś stronę wcześniej", moveLater: "Przenieś stronę później" },
  nav: { today: "Dzisiaj", situation: "Moja sytuacja", documents: "Dokumenty", facts: "Fakty i sprzeczności", timeline: "Chronologia", deadlines: "Terminy", tasks: "Zadania", drafts: "Pisma i eksporty", collaboration: "Osoby z dostępem", notifications: "Powiadomienia", settings: "Ustawienia i prywatność", assignments: "Przydziały", professionalCases: "Praca nad sprawą" },
  applicantTitles: { today: "Co wymaga Twojej uwagi", situation: "Moja sytuacja", proceeding: "Szczegóły postępowania", facts: "Fakty i obserwacje", fact: "Szczegóły faktu", conflicts: "Sprzeczne informacje", conflict: "Porównanie sprzecznych danych", timeline: "Chronologia", documents: "Dokumenty", document: "Podgląd dokumentu", upload: "Dodaj zdjęcia i pliki PDF", studio: "Ułóż i potwierdź strony", deadlines: "Terminy", deadline: "Szczegóły terminu", tasks: "Zadania i prośby", task: "Szczegóły zadania", drafts: "Pisma robocze", draft: "Praca nad pismem", exports: "Eksporty", export: "Stan eksportu", collaboration: "Osoby z dostępem", invite: "Zaproś zaufaną osobę", grant: "Zakres dostępu", notifications: "Powiadomienia", activity: "Historia aktywności", settings: "Ustawienia", privacy: "Kontrola prywatności" },
  professionalTitles: { workspace: "Przydzielona praca", assignments: "Przydziały", assignment: "Szczegóły przydziału", dossier: "Przegląd sprawy", documents: "Dokumenty sprawy", document: "Profesjonalny podgląd dokumentu", facts: "Fakty i sprzeczności", fact: "Ocena obserwacji", proceedings: "Postępowania", proceeding: "Ocena postępowania", deadlines: "Terminy sprawy", tasks: "Zadania i prośby", drafts: "Ocena pism" },
  applicantLead: "Sprawdź sekcję „{section}” i potwierdzaj dane tylko wtedy, gdy są prawidłowe. AzylGo niczego nie wysyła automatycznie.",
  applicantEmptyTitle: "Brak danych: {section}",
  applicantEmptyBody: "Informacje pojawią się tutaj, gdy będą istnieć i Twoje konto będzie miało do nich dostęp.",
  professionalLead: "Pracuj w sekcji „{section}” wyłącznie w granicach aktualnego przydziału lub upoważnienia i zapisuj źródła ważnych wniosków.",
  professionalEmptyTitle: "Brak danych w przydziale: {section}",
  professionalEmptyBody: "W tym przydziale nie ma obecnie informacji dostępnych do oceny.",
});

const ru = locale({
  shell: { applicantWorkspace: "Ваше дело в AzylGo", professionalWorkspace: "Кабинет специалиста", navigation: "Навигация кабинета", account: "Аккаунт и язык", openMenu: "Открыть навигацию", closeMenu: "Закрыть навигацию" },
  common: { loading: "Загрузка", loadingDetail: "Получаем актуальные данные. Ничего не изменяется.", retry: "Повторить", back: "Назад", open: "Открыть", status: "Состояние", updated: "Обновлено", due: "Срок", unknown: "Нет данных", blockedTitle: "У этого аккаунта нет доступа", blockedBody: "Доступ мог истечь или требовать действующего приглашения. Данные не изменены.", conflictTitle: "Есть более новая версия", conflictBody: "Изменение не применено. Загрузите новую версию и проверьте её перед повтором.", errorTitle: "Не удалось загрузить раздел", errorBody: "Ваши данные в безопасности. Проверьте соединение и повторите.", requestReference: "Номер для поддержки", reloadLatest: "Загрузить новую версию", itemsCount: "Элементы", noTitle: "Без названия" },
  actions: { addDocuments: "Добавить документы", invite: "Пригласить доверенного человека", createExport: "Создать экспорт", completeTask: "Отметить выполненным", markRead: "Отметить прочитанным", revokeAccess: "Отозвать доступ", saveOrder: "Сохранить порядок страниц", rotate: "Повернуть страницу", remove: "Удалить", chooseFiles: "Выбрать фотографии или PDF", uploadFiles: "Загрузить выбранные файлы", uploadPreparing: "Подготовка защищённой загрузки", uploadActive: "Загрузка файлов", uploadComplete: "Файлы загружены", uploadFailed: "Ошибка загрузки", uploadUnsupported: "Этот тип файла не поддерживается. Используйте JPEG, PNG, HEIC, WebP или PDF.", createDocument: "Создать документ из этих страниц", downloadDocument: "Скачать документ PDF", moveEarlier: "Переместить страницу раньше", moveLater: "Переместить страницу позже" },
  nav: { today: "Сегодня", situation: "Моя ситуация", documents: "Документы", facts: "Факты и противоречия", timeline: "Хронология", deadlines: "Сроки", tasks: "Задачи", drafts: "Черновики и экспорт", collaboration: "Доступ к делу", notifications: "Уведомления", settings: "Настройки и приватность", assignments: "Назначения", professionalCases: "Работа с делом" },
  applicantTitles: { today: "Что требует вашего внимания", situation: "Моя ситуация", proceeding: "Сведения о процедуре", facts: "Факты и наблюдения", fact: "Сведения о факте", conflicts: "Противоречивые сведения", conflict: "Сравнение расхождений", timeline: "Хронология", documents: "Документы", document: "Просмотр документа", upload: "Добавление фотографий и PDF", studio: "Порядок и подтверждение страниц", deadlines: "Сроки", deadline: "Сведения о сроке", tasks: "Задачи и запросы", task: "Сведения о задаче", drafts: "Черновики", draft: "Работа над черновиком", exports: "Экспортированные копии", export: "Состояние экспорта", collaboration: "Люди с доступом", invite: "Приглашение доверенного человека", grant: "Разрешение на доступ", notifications: "Уведомления", activity: "История действий", settings: "Настройки", privacy: "Управление приватностью" },
  professionalTitles: { workspace: "Назначенная работа", assignments: "Назначения", assignment: "Сведения о назначении", dossier: "Обзор дела", documents: "Документы дела", document: "Просмотр документа специалистом", facts: "Факты и противоречия", fact: "Проверка наблюдения", proceedings: "Процедуры", proceeding: "Проверка процедуры", deadlines: "Сроки дела", tasks: "Задачи и запросы", drafts: "Проверка черновиков" },
  applicantLead: "Проверьте раздел «{section}» и подтверждайте данные только после проверки. AzylGo ничего не отправляет автоматически.",
  applicantEmptyTitle: "Нет данных: {section}",
  applicantEmptyBody: "Информация появится здесь, когда она возникнет и у вашего аккаунта будет право её видеть.",
  professionalLead: "Работайте в разделе «{section}» только в пределах действующего назначения или разрешения и указывайте источники важных выводов.",
  professionalEmptyTitle: "В назначении нет данных: {section}",
  professionalEmptyBody: "В рамках этого назначения сейчас нет сведений для проверки.",
});

const uk = locale({
  shell: { applicantWorkspace: "Ваша справа в AzylGo", professionalWorkspace: "Кабінет фахівця", navigation: "Навігація кабінету", account: "Обліковий запис і мова", openMenu: "Відкрити навігацію", closeMenu: "Закрити навігацію" },
  common: { loading: "Завантаження", loadingDetail: "Отримуємо найновіші відомості. Нічого не змінюємо.", retry: "Спробувати знову", back: "Назад", open: "Відкрити", status: "Стан", updated: "Оновлено", due: "Строк", unknown: "Немає даних", blockedTitle: "Цей обліковий запис не має доступу", blockedBody: "Доступ міг завершитися або потребувати чинного запрошення. Дані не змінено.", conflictTitle: "Доступна новіша версія", conflictBody: "Зміну не застосовано. Завантажте нову версію та перевірте її перед повторною спробою.", errorTitle: "Не вдалося завантажити розділ", errorBody: "Ваші дані в безпеці. Перевірте з’єднання та повторіть.", requestReference: "Номер для підтримки", reloadLatest: "Завантажити нову версію", itemsCount: "Елементи", noTitle: "Без назви" },
  actions: { addDocuments: "Додати документи", invite: "Запросити довірену особу", createExport: "Створити експорт", completeTask: "Позначити виконаним", markRead: "Позначити прочитаним", revokeAccess: "Відкликати доступ", saveOrder: "Зберегти порядок сторінок", rotate: "Повернути сторінку", remove: "Вилучити", chooseFiles: "Вибрати фотографії або PDF", uploadFiles: "Завантажити вибрані файли", uploadPreparing: "Підготовка захищеного завантаження", uploadActive: "Файли завантажуються", uploadComplete: "Файли завантажено", uploadFailed: "Помилка завантаження", uploadUnsupported: "Цей тип файлу не підтримується. Використайте JPEG, PNG, HEIC, WebP або PDF.", createDocument: "Створити документ із цих сторінок", downloadDocument: "Завантажити документ PDF", moveEarlier: "Перемістити сторінку раніше", moveLater: "Перемістити сторінку пізніше" },
  nav: { today: "Сьогодні", situation: "Моя ситуація", documents: "Документи", facts: "Факти й суперечності", timeline: "Хронологія", deadlines: "Строки", tasks: "Завдання", drafts: "Чернетки й експорт", collaboration: "Доступ до справи", notifications: "Сповіщення", settings: "Налаштування й приватність", assignments: "Доручення", professionalCases: "Робота зі справою" },
  applicantTitles: { today: "Що потребує вашої уваги", situation: "Моя ситуація", proceeding: "Відомості про процедуру", facts: "Факти й спостереження", fact: "Відомості про факт", conflicts: "Суперечливі відомості", conflict: "Порівняння розбіжностей", timeline: "Хронологія", documents: "Документи", document: "Перегляд документа", upload: "Додавання фотографій і PDF", studio: "Порядок і підтвердження сторінок", deadlines: "Строки", deadline: "Відомості про строк", tasks: "Завдання й запити", task: "Відомості про завдання", drafts: "Чернетки", draft: "Робота над чернеткою", exports: "Експортовані копії", export: "Стан експорту", collaboration: "Люди з доступом", invite: "Запрошення довіреної особи", grant: "Дозвіл на доступ", notifications: "Сповіщення", activity: "Історія дій", settings: "Налаштування", privacy: "Керування приватністю" },
  professionalTitles: { workspace: "Доручена робота", assignments: "Доручення", assignment: "Відомості про доручення", dossier: "Огляд справи", documents: "Документи справи", document: "Перегляд документа фахівцем", facts: "Факти й суперечності", fact: "Перевірка спостереження", proceedings: "Процедури", proceeding: "Перевірка процедури", deadlines: "Строки справи", tasks: "Завдання й запити", drafts: "Перевірка чернеток" },
  applicantLead: "Перевірте розділ «{section}» і підтверджуйте дані лише після перевірки. AzylGo нічого не надсилає автоматично.",
  applicantEmptyTitle: "Немає даних: {section}",
  applicantEmptyBody: "Інформація з’явиться тут, коли вона виникне й ваш обліковий запис матиме право її бачити.",
  professionalLead: "Працюйте в розділі «{section}» лише в межах чинного доручення або дозволу та зазначайте джерела важливих висновків.",
  professionalEmptyTitle: "У дорученні немає даних: {section}",
  professionalEmptyBody: "У межах цього доручення зараз немає відомостей для перевірки.",
});

const be = locale({
  shell: { applicantWorkspace: "Ваша справа ў AzylGo", professionalWorkspace: "Кабінет спецыяліста", navigation: "Навігацыя кабінета", account: "Уліковы запіс і мова", openMenu: "Адкрыць навігацыю", closeMenu: "Закрыць навігацыю" },
  common: { loading: "Загрузка", loadingDetail: "Атрымліваем найноўшыя звесткі. Нічога не змяняем.", retry: "Паўтарыць", back: "Назад", open: "Адкрыць", status: "Стан", updated: "Абноўлена", due: "Тэрмін", unknown: "Няма даных", blockedTitle: "Гэты ўліковы запіс не мае доступу", blockedBody: "Доступ мог скончыцца або патрабаваць дзейнага запрашэння. Даныя не зменены.", conflictTitle: "Даступная навейшая версія", conflictBody: "Змена не прыменена. Загрузіце новую версію і праверце яе перад паўторнай спробай.", errorTitle: "Не ўдалося загрузіць раздзел", errorBody: "Вашы даныя ў бяспецы. Праверце злучэнне і паўтарыце.", requestReference: "Нумар для падтрымкі", reloadLatest: "Загрузіць новую версію", itemsCount: "Элементы", noTitle: "Без назвы" },
  actions: { addDocuments: "Дадаць дакументы", invite: "Запрасіць давераную асобу", createExport: "Стварыць экспарт", completeTask: "Пазначыць выкананым", markRead: "Пазначыць прачытаным", revokeAccess: "Адклікаць доступ", saveOrder: "Захаваць парадак старонак", rotate: "Павярнуць старонку", remove: "Выдаліць", chooseFiles: "Выбраць фотаздымкі або PDF", uploadFiles: "Загрузіць выбраныя файлы", uploadPreparing: "Падрыхтоўка абароненай загрузкі", uploadActive: "Файлы загружаюцца", uploadComplete: "Файлы загружаны", uploadFailed: "Памылка загрузкі", uploadUnsupported: "Гэты тып файла не падтрымліваецца. Выкарыстайце JPEG, PNG, HEIC, WebP або PDF.", createDocument: "Стварыць дакумент з гэтых старонак", downloadDocument: "Спампаваць дакумент PDF", moveEarlier: "Перамясціць старонку раней", moveLater: "Перамясціць старонку пазней" },
  nav: { today: "Сёння", situation: "Мая сітуацыя", documents: "Дакументы", facts: "Факты і супярэчнасці", timeline: "Храналогія", deadlines: "Тэрміны", tasks: "Задачы", drafts: "Чарнавікі і экспарт", collaboration: "Доступ да справы", notifications: "Апавяшчэнні", settings: "Налады і прыватнасць", assignments: "Даручэнні", professionalCases: "Праца са справай" },
  applicantTitles: { today: "Што патрабуе вашай увагі", situation: "Мая сітуацыя", proceeding: "Звесткі пра працэдуру", facts: "Факты і назіранні", fact: "Звесткі пра факт", conflicts: "Супярэчлівыя звесткі", conflict: "Параўнанне разыходжанняў", timeline: "Храналогія", documents: "Дакументы", document: "Прагляд дакумента", upload: "Дадаванне фотаздымкаў і PDF", studio: "Парадак і пацвярджэнне старонак", deadlines: "Тэрміны", deadline: "Звесткі пра тэрмін", tasks: "Задачы і запыты", task: "Звесткі пра задачу", drafts: "Чарнавікі", draft: "Праца над чарнавіком", exports: "Экспартаваныя копіі", export: "Стан экспарту", collaboration: "Людзі з доступам", invite: "Запрашэнне даверанай асобы", grant: "Дазвол на доступ", notifications: "Апавяшчэнні", activity: "Гісторыя дзеянняў", settings: "Налады", privacy: "Кіраванне прыватнасцю" },
  professionalTitles: { workspace: "Даручаная праца", assignments: "Даручэнні", assignment: "Звесткі пра даручэнне", dossier: "Агляд справы", documents: "Дакументы справы", document: "Прагляд дакумента спецыялістам", facts: "Факты і супярэчнасці", fact: "Праверка назірання", proceedings: "Працэдуры", proceeding: "Праверка працэдуры", deadlines: "Тэрміны справы", tasks: "Задачы і запыты", drafts: "Праверка чарнавікоў" },
  applicantLead: "Праверце раздзел «{section}» і пацвярджайце даныя толькі пасля праверкі. AzylGo нічога не адпраўляе аўтаматычна.",
  applicantEmptyTitle: "Няма даных: {section}",
  applicantEmptyBody: "Інфармацыя з’явіцца тут, калі яна ўзнікне і ваш уліковы запіс будзе мець права яе бачыць.",
  professionalLead: "Працуйце ў раздзеле «{section}» толькі ў межах дзейнага даручэння або дазволу і пазначайце крыніцы важных высноў.",
  professionalEmptyTitle: "У даручэнні няма даных: {section}",
  professionalEmptyBody: "У межах гэтага даручэння цяпер няма звестак для праверкі.",
});

const fr = locale({
  shell: { applicantWorkspace: "Votre dossier dans AzylGo", professionalWorkspace: "Espace des professionnels", navigation: "Navigation de l’espace", account: "Compte et langue", openMenu: "Ouvrir la navigation", closeMenu: "Fermer la navigation" },
  common: { loading: "Chargement", loadingDetail: "Nous récupérons les informations les plus récentes. Rien n’est modifié.", retry: "Réessayer", back: "Retour", open: "Ouvrir", status: "État", updated: "Mis à jour", due: "Échéance", unknown: "Donnée indisponible", blockedTitle: "Ce compte n’a pas accès à ces informations", blockedBody: "L’accès a peut-être expiré ou nécessite une invitation valide. Aucune donnée n’a été modifiée.", conflictTitle: "Une version plus récente est disponible", conflictBody: "Votre modification n’a pas été appliquée. Chargez la dernière version et vérifiez-la avant de recommencer.", errorTitle: "Cette rubrique n’a pas pu être chargée", errorBody: "Vos données restent en sécurité. Vérifiez la connexion et réessayez.", requestReference: "Référence pour l’assistance", reloadLatest: "Charger la dernière version", itemsCount: "Éléments", noTitle: "Élément sans titre" },
  actions: { addDocuments: "Ajouter des pièces", invite: "Inviter une personne de confiance", createExport: "Créer une copie exportée", completeTask: "Marquer la tâche comme terminée", markRead: "Marquer comme lu", revokeAccess: "Révoquer l’accès", saveOrder: "Enregistrer l’ordre des pages", rotate: "Faire pivoter la page", remove: "Retirer", chooseFiles: "Choisir des photos ou des fichiers PDF", uploadFiles: "Téléverser les fichiers choisis", uploadPreparing: "Préparation du transfert protégé", uploadActive: "Transfert en cours", uploadComplete: "Transfert terminé", uploadFailed: "Échec du transfert", uploadUnsupported: "Ce type de fichier n’est pas accepté. Utilisez JPEG, PNG, HEIC, WebP ou PDF.", createDocument: "Créer un document avec ces pages", downloadDocument: "Télécharger le document PDF", moveEarlier: "Déplacer la page vers le début", moveLater: "Déplacer la page vers la fin" },
  nav: { today: "Aujourd’hui", situation: "Ma situation", documents: "Pièces du dossier", facts: "Faits et divergences", timeline: "Chronologie", deadlines: "Échéances", tasks: "Tâches", drafts: "Brouillons et copies", collaboration: "Personnes autorisées", notifications: "Avis", settings: "Réglages et confidentialité", assignments: "Missions", professionalCases: "Travail sur le dossier" },
  applicantTitles: { today: "Ce qui demande votre attention", situation: "Ma situation", proceeding: "Détails de la procédure", facts: "Faits et observations", fact: "Détails du fait", conflicts: "Informations divergentes", conflict: "Comparaison des divergences", timeline: "Chronologie", documents: "Pièces du dossier", document: "Visionneuse de la pièce", upload: "Ajout de photos et de PDF", studio: "Ordre et validation des pages", deadlines: "Échéances", deadline: "Détails de l’échéance", tasks: "Tâches et demandes", task: "Détails de la tâche", drafts: "Brouillons", draft: "Atelier du brouillon", exports: "Copies exportées", export: "État de la copie", collaboration: "Personnes autorisées", invite: "Invitation d’une personne de confiance", grant: "Autorisation d’accès", notifications: "Avis du dossier", activity: "Historique des activités", settings: "Réglages", privacy: "Contrôles de confidentialité" },
  professionalTitles: { workspace: "Travail attribué", assignments: "Missions", assignment: "Détails de la mission", dossier: "Vue d’ensemble du dossier", documents: "Pièces attribuées", document: "Visionneuse professionnelle", facts: "Faits et divergences", fact: "Examen de l’observation", proceedings: "Procédures", proceeding: "Examen de la procédure", deadlines: "Échéances du dossier", tasks: "Tâches et demandes", drafts: "Examen des brouillons" },
  applicantLead: "Vérifiez la rubrique « {section} » et ne confirmez une donnée qu’après contrôle. AzylGo n’envoie rien automatiquement.",
  applicantEmptyTitle: "Aucune donnée : {section}",
  applicantEmptyBody: "Les informations apparaîtront ici lorsqu’elles existeront et que votre compte sera autorisé à les consulter.",
  professionalLead: "Travaillez dans « {section} » uniquement dans les limites d’une mission ou autorisation valide et consignez les sources des conclusions importantes.",
  professionalEmptyTitle: "Aucune donnée dans la mission : {section}",
  professionalEmptyBody: "Aucune information n’est actuellement disponible pour examen dans cette mission.",
});

const ar = locale({
  shell: { applicantWorkspace: "ملفك في AzylGo", professionalWorkspace: "مساحة عمل المختص", navigation: "التنقل في مساحة العمل", account: "الحساب واللغة", openMenu: "فتح قائمة التنقل", closeMenu: "إغلاق قائمة التنقل" },
  common: { loading: "جارٍ التحميل", loadingDetail: "نجلب أحدث المعلومات ولا نغيّر أي شيء.", retry: "حاول مرة أخرى", back: "رجوع", open: "فتح", status: "الحالة", updated: "تم التحديث", due: "الموعد", unknown: "غير متاح", blockedTitle: "لا يملك هذا الحساب حق الوصول", blockedBody: "قد تكون صلاحية الوصول انتهت أو تحتاج إلى دعوة سارية. لم تتغير أي بيانات.", conflictTitle: "توجد نسخة أحدث", conflictBody: "لم يُطبَّق التغيير. حمّل النسخة الأحدث وراجعها قبل المحاولة مجددًا.", errorTitle: "تعذّر تحميل هذا القسم", errorBody: "بياناتك ما زالت آمنة. تحقق من الاتصال وحاول مرة أخرى.", requestReference: "مرجع الدعم", reloadLatest: "تحميل النسخة الأحدث", itemsCount: "العناصر", noTitle: "عنصر بلا عنوان" },
  actions: { addDocuments: "إضافة مستندات", invite: "دعوة شخص موثوق", createExport: "إنشاء نسخة للتنزيل", completeTask: "تحديد المهمة كمكتملة", markRead: "تحديد كمقروء", revokeAccess: "إلغاء الوصول", saveOrder: "حفظ ترتيب الصفحات", rotate: "تدوير الصفحة", remove: "إزالة", chooseFiles: "اختيار صور أو ملفات PDF", uploadFiles: "رفع الملفات المختارة", uploadPreparing: "تجهيز رفع محمي", uploadActive: "جارٍ رفع الملفات", uploadComplete: "اكتمل الرفع", uploadFailed: "فشل الرفع", uploadUnsupported: "نوع الملف غير مدعوم. استخدم JPEG أو PNG أو HEIC أو WebP أو PDF.", createDocument: "إنشاء مستند من هذه الصفحات", downloadDocument: "تنزيل المستند بصيغة PDF", moveEarlier: "نقل الصفحة إلى موضع سابق", moveLater: "نقل الصفحة إلى موضع لاحق" },
  nav: { today: "اليوم", situation: "وضعي", documents: "المستندات", facts: "الوقائع والتعارضات", timeline: "الخط الزمني", deadlines: "المواعيد", tasks: "المهام", drafts: "المسودات والنسخ", collaboration: "الأشخاص ذوو الوصول", notifications: "الإشعارات", settings: "الإعدادات والخصوصية", assignments: "التكليفات", professionalCases: "العمل على الملف" },
  applicantTitles: { today: "ما يحتاج إلى انتباهك", situation: "وضعي", proceeding: "تفاصيل الإجراء", facts: "الوقائع والملاحظات", fact: "تفاصيل الواقعة", conflicts: "المعلومات المتعارضة", conflict: "مقارنة الاختلافات", timeline: "الخط الزمني", documents: "المستندات", document: "عارض المستند", upload: "إضافة الصور وملفات PDF", studio: "ترتيب الصفحات وتأكيدها", deadlines: "المواعيد", deadline: "تفاصيل الموعد", tasks: "المهام والطلبات", task: "تفاصيل المهمة", drafts: "المسودات", draft: "مساحة تحرير المسودة", exports: "النسخ القابلة للتنزيل", export: "حالة النسخة", collaboration: "الأشخاص ذوو الوصول", invite: "دعوة شخص موثوق", grant: "إذن الوصول", notifications: "إشعارات الملف", activity: "سجل النشاط", settings: "الإعدادات", privacy: "ضوابط الخصوصية" },
  professionalTitles: { workspace: "العمل المكلّف", assignments: "التكليفات", assignment: "تفاصيل التكليف", dossier: "نظرة عامة على الملف", documents: "مستندات الملف", document: "عارض المستند للمختص", facts: "الوقائع والتعارضات", fact: "مراجعة الملاحظة", proceedings: "الإجراءات", proceeding: "مراجعة الإجراء", deadlines: "مواعيد الملف", tasks: "المهام والطلبات", drafts: "مراجعة المسودات" },
  applicantLead: "راجع قسم «{section}» ولا تؤكد البيانات إلا بعد التحقق منها. لا يرسل AzylGo أي شيء تلقائيًا.",
  applicantEmptyTitle: "لا توجد بيانات: {section}",
  applicantEmptyBody: "ستظهر المعلومات هنا عندما تتوفر ويكون حسابك مخولًا لعرضها.",
  professionalLead: "اعمل في قسم «{section}» فقط ضمن تكليف أو إذن ساري، وسجّل مصادر الاستنتاجات المهمة.",
  professionalEmptyTitle: "لا توجد بيانات في التكليف: {section}",
  professionalEmptyBody: "لا تتوفر حاليًا معلومات للمراجعة ضمن هذا التكليف.",
});

const faAf = locale({
  shell: { applicantWorkspace: "پروندهٔ شما در AzylGo", professionalWorkspace: "محیط کاری متخصص", navigation: "راهنمای محیط کاری", account: "حساب و زبان", openMenu: "باز کردن راهنما", closeMenu: "بستن راهنما" },
  common: { loading: "در حال بارگذاری", loadingDetail: "تازه‌ترین معلومات را می‌گیریم و چیزی را تغییر نمی‌دهیم.", retry: "دوباره کوشش کنید", back: "بازگشت", open: "باز کردن", status: "وضعیت", updated: "به‌روز شد", due: "مهلت", unknown: "معلومات موجود نیست", blockedTitle: "این حساب اجازهٔ دسترسی ندارد", blockedBody: "ممکن است دسترسی پایان یافته یا به دعوت معتبر نیاز داشته باشد. هیچ داده‌ای تغییر نکرد.", conflictTitle: "نسخهٔ تازه‌تری موجود است", conflictBody: "تغییر شما اعمال نشد. نسخهٔ تازه را بگیرید و پیش از کوشش دوباره بررسی کنید.", errorTitle: "این بخش بارگذاری نشد", errorBody: "داده‌های شما محفوظ است. اتصال را بررسی کرده و دوباره کوشش کنید.", requestReference: "شمارهٔ پشتیبانی", reloadLatest: "گرفتن نسخهٔ تازه", itemsCount: "موارد", noTitle: "مورد بدون عنوان" },
  actions: { addDocuments: "افزودن اسناد", invite: "دعوت شخص مورد اعتماد", createExport: "ساخت نسخهٔ دانلودی", completeTask: "نشانه‌گذاری وظیفه به‌عنوان انجام‌شده", markRead: "نشانه‌گذاری به‌عنوان خوانده‌شده", revokeAccess: "لغو دسترسی", saveOrder: "ذخیرهٔ ترتیب صفحه‌ها", rotate: "چرخاندن صفحه", remove: "حذف", chooseFiles: "انتخاب عکس یا فایل PDF", uploadFiles: "بارگذاری فایل‌های انتخاب‌شده", uploadPreparing: "آماده‌سازی بارگذاری محافظت‌شده", uploadActive: "فایل‌ها بارگذاری می‌شود", uploadComplete: "بارگذاری انجام شد", uploadFailed: "بارگذاری ناکام شد", uploadUnsupported: "این نوع فایل پشتیبانی نمی‌شود. از JPEG، PNG، HEIC، WebP یا PDF استفاده کنید.", createDocument: "ساخت سند از این صفحه‌ها", downloadDocument: "دانلود سند PDF", moveEarlier: "بردن صفحه به جای پیشتر", moveLater: "بردن صفحه به جای بعدتر" },
  nav: { today: "امروز", situation: "وضعیت من", documents: "اسناد", facts: "واقعیت‌ها و ناسازگاری‌ها", timeline: "خط زمانی", deadlines: "مهلت‌ها", tasks: "وظایف", drafts: "پیش‌نویس‌ها و نسخه‌ها", collaboration: "افراد دارای دسترسی", notifications: "اطلاعیه‌ها", settings: "تنظیمات و حریم خصوصی", assignments: "وظایف سپرده‌شده", professionalCases: "کار روی پرونده" },
  applicantTitles: { today: "آنچه به توجه شما نیاز دارد", situation: "وضعیت من", proceeding: "جزئیات روند", facts: "واقعیت‌ها و مشاهده‌ها", fact: "جزئیات واقعیت", conflicts: "معلومات ناسازگار", conflict: "مقایسهٔ ناسازگاری‌ها", timeline: "خط زمانی", documents: "اسناد", document: "نمایش سند", upload: "افزودن عکس و فایل PDF", studio: "ترتیب و تأیید صفحه‌ها", deadlines: "مهلت‌ها", deadline: "جزئیات مهلت", tasks: "وظایف و درخواست‌ها", task: "جزئیات وظیفه", drafts: "پیش‌نویس‌ها", draft: "کار روی پیش‌نویس", exports: "نسخه‌های دانلودی", export: "وضعیت نسخه", collaboration: "افراد دارای دسترسی", invite: "دعوت شخص مورد اعتماد", grant: "اجازهٔ دسترسی", notifications: "اطلاعیه‌های پرونده", activity: "تاریخچهٔ فعالیت", settings: "تنظیمات", privacy: "کنترول حریم خصوصی" },
  professionalTitles: { workspace: "کار سپرده‌شده", assignments: "وظایف سپرده‌شده", assignment: "جزئیات وظیفهٔ سپرده‌شده", dossier: "نمای کلی پرونده", documents: "اسناد پرونده", document: "نمایش حرفه‌ای سند", facts: "واقعیت‌ها و ناسازگاری‌ها", fact: "بررسی مشاهده", proceedings: "روندها", proceeding: "بررسی روند", deadlines: "مهلت‌های پرونده", tasks: "وظایف و درخواست‌ها", drafts: "بررسی پیش‌نویس‌ها" },
  applicantLead: "بخش «{section}» را بررسی کنید و داده‌ها را تنها پس از اطمینان تأیید کنید. AzylGo چیزی را خودکار نمی‌فرستد.",
  applicantEmptyTitle: "معلومات موجود نیست: {section}",
  applicantEmptyBody: "وقتی معلومات موجود و حساب شما مجاز باشد، در اینجا نشان داده می‌شود.",
  professionalLead: "در بخش «{section}» تنها در محدودهٔ وظیفه یا اجازهٔ معتبر کار کنید و منبع نتیجه‌های مهم را ثبت نمایید.",
  professionalEmptyTitle: "در وظیفه معلوماتی نیست: {section}",
  professionalEmptyBody: "فعلاً در این وظیفه معلوماتی برای بررسی موجود نیست.",
});

const faIr = locale({
  shell: { applicantWorkspace: "پروندهٔ شما در AzylGo", professionalWorkspace: "فضای کار متخصص", navigation: "پیمایش فضای کار", account: "حساب و زبان", openMenu: "باز کردن پیمایش", closeMenu: "بستن پیمایش" },
  common: { loading: "در حال بارگذاری", loadingDetail: "جدیدترین اطلاعات را دریافت می‌کنیم و چیزی را تغییر نمی‌دهیم.", retry: "دوباره تلاش کنید", back: "بازگشت", open: "باز کردن", status: "وضعیت", updated: "به‌روزرسانی شد", due: "مهلت", unknown: "اطلاعات موجود نیست", blockedTitle: "این حساب اجازهٔ دسترسی ندارد", blockedBody: "ممکن است دسترسی منقضی شده یا به دعوت معتبر نیاز داشته باشد. هیچ داده‌ای تغییر نکرد.", conflictTitle: "نسخهٔ جدیدتری موجود است", conflictBody: "تغییر شما اعمال نشد. نسخهٔ جدید را دریافت و پیش از تلاش دوباره بررسی کنید.", errorTitle: "این بخش بارگذاری نشد", errorBody: "داده‌های شما امن است. اتصال را بررسی و دوباره تلاش کنید.", requestReference: "شناسهٔ پشتیبانی", reloadLatest: "دریافت نسخهٔ جدید", itemsCount: "موارد", noTitle: "مورد بدون عنوان" },
  actions: { addDocuments: "افزودن مدارک", invite: "دعوت فرد مورد اعتماد", createExport: "ساخت نسخهٔ دریافتی", completeTask: "علامت‌گذاری کار به‌عنوان انجام‌شده", markRead: "علامت‌گذاری به‌عنوان خوانده‌شده", revokeAccess: "لغو دسترسی", saveOrder: "ذخیرهٔ ترتیب صفحه‌ها", rotate: "چرخاندن صفحه", remove: "حذف", chooseFiles: "انتخاب عکس یا فایل PDF", uploadFiles: "بارگذاری فایل‌های انتخاب‌شده", uploadPreparing: "آماده‌سازی بارگذاری حفاظت‌شده", uploadActive: "فایل‌ها در حال بارگذاری‌اند", uploadComplete: "بارگذاری کامل شد", uploadFailed: "بارگذاری ناموفق بود", uploadUnsupported: "این نوع فایل پشتیبانی نمی‌شود. از JPEG، PNG، HEIC، WebP یا PDF استفاده کنید.", createDocument: "ساخت مدرک از این صفحه‌ها", downloadDocument: "دریافت مدرک PDF", moveEarlier: "انتقال صفحه به جای پیشین", moveLater: "انتقال صفحه به جای بعدی" },
  nav: { today: "امروز", situation: "وضعیت من", documents: "مدارک", facts: "واقعیت‌ها و تعارض‌ها", timeline: "خط زمانی", deadlines: "مهلت‌ها", tasks: "کارها", drafts: "پیش‌نویس‌ها و نسخه‌ها", collaboration: "افراد دارای دسترسی", notifications: "اعلان‌ها", settings: "تنظیمات و حریم خصوصی", assignments: "ماموریت‌ها", professionalCases: "کار روی پرونده" },
  applicantTitles: { today: "آنچه به توجه شما نیاز دارد", situation: "وضعیت من", proceeding: "جزئیات روند", facts: "واقعیت‌ها و مشاهده‌ها", fact: "جزئیات واقعیت", conflicts: "اطلاعات متعارض", conflict: "مقایسهٔ تعارض‌ها", timeline: "خط زمانی", documents: "مدارک", document: "نمایش مدرک", upload: "افزودن عکس و فایل PDF", studio: "ترتیب و تأیید صفحه‌ها", deadlines: "مهلت‌ها", deadline: "جزئیات مهلت", tasks: "کارها و درخواست‌ها", task: "جزئیات کار", drafts: "پیش‌نویس‌ها", draft: "کار روی پیش‌نویس", exports: "نسخه‌های دریافتی", export: "وضعیت نسخه", collaboration: "افراد دارای دسترسی", invite: "دعوت فرد مورد اعتماد", grant: "مجوز دسترسی", notifications: "اعلان‌های پرونده", activity: "تاریخچهٔ فعالیت", settings: "تنظیمات", privacy: "کنترل‌های حریم خصوصی" },
  professionalTitles: { workspace: "کار محول‌شده", assignments: "ماموریت‌ها", assignment: "جزئیات ماموریت", dossier: "نمای کلی پرونده", documents: "مدارک پرونده", document: "نمایش تخصصی مدرک", facts: "واقعیت‌ها و تعارض‌ها", fact: "بررسی مشاهده", proceedings: "روندها", proceeding: "بررسی روند", deadlines: "مهلت‌های پرونده", tasks: "کارها و درخواست‌ها", drafts: "بررسی پیش‌نویس‌ها" },
  applicantLead: "بخش «{section}» را بررسی کنید و داده‌ها را فقط پس از اطمینان تأیید کنید. AzylGo چیزی را خودکار ارسال نمی‌کند.",
  applicantEmptyTitle: "اطلاعاتی موجود نیست: {section}",
  applicantEmptyBody: "وقتی اطلاعات موجود باشد و حساب شما مجاز باشد، در اینجا نمایش داده می‌شود.",
  professionalLead: "در بخش «{section}» فقط در محدودهٔ ماموریت یا مجوز معتبر کار کنید و منبع نتیجه‌های مهم را ثبت کنید.",
  professionalEmptyTitle: "در ماموریت داده‌ای نیست: {section}",
  professionalEmptyBody: "در حال حاضر در این ماموریت اطلاعاتی برای بررسی موجود نیست.",
});

const ps = locale({
  shell: { applicantWorkspace: "ستاسو قضیه په AzylGo کې", professionalWorkspace: "د مسلکي کار ساحه", navigation: "د کار ساحې لارښود", account: "حساب او ژبه", openMenu: "لارښود پرانیستل", closeMenu: "لارښود تړل" },
  common: { loading: "بارېږي", loadingDetail: "وروستي معلومات اخلو او هېڅ شی نه بدلوو.", retry: "بیا هڅه وکړئ", back: "شاته", open: "پرانیستل", status: "حالت", updated: "نوی شو", due: "مهلت", unknown: "معلومات نشته", blockedTitle: "دا حساب لاسرسی نه لري", blockedBody: "ښايي لاسرسی پای ته رسېدلی وي یا معتبرې بلنې ته اړتیا ولري. هېڅ معلومات نه دي بدل شوي.", conflictTitle: "نوې بڼه شته", conflictBody: "ستاسو بدلون پلي نه شو. نوې بڼه واخلئ او تر بیا هڅې مخکې یې وګورئ.", errorTitle: "دا برخه پورته نه شوه", errorBody: "ستاسو معلومات خوندي دي. اړیکه وګورئ او بیا هڅه وکړئ.", requestReference: "د ملاتړ شمېره", reloadLatest: "نوې بڼه پورته کول", itemsCount: "توکي", noTitle: "بې سرلیک توکی" },
  actions: { addDocuments: "سندونه زیاتول", invite: "باوري کس بلل", createExport: "د کښته کولو بڼه جوړول", completeTask: "دنده بشپړه نښه کول", markRead: "لوستل شوې نښه کول", revokeAccess: "لاسرسی لغوه کول", saveOrder: "د پاڼو ترتیب ساتل", rotate: "پاڼه څرخول", remove: "لرې کول", chooseFiles: "انځورونه یا PDF فایلونه ټاکل", uploadFiles: "ټاکل شوي فایلونه پورته کول", uploadPreparing: "خوندي پورته کول چمتو کېږي", uploadActive: "فایلونه پورته کېږي", uploadComplete: "پورته کول بشپړ شول", uploadFailed: "پورته کول ناکام شول", uploadUnsupported: "دا ډول فایل نه منل کېږي. JPEG، PNG، HEIC، WebP یا PDF وکاروئ.", createDocument: "له دې پاڼو سند جوړول", downloadDocument: "د PDF سند کښته کول", moveEarlier: "پاڼه مخکې وړل", moveLater: "پاڼه وروسته وړل" },
  nav: { today: "نن", situation: "زما وضعیت", documents: "سندونه", facts: "حقایق او ټکرونه", timeline: "مهالویش", deadlines: "مهلتونه", tasks: "دندې", drafts: "مسودې او نسخې", collaboration: "لاسرسی لرونکي کسان", notifications: "خبرتیاوې", settings: "تنظیمات او محرمیت", assignments: "سپارل شوي کارونه", professionalCases: "پر قضیه کار" },
  applicantTitles: { today: "څه شی ستاسو پام غواړي", situation: "زما وضعیت", proceeding: "د بهیر جزییات", facts: "حقایق او کتنې", fact: "د حقیقت جزییات", conflicts: "متضاد معلومات", conflict: "د توپیرونو پرتله", timeline: "مهالویش", documents: "سندونه", document: "د سند کتل", upload: "د انځورونو او PDF زیاتول", studio: "د پاڼو ترتیب او تایید", deadlines: "مهلتونه", deadline: "د مهلت جزییات", tasks: "دندې او غوښتنې", task: "د دندې جزییات", drafts: "مسودې", draft: "پر مسوده کار", exports: "د کښته کولو نسخې", export: "د نسخې حالت", collaboration: "لاسرسی لرونکي کسان", invite: "د باوري کس بلنه", grant: "د لاسرسي اجازه", notifications: "د قضیې خبرتیاوې", activity: "د فعالیت مخینه", settings: "تنظیمات", privacy: "د محرمیت کنټرول" },
  professionalTitles: { workspace: "سپارل شوی کار", assignments: "سپارل شوي کارونه", assignment: "د سپارل شوي کار جزییات", dossier: "د قضیې عمومي کتنه", documents: "د قضیې سندونه", document: "مسلکي سند کتونکی", facts: "حقایق او ټکرونه", fact: "د کتنې ارزونه", proceedings: "بهیرونه", proceeding: "د بهیر ارزونه", deadlines: "د قضیې مهلتونه", tasks: "دندې او غوښتنې", drafts: "د مسودو ارزونه" },
  applicantLead: "د «{section}» برخه وګورئ او معلومات یوازې له ډاډ وروسته تایید کړئ. AzylGo هېڅ شی په خپله نه لېږي.",
  applicantEmptyTitle: "معلومات نشته: {section}",
  applicantEmptyBody: "کله چې معلومات موجود او ستاسو حساب مجاز وي، دلته به ښکاره شي.",
  professionalLead: "په «{section}» برخه کې یوازې د معتبر کار یا اجازې په حدودو کې کار وکړئ او د مهمو پایلو سرچینې ثبت کړئ.",
  professionalEmptyTitle: "په سپارل شوي کار کې معلومات نشته: {section}",
  professionalEmptyBody: "اوس په دې سپارل شوي کار کې د ارزونې لپاره معلومات نشته.",
});

const ur = locale({
  shell: { applicantWorkspace: "AzylGo میں آپ کا مقدمہ", professionalWorkspace: "ماہر کی کام گاہ", navigation: "کام گاہ کی رہنمائی", account: "اکاؤنٹ اور زبان", openMenu: "رہنمائی کھولیں", closeMenu: "رہنمائی بند کریں" },
  common: { loading: "لوڈ ہو رہا ہے", loadingDetail: "ہم تازہ ترین معلومات لا رہے ہیں اور کچھ تبدیل نہیں کر رہے۔", retry: "دوبارہ کوشش کریں", back: "واپس", open: "کھولیں", status: "حالت", updated: "تازہ کیا گیا", due: "آخری تاریخ", unknown: "معلومات دستیاب نہیں", blockedTitle: "اس اکاؤنٹ کو رسائی حاصل نہیں", blockedBody: "رسائی ختم ہو سکتی ہے یا مؤثر دعوت درکار ہو سکتی ہے۔ کوئی معلومات تبدیل نہیں ہوئی۔", conflictTitle: "زیادہ نئی نقل دستیاب ہے", conflictBody: "آپ کی تبدیلی لاگو نہیں ہوئی۔ نئی نقل لیں اور دوبارہ کوشش سے پہلے جانچیں۔", errorTitle: "یہ حصہ لوڈ نہیں ہو سکا", errorBody: "آپ کی معلومات محفوظ ہیں۔ رابطہ جانچیں اور دوبارہ کوشش کریں۔", requestReference: "مدد کا حوالہ", reloadLatest: "نئی نقل لوڈ کریں", itemsCount: "اندراجات", noTitle: "بلا عنوان اندراج" },
  actions: { addDocuments: "دستاویزات شامل کریں", invite: "قابل اعتماد شخص کو بلائیں", createExport: "ڈاؤن لوڈ نقل بنائیں", completeTask: "کام مکمل نشان لگائیں", markRead: "پڑھا ہوا نشان لگائیں", revokeAccess: "رسائی واپس لیں", saveOrder: "صفحات کی ترتیب محفوظ کریں", rotate: "صفحہ گھمائیں", remove: "ہٹائیں", chooseFiles: "تصاویر یا PDF فائلیں چنیں", uploadFiles: "منتخب فائلیں اپ لوڈ کریں", uploadPreparing: "محفوظ اپ لوڈ تیار ہو رہا ہے", uploadActive: "فائلیں اپ لوڈ ہو رہی ہیں", uploadComplete: "اپ لوڈ مکمل ہے", uploadFailed: "اپ لوڈ ناکام ہوا", uploadUnsupported: "یہ فائل قسم قابل قبول نہیں۔ JPEG، PNG، HEIC، WebP یا PDF استعمال کریں۔", createDocument: "ان صفحات سے دستاویز بنائیں", downloadDocument: "PDF دستاویز ڈاؤن لوڈ کریں", moveEarlier: "صفحہ پہلے لے جائیں", moveLater: "صفحہ بعد میں لے جائیں" },
  nav: { today: "آج", situation: "میری صورتحال", documents: "دستاویزات", facts: "حقائق اور تضادات", timeline: "وقتی ترتیب", deadlines: "آخری تاریخیں", tasks: "کام", drafts: "مسودے اور نقول", collaboration: "رسائی رکھنے والے افراد", notifications: "اطلاعات", settings: "ترتیبات اور رازداری", assignments: "تفویضات", professionalCases: "مقدمے پر کام" },
  applicantTitles: { today: "جس پر آپ کی توجہ درکار ہے", situation: "میری صورتحال", proceeding: "کارروائی کی تفصیل", facts: "حقائق اور مشاہدات", fact: "حقیقت کی تفصیل", conflicts: "متضاد معلومات", conflict: "اختلافات کا موازنہ", timeline: "وقتی ترتیب", documents: "دستاویزات", document: "دستاویز کا منظر", upload: "تصاویر اور PDF شامل کریں", studio: "صفحات کی ترتیب اور تصدیق", deadlines: "آخری تاریخیں", deadline: "آخری تاریخ کی تفصیل", tasks: "کام اور درخواستیں", task: "کام کی تفصیل", drafts: "مسودے", draft: "مسودے پر کام", exports: "ڈاؤن لوڈ نقول", export: "نقل کی حالت", collaboration: "رسائی رکھنے والے افراد", invite: "قابل اعتماد شخص کی دعوت", grant: "رسائی کی اجازت", notifications: "مقدمے کی اطلاعات", activity: "سرگرمی کی تاریخ", settings: "ترتیبات", privacy: "رازداری کے اختیار" },
  professionalTitles: { workspace: "تفویض کردہ کام", assignments: "تفویضات", assignment: "تفویض کی تفصیل", dossier: "مقدمے کا جائزہ", documents: "مقدمے کی دستاویزات", document: "ماہر کے لیے دستاویز کا منظر", facts: "حقائق اور تضادات", fact: "مشاہدے کا جائزہ", proceedings: "کارروائیاں", proceeding: "کارروائی کا جائزہ", deadlines: "مقدمے کی آخری تاریخیں", tasks: "کام اور درخواستیں", drafts: "مسودوں کا جائزہ" },
  applicantLead: "حصہ «{section}» جانچیں اور معلومات کی تصدیق صرف درست ہونے پر کریں۔ AzylGo کچھ خودکار طور پر نہیں بھیجتا۔",
  applicantEmptyTitle: "معلومات موجود نہیں: {section}",
  applicantEmptyBody: "معلومات دستیاب اور آپ کا اکاؤنٹ مجاز ہونے پر یہاں دکھائی جائیں گی۔",
  professionalLead: "حصہ «{section}» میں صرف مؤثر تفویض یا اجازت کی حدود میں کام کریں اور اہم نتائج کے ذرائع درج کریں۔",
  professionalEmptyTitle: "تفویض میں معلومات نہیں: {section}",
  professionalEmptyBody: "اس تفویض میں فی الحال جائزے کے لیے معلومات دستیاب نہیں۔",
});

const so = locale({
  shell: { applicantWorkspace: "Kiiskaaga AzylGo", professionalWorkspace: "Goobta shaqada xirfadlaha", navigation: "Hagidda goobta shaqada", account: "Akoonka iyo luqadda", openMenu: "Fur hagidda", closeMenu: "Xir hagidda" },
  common: { loading: "Waa la soo rarayaa", loadingDetail: "Waxaan keenaynaa xogtii ugu dambaysay, waxna ma beddelayno.", retry: "Mar kale isku day", back: "Dib u noqo", open: "Fur", status: "Xaalad", updated: "La cusboonaysiiyey", due: "Wakhtiga", unknown: "Xog lama hayo", blockedTitle: "Akoonkani xogtan ma geli karo", blockedBody: "Gelitaanku wuu dhici karay ama martiqaad shaqaynaya ayuu u baahan karaa. Wax xog ah lama beddelin.", conflictTitle: "Nooc ka cusub ayaa jira", conflictBody: "Isbeddelkaaga lama adeegsan. Soo rar nooca cusub oo hubi ka hor intaadan mar kale isku dayin.", errorTitle: "Qaybtan lama soo rari karin", errorBody: "Xogtaadu weli waa ammaan. Hubi xiriirka oo mar kale isku day.", requestReference: "Tixraaca taageerada", reloadLatest: "Soo rar nooca cusub", itemsCount: "Qodobbada", noTitle: "Qodob aan cinwaan lahayn" },
  actions: { addDocuments: "Ku dar dukumiintiyo", invite: "Martiqaad qof lagu kalsoon yahay", createExport: "Samee nuqul la soo dejisan karo", completeTask: "Hawsha u calaamadee inay dhammaatay", markRead: "U calaamadee in la akhriyey", revokeAccess: "Ka noqo gelitaanka", saveOrder: "Kaydi kala horreynta bogagga", rotate: "Wareeji bogga", remove: "Ka saar", chooseFiles: "Dooro sawirro ama faylal PDF", uploadFiles: "Soo geli faylasha la doortay", uploadPreparing: "Diyaarinta gelin la ilaaliyey", uploadActive: "Faylasha waa la gelinayaa", uploadComplete: "Gelintu way dhammaatay", uploadFailed: "Gelintu way fashilantay", uploadUnsupported: "Noocan faylka lama aqbalo. Adeegso JPEG, PNG, HEIC, WebP ama PDF.", createDocument: "Ka samee dukumiinti bogaggan", downloadDocument: "Soo dejiso dukumiintiga PDF", moveEarlier: "Bogga hore u dhaqaaji", moveLater: "Bogga gadaal u dhaqaaji" },
  nav: { today: "Maanta", situation: "Xaaladdayda", documents: "Dukumiintiyada", facts: "Xaqiiqooyin iyo is-khilaaf", timeline: "Jadwalka dhacdooyinka", deadlines: "Waqtiyada kama dambaysta", tasks: "Hawlaha", drafts: "Qoraallada iyo nuqullada", collaboration: "Dadka heli kara", notifications: "Ogeysiisyada", settings: "Dejinta iyo asturnaanta", assignments: "Shaqooyinka loo xilsaaray", professionalCases: "Ka shaqaynta kiiska" },
  applicantTitles: { today: "Waxa u baahan dareenkaaga", situation: "Xaaladdayda", proceeding: "Faahfaahinta habraaca", facts: "Xaqiiqooyinka iyo aragtiyaha", fact: "Faahfaahinta xaqiiqada", conflicts: "Xogta is-khilaafsan", conflict: "Isbarbardhigga kala duwanaanta", timeline: "Jadwalka dhacdooyinka", documents: "Dukumiintiyada", document: "Daawashada dukumiintiga", upload: "Ku dar sawirro iyo PDF", studio: "Kala horreynta iyo xaqiijinta bogagga", deadlines: "Waqtiyada kama dambaysta", deadline: "Faahfaahinta wakhtiga", tasks: "Hawlaha iyo codsiyada", task: "Faahfaahinta hawsha", drafts: "Qoraallada qabyo ah", draft: "Ka shaqaynta qoraalka", exports: "Nuqullada la soo dejisan karo", export: "Xaaladda nuqulka", collaboration: "Dadka heli kara", invite: "Martiqaadka qof lagu kalsoon yahay", grant: "Oggolaanshaha gelitaanka", notifications: "Ogeysiisyada kiiska", activity: "Taariikhda dhaqdhaqaaqa", settings: "Dejinta", privacy: "Xakamaynta asturnaanta" },
  professionalTitles: { workspace: "Shaqada loo xilsaaray", assignments: "Shaqooyinka loo xilsaaray", assignment: "Faahfaahinta shaqada", dossier: "Dulmarka kiiska", documents: "Dukumiintiyada kiiska", document: "Daawashada xirfadeed ee dukumiintiga", facts: "Xaqiiqooyin iyo is-khilaaf", fact: "Dib-u-eegista aragtida", proceedings: "Habraacyada", proceeding: "Dib-u-eegista habraaca", deadlines: "Waqtiyada kiiska", tasks: "Hawlaha iyo codsiyada", drafts: "Dib-u-eegista qoraallada" },
  applicantLead: "Hubi qaybta “{section}” oo xogta xaqiiji keliya marka ay sax tahay. AzylGo waxba si toos ah uma diro.",
  applicantEmptyTitle: "Xog lama hayo: {section}",
  applicantEmptyBody: "Xogtu halkan ayay ka muuqan doontaa marka ay jirto oo akoonkaaga loo oggolaado inuu arko.",
  professionalLead: "Qaybta “{section}” kaga shaqee oo keliya xadka shaqo ama oggolaansho jira, kuna qor ilaha gunaanadyada muhiimka ah.",
  professionalEmptyTitle: "Xog kuma jirto shaqada: {section}",
  professionalEmptyBody: "Shaqadan hadda kuma jiraan macluumaad dib loo eego.",
});

const am = locale({
  shell: { applicantWorkspace: "የእርስዎ የAzylGo ጉዳይ", professionalWorkspace: "የባለሙያ የሥራ ቦታ", navigation: "የሥራ ቦታ አሰሳ", account: "መለያ እና ቋንቋ", openMenu: "አሰሳን ክፈት", closeMenu: "አሰሳን ዝጋ" },
  common: { loading: "በመጫን ላይ", loadingDetail: "የቅርብ ጊዜ መረጃን እያመጣን ነው፤ ምንም አንለውጥም።", retry: "እንደገና ይሞክሩ", back: "ተመለስ", open: "ክፈት", status: "ሁኔታ", updated: "ታድሷል", due: "ቀነ ገደብ", unknown: "መረጃ የለም", blockedTitle: "ይህ መለያ መዳረሻ የለውም", blockedBody: "መዳረሻው አብቅቶ ወይም የሚሰራ ግብዣ ሊያስፈልገው ይችላል። ምንም ውሂብ አልተቀየረም።", conflictTitle: "አዲስ ስሪት አለ", conflictBody: "ለውጡ አልተተገበረም። አዲሱን ስሪት ጫንና እንደገና ከመሞከርህ በፊት አረጋግጥ።", errorTitle: "ይህን ክፍል መጫን አልተቻለም", errorBody: "ውሂብዎ ደህንነቱ የተጠበቀ ነው። ግንኙነቱን ያረጋግጡና ደግመው ይሞክሩ።", requestReference: "የድጋፍ ማጣቀሻ", reloadLatest: "አዲሱን ስሪት ጫን", itemsCount: "ንጥሎች", noTitle: "ርዕስ የሌለው ንጥል" },
  actions: { addDocuments: "ሰነዶችን ጨምር", invite: "የታመነ ሰው ጋብዝ", createExport: "የሚወርድ ቅጂ ፍጠር", completeTask: "ተግባሩን እንደተጠናቀቀ ምልክት አድርግ", markRead: "እንደተነበበ ምልክት አድርግ", revokeAccess: "መዳረሻን ሰርዝ", saveOrder: "የገጾችን ቅደም ተከተል አስቀምጥ", rotate: "ገጹን አዙር", remove: "አስወግድ", chooseFiles: "ፎቶዎችን ወይም PDF ፋይሎችን ምረጥ", uploadFiles: "የተመረጡ ፋይሎችን ጫን", uploadPreparing: "የተጠበቀ ጭነት በማዘጋጀት ላይ", uploadActive: "ፋይሎች በመጫን ላይ", uploadComplete: "ጭነቱ ተጠናቋል", uploadFailed: "ጭነቱ አልተሳካም", uploadUnsupported: "ይህ የፋይል ዓይነት አይደገፍም። JPEG፣ PNG፣ HEIC፣ WebP ወይም PDF ይጠቀሙ።", createDocument: "ከእነዚህ ገጾች ሰነድ ፍጠር", downloadDocument: "የPDF ሰነድ አውርድ", moveEarlier: "ገጹን ወደ ፊት አንቀሳቅስ", moveLater: "ገጹን ወደ ኋላ አንቀሳቅስ" },
  nav: { today: "ዛሬ", situation: "የእኔ ሁኔታ", documents: "ሰነዶች", facts: "እውነታዎችና ግጭቶች", timeline: "የጊዜ መስመር", deadlines: "ቀነ ገደቦች", tasks: "ተግባራት", drafts: "ረቂቆችና ቅጂዎች", collaboration: "መዳረሻ ያላቸው ሰዎች", notifications: "ማሳወቂያዎች", settings: "ቅንብሮችና ግላዊነት", assignments: "የተመደቡ ሥራዎች", professionalCases: "በጉዳዩ ላይ መሥራት" },
  applicantTitles: { today: "ትኩረትዎን የሚፈልገው", situation: "የእኔ ሁኔታ", proceeding: "የሂደት ዝርዝሮች", facts: "እውነታዎችና ምልከታዎች", fact: "የእውነታ ዝርዝሮች", conflicts: "የሚጋጩ መረጃዎች", conflict: "ልዩነቶችን ማወዳደር", timeline: "የጊዜ መስመር", documents: "ሰነዶች", document: "ሰነድ መመልከቻ", upload: "ፎቶዎችንና PDF መጨመር", studio: "ገጾችን ማደራጀትና ማረጋገጥ", deadlines: "ቀነ ገደቦች", deadline: "የቀነ ገደብ ዝርዝሮች", tasks: "ተግባራትና ጥያቄዎች", task: "የተግባር ዝርዝሮች", drafts: "ረቂቆች", draft: "በረቂቁ ላይ መሥራት", exports: "የሚወርዱ ቅጂዎች", export: "የቅጂው ሁኔታ", collaboration: "መዳረሻ ያላቸው ሰዎች", invite: "የታመነ ሰው ግብዣ", grant: "የመዳረሻ ፈቃድ", notifications: "የጉዳዩ ማሳወቂያዎች", activity: "የእንቅስቃሴ ታሪክ", settings: "ቅንብሮች", privacy: "የግላዊነት መቆጣጠሪያዎች" },
  professionalTitles: { workspace: "የተመደበ ሥራ", assignments: "የተመደቡ ሥራዎች", assignment: "የሥራው ዝርዝሮች", dossier: "የጉዳዩ አጠቃላይ እይታ", documents: "የጉዳዩ ሰነዶች", document: "የባለሙያ ሰነድ መመልከቻ", facts: "እውነታዎችና ግጭቶች", fact: "ምልከታን መገምገም", proceedings: "ሂደቶች", proceeding: "ሂደቱን መገምገም", deadlines: "የጉዳዩ ቀነ ገደቦች", tasks: "ተግባራትና ጥያቄዎች", drafts: "ረቂቆችን መገምገም" },
  applicantLead: "የ«{section}» ክፍልን ይፈትሹና መረጃውን ትክክል መሆኑን ካረጋገጡ ብቻ ያጽድቁ። AzylGo ምንም ነገር በራሱ አይልክም።",
  applicantEmptyTitle: "መረጃ የለም: {section}",
  applicantEmptyBody: "መረጃው ሲኖርና መለያዎ እንዲያየው ሲፈቀድ እዚህ ይታያል።",
  professionalLead: "በ«{section}» ክፍል ውስጥ በሚሰራ ምደባ ወይም ፈቃድ ወሰን ብቻ ይስሩ፣ የአስፈላጊ ውሳኔዎችንም ምንጮች ይመዝግቡ።",
  professionalEmptyTitle: "በተመደበው ሥራ መረጃ የለም: {section}",
  professionalEmptyBody: "በዚህ የተመደበ ሥራ ውስጥ አሁን ለግምገማ የሚቀርብ መረጃ የለም።",
});

const localizedCabinetBase = Object.freeze({
  pl,
  ru,
  uk,
  be,
  fr,
  ar,
  "fa-AF": faAf,
  "fa-IR": faIr,
  ps,
  ur,
  so,
  am,
}) satisfies Readonly<Record<NonEnglishLocale, LocalizedCabinetBase>>;

const localizedAssembly = Object.freeze({
  pl: {
    processing: "Prywatne podpowiedzi dotyczące dokumentów są jeszcze przygotowywane. Możesz już ułożyć strony ręcznie.",
    ready: "AzylGo zaproponowało grupy dokumentów i kolejność stron. Sprawdź każdą grupę przed potwierdzeniem.",
    partial: "Część podpowiedzi jest gotowa. Sprawdź każdą stronę; strony bez wiarygodnej podpowiedzi pozostają osobno.",
    manual: "Automatyczne grupowanie jest niedostępne. Twoje strony są bezpieczne i możesz pogrupować je ręcznie.",
    privacy: "Tylko ograniczony tekst OCR jest przetwarzany w prywatnym środowisku AI AzylGo. Oryginalne zdjęcia i pliki PDF pozostają w chronionej pamięci. Nic nie jest udostępniane ani wysyłane.",
    documentTitle: "Tytuł dokumentu", startNewDocument: "Rozpocznij nowy dokument od tej strony", keepWithPrevious: "Zostaw tę stronę w poprzednim dokumencie", confirmDocuments: "Potwierdź dokumenty: {count}", confirmingDocuments: "Potwierdzanie dokumentów", documentFallback: "Dokument {number}", pagePreview: "Podgląd strony {number}",
  },
  ru: {
    processing: "Приватные подсказки по документам ещё готовятся. Страницы уже можно разложить вручную.",
    ready: "AzylGo предложил группы документов и порядок страниц. Проверьте каждую группу перед подтверждением.",
    partial: "Часть подсказок готова. Проверьте каждую страницу; страницы без надёжной подсказки оставлены отдельно.",
    manual: "Автоматическая группировка недоступна. Страницы сохранены, и их можно сгруппировать вручную.",
    privacy: "В приватной среде ИИ AzylGo обрабатывается только ограниченный текст OCR. Исходные фотографии и PDF остаются в защищённом хранилище. Ничего не публикуется и не отправляется.",
    documentTitle: "Название документа", startNewDocument: "Начать новый документ с этой страницы", keepWithPrevious: "Оставить эту страницу в предыдущем документе", confirmDocuments: "Подтвердить документы: {count}", confirmingDocuments: "Подтверждаем документы", documentFallback: "Документ {number}", pagePreview: "Предпросмотр страницы {number}",
  },
  uk: {
    processing: "Приватні підказки щодо документів ще готуються. Сторінки вже можна впорядкувати вручну.",
    ready: "AzylGo запропонував групи документів і порядок сторінок. Перевірте кожну групу перед підтвердженням.",
    partial: "Частина підказок готова. Перевірте кожну сторінку; сторінки без надійної підказки залишено окремо.",
    manual: "Автоматичне групування недоступне. Сторінки збережені, і їх можна згрупувати вручну.",
    privacy: "У приватному середовищі ШІ AzylGo обробляється лише обмежений текст OCR. Оригінальні фотографії та PDF залишаються в захищеному сховищі. Нічого не поширюється і не надсилається.",
    documentTitle: "Назва документа", startNewDocument: "Почати новий документ із цієї сторінки", keepWithPrevious: "Залишити цю сторінку в попередньому документі", confirmDocuments: "Підтвердити документи: {count}", confirmingDocuments: "Підтверджуємо документи", documentFallback: "Документ {number}", pagePreview: "Попередній перегляд сторінки {number}",
  },
  be: {
    processing: "Прыватныя падказкі па дакументах яшчэ рыхтуюцца. Старонкі ўжо можна ўпарадкаваць уручную.",
    ready: "AzylGo прапанаваў групы дакументаў і парадак старонак. Праверце кожную групу перад пацвярджэннем.",
    partial: "Частка падказак гатовая. Праверце кожную старонку; старонкі без надзейнай падказкі пакінуты асобна.",
    manual: "Аўтаматычнае групаванне недаступнае. Старонкі захаваны, і іх можна згрупаваць уручную.",
    privacy: "У прыватным асяроддзі ШІ AzylGo апрацоўваецца толькі абмежаваны тэкст OCR. Арыгінальныя фотаздымкі і PDF застаюцца ў абароненым сховішчы. Нічога не публікуецца і не адпраўляецца.",
    documentTitle: "Назва дакумента", startNewDocument: "Пачаць новы дакумент з гэтай старонкі", keepWithPrevious: "Пакінуць гэтую старонку ў папярэднім дакуменце", confirmDocuments: "Пацвердзіць дакументы: {count}", confirmingDocuments: "Пацвярджаем дакументы", documentFallback: "Дакумент {number}", pagePreview: "Папярэдні прагляд старонкі {number}",
  },
  fr: {
    processing: "Les suggestions privées sont encore en préparation. Vous pouvez déjà classer les pages manuellement.",
    ready: "AzylGo a proposé des groupes de documents et un ordre des pages. Vérifiez chaque groupe avant de le confirmer.",
    partial: "Certaines suggestions sont prêtes. Vérifiez chaque page ; celles sans suggestion fiable restent séparées.",
    manual: "Le regroupement automatique est indisponible. Vos pages sont conservées et vous pouvez les regrouper manuellement.",
    privacy: "Seul un texte OCR limité est traité dans l’environnement d’IA privé d’AzylGo. Les photos et PDF d’origine restent dans le stockage protégé. Rien n’est partagé ni envoyé.",
    documentTitle: "Titre de la pièce", startNewDocument: "Commencer une nouvelle pièce avec cette page", keepWithPrevious: "Garder cette page dans la pièce précédente", confirmDocuments: "Confirmer {count} pièces", confirmingDocuments: "Confirmation des pièces", documentFallback: "Pièce {number}", pagePreview: "Aperçu de la page {number}",
  },
  ar: {
    processing: "لا تزال اقتراحات المستندات الخاصة قيد الإعداد. يمكنك ترتيب الصفحات يدويًا الآن.",
    ready: "اقترح AzylGo مجموعات للمستندات وترتيبًا للصفحات. راجع كل مجموعة قبل تأكيدها.",
    partial: "بعض الاقتراحات جاهزة. راجع كل صفحة؛ وتبقى الصفحات التي لا تتوفر لها نتيجة موثوقة منفصلة.",
    manual: "التجميع التلقائي غير متاح. صفحاتك محفوظة ويمكنك تجميعها يدويًا.",
    privacy: "تُعالج فقط كمية محدودة من نص OCR داخل بيئة الذكاء الاصطناعي الخاصة بـ AzylGo. تبقى الصور وملفات PDF الأصلية في التخزين المحمي. لا تتم مشاركة أي شيء أو إرساله.",
    documentTitle: "عنوان المستند", startNewDocument: "بدء مستند جديد بهذه الصفحة", keepWithPrevious: "إبقاء هذه الصفحة في المستند السابق", confirmDocuments: "تأكيد المستندات: {count}", confirmingDocuments: "جارٍ تأكيد المستندات", documentFallback: "المستند {number}", pagePreview: "معاينة الصفحة {number}",
  },
  "fa-AF": {
    processing: "پیشنهادهای خصوصی سند هنوز آماده می‌شود. اکنون می‌توانید صفحه‌ها را دستی تنظیم کنید.",
    ready: "AzylGo گروه‌های سند و ترتیب صفحه‌ها را پیشنهاد کرده است. هر گروه را پیش از تأیید بررسی کنید.",
    partial: "بخشی از پیشنهادها آماده است. هر صفحه را بررسی کنید؛ صفحه‌های بدون پیشنهاد مطمئن جدا می‌ماند.",
    manual: "گروه‌بندی خودکار در دسترس نیست. صفحه‌های شما محفوظ است و می‌توانید آن‌ها را دستی گروه‌بندی کنید.",
    privacy: "فقط متن محدود OCR در محیط خصوصی هوش مصنوعی AzylGo پردازش می‌شود. عکس‌ها و PDFهای اصلی در ذخیره‌گاه محافظت‌شده می‌ماند. چیزی شریک یا ارسال نمی‌شود.",
    documentTitle: "عنوان سند", startNewDocument: "آغاز سند تازه با این صفحه", keepWithPrevious: "نگه‌داشتن این صفحه در سند قبلی", confirmDocuments: "تأیید اسناد: {count}", confirmingDocuments: "تأیید اسناد", documentFallback: "سند {number}", pagePreview: "پیش‌نمایش صفحهٔ {number}",
  },
  "fa-IR": {
    processing: "پیشنهادهای خصوصی سند هنوز در حال آماده‌سازی است. اکنون می‌توانید صفحه‌ها را دستی مرتب کنید.",
    ready: "AzylGo گروه‌های سند و ترتیب صفحه‌ها را پیشنهاد کرده است. هر گروه را پیش از تأیید بررسی کنید.",
    partial: "بخشی از پیشنهادها آماده است. هر صفحه را بررسی کنید؛ صفحه‌های بدون پیشنهاد مطمئن جدا می‌مانند.",
    manual: "گروه‌بندی خودکار در دسترس نیست. صفحه‌های شما محفوظ‌اند و می‌توانید آن‌ها را دستی گروه‌بندی کنید.",
    privacy: "فقط متن محدود OCR در محیط خصوصی هوش مصنوعی AzylGo پردازش می‌شود. عکس‌ها و PDFهای اصلی در فضای محافظت‌شده می‌مانند. چیزی به اشتراک گذاشته یا ارسال نمی‌شود.",
    documentTitle: "عنوان مدرک", startNewDocument: "شروع مدرک جدید با این صفحه", keepWithPrevious: "نگه داشتن این صفحه در مدرک قبلی", confirmDocuments: "تأیید مدارک: {count}", confirmingDocuments: "در حال تأیید مدارک", documentFallback: "مدرک {number}", pagePreview: "پیش‌نمایش صفحهٔ {number}",
  },
  ps: {
    processing: "د سندونو شخصي وړاندیزونه لا چمتو کېږي. تاسې اوس پاڼې په لاسي ډول تنظیمولی شئ.",
    ready: "AzylGo د سندونو ډلې او د پاڼو ترتیب وړاندیز کړی. هره ډله تر تایید مخکې وګورئ.",
    partial: "ځینې وړاندیزونه چمتو دي. هره پاڼه وګورئ؛ بې باوره وړاندیز لرونکې پاڼې جلا پاتې کېږي.",
    manual: "خپلکاره ډلبندي نشته. ستاسې پاڼې خوندي دي او په لاسي ډول یې ډلبندي کولی شئ.",
    privacy: "یوازې محدود OCR متن د AzylGo په شخصي AI چاپېریال کې پروسس کېږي. اصلي انځورونه او PDF فایلونه په خوندي زېرمه کې پاتې کېږي. هېڅ شی نه شریکېږي او نه لېږل کېږي.",
    documentTitle: "د سند سرلیک", startNewDocument: "له دې پاڼې نوی سند پیلول", keepWithPrevious: "دا پاڼه په مخکیني سند کې ساتل", confirmDocuments: "سندونه تاییدول: {count}", confirmingDocuments: "سندونه تاییدېږي", documentFallback: "سند {number}", pagePreview: "د {number} پاڼې مخکتنه",
  },
  ur: {
    processing: "دستاویز کی نجی تجاویز ابھی تیار ہو رہی ہیں۔ آپ صفحات کو اب دستی طور پر ترتیب دے سکتے ہیں۔",
    ready: "AzylGo نے دستاویز کے گروہ اور صفحات کی ترتیب تجویز کی ہے۔ تصدیق سے پہلے ہر گروہ کو جانچیں۔",
    partial: "کچھ تجاویز تیار ہیں۔ ہر صفحہ جانچیں؛ قابل اعتماد تجویز کے بغیر صفحات الگ رکھے گئے ہیں۔",
    manual: "خودکار گروہ بندی دستیاب نہیں۔ آپ کے صفحات محفوظ ہیں اور آپ انہیں دستی طور پر گروہ کر سکتے ہیں۔",
    privacy: "صرف محدود OCR متن AzylGo کے نجی AI ماحول میں پراسیس ہوتا ہے۔ اصل تصاویر اور PDF محفوظ ذخیرے میں رہتے ہیں۔ کچھ بھی شیئر یا ارسال نہیں ہوتا۔",
    documentTitle: "دستاویز کا عنوان", startNewDocument: "اس صفحے سے نئی دستاویز شروع کریں", keepWithPrevious: "اس صفحے کو پچھلی دستاویز میں رکھیں", confirmDocuments: "دستاویزات کی تصدیق: {count}", confirmingDocuments: "دستاویزات کی تصدیق ہو رہی ہے", documentFallback: "دستاویز {number}", pagePreview: "صفحہ {number} کا پیش منظر",
  },
  so: {
    processing: "Talooyinka gaarka ah ee dukumentiyada weli waa la diyaarinayaa. Bogagga hadda gacanta ayaad u habayn kartaa.",
    ready: "AzylGo wuxuu soo jeediyey kooxaha dukumentiyada iyo kala horraynta bogagga. Koox kasta hubi ka hor xaqiijinta.",
    partial: "Qaar ka mid ah talooyinka waa diyaar. Bog kasta hubi; bogagga aan lahayn talo lagu kalsoonaan karo gooni ayay u jiraan.",
    manual: "Kooxaynta otomaatiga ah lama heli karo. Bogaggaagu waa badbaadsan yihiin, gacantana waad ugu kooxayn kartaa.",
    privacy: "Keliya qoraal OCR xaddidan ayaa lagu farsameeyaa deegaanka AI-ga gaarka ah ee AzylGo. Sawirrada iyo PDF-yada asalka ah waxay ku jiraan kaydka la ilaaliyo. Waxba lama wadaago lamana diro.",
    documentTitle: "Cinwaanka dukumentiga", startNewDocument: "Dukumenti cusub ka bilow boggan", keepWithPrevious: "Boggan ku hay dukumentigii hore", confirmDocuments: "Xaqiiji {count} dukumenti", confirmingDocuments: "Dukumentiyada waa la xaqiijinayaa", documentFallback: "Dukumenti {number}", pagePreview: "Muuqaalka bogga {number}",
  },
  am: {
    processing: "የግል የሰነድ ጥቆማዎች እየተዘጋጁ ነው። ገጾቹን አሁን በእጅ ማደራጀት ይችላሉ።",
    ready: "AzylGo የሰነድ ቡድኖችንና የገጽ ቅደም ተከተልን ጠቁሟል። ከማረጋገጥዎ በፊት እያንዳንዱን ቡድን ይመልከቱ።",
    partial: "አንዳንድ ጥቆማዎች ዝግጁ ናቸው። እያንዳንዱን ገጽ ይመልከቱ፤ አስተማማኝ ጥቆማ የሌላቸው ገጾች ተለይተው ይቀራሉ።",
    manual: "ራስ-ሰር ማደራጀት አይገኝም። ገጾችዎ ደህንነታቸው ተጠብቋል እና በእጅ ማደራጀት ይችላሉ።",
    privacy: "የተገደበ OCR ጽሑፍ ብቻ በAzylGo የግል AI አካባቢ ውስጥ ይሰራል። ዋናዎቹ ፎቶዎችና PDF ፋይሎች በተጠበቀው ማከማቻ ውስጥ ይቀራሉ። ምንም ነገር አይጋራም ወይም አይላክም።",
    documentTitle: "የሰነድ ርዕስ", startNewDocument: "ከዚህ ገጽ አዲስ ሰነድ ይጀምሩ", keepWithPrevious: "ይህን ገጽ በቀድሞው ሰነድ ውስጥ ያቆዩ", confirmDocuments: "{count} ሰነዶችን ያረጋግጡ", confirmingDocuments: "ሰነዶችን በማረጋገጥ ላይ", documentFallback: "ሰነድ {number}", pagePreview: "የገጽ {number} ቅድመ እይታ",
  },
}) satisfies Readonly<Record<NonEnglishLocale, CabinetMessages["assembly"]>>;

const localizedDrafting = Object.freeze({
  pl: {
    createDraft: "Utwórz pismo ze źródłami", creatingDraft: "Tworzenie pisma ze źródłami",
    privacyNotice: "AzylGo używa wyłącznie potwierdzonych obserwacji, niezmiennych odnośników do źródeł i zatwierdzonych publicznych źródeł prawa w prywatnym środowisku AI. Nic nie jest wysyłane do urzędu.",
    kindLabel: "Rodzaj pisma", kinds: { application: "Wniosek", appeal: "Odwołanie", statement: "Oświadczenie", request: "Prośba" },
    waitingTitle: "Przygotowujemy pismo ze źródłami", waitingBody: "Prywatna AI sprawdza każdy akapit z potwierdzonymi źródłami sprawy i zatwierdzonymi źródłami prawa.",
    failedTitle: "Pismo wymaga ręcznego sprawdzenia", failedBody: "Nie zapisano niepopartego tekstu. Potwierdzone dane nie zostały zmienione.",
    bodyTitle: "Treść pisma", sourcesTitle: "Przywołane źródła", observationSource: "Potwierdzone źródło ze sprawy", legalSource: "Zatwierdzone publiczne źródło prawa",
    requestReview: "Przekaż pismo do profesjonalnej oceny", requestingReview: "Przekazywanie do oceny", exportPdf: "Utwórz PDF pisma", exportingPdf: "Tworzenie PDF pisma",
    reviewRequested: "Poproszono o profesjonalną ocenę", notSubmitted: "To pismo robocze. AzylGo nie wysłało go do żadnego urzędu.", openLegalSource: "Otwórz publiczne źródło",
    errors: {
      LEGAL_SOURCE_TOO_LARGE: "Zatwierdzone źródło prawa jest zbyt duże, aby użyć go bezpiecznie.", LEGAL_SOURCE_INVALID: "Zatwierdzone źródło prawa ma nieprawidłową strukturę.",
      CONFIRMED_SOURCES_REQUIRED: "Przed utworzeniem pisma potwierdź co najmniej jeden fakt ze źródłem.", SOURCE_SET_TOO_LARGE: "Ten zestaw źródeł jest zbyt duży dla jednego bezpiecznego pisma. Podziel pracę na mniejsze pisma.",
      APPROVED_LEGAL_SOURCES_REQUIRED: "Brak aktywnego zatwierdzonego publicznego źródła prawa dla tego pisma.", SOURCE_INTEGRITY_FAILED: "Potwierdzone źródło sprawy nie przeszło kontroli integralności.",
      LEGAL_SOURCE_INTEGRITY_FAILED: "Zatwierdzone publiczne źródło prawa nie przeszło kontroli integralności.",
    },
  },
  ru: {
    createDraft: "Создать черновик с источниками", creatingDraft: "Создаём черновик с источниками",
    privacyNotice: "AzylGo использует только подтверждённые факты, неизменяемые привязки к источникам и одобренные публичные правовые источники внутри приватной среды ИИ. Ничего не отправляется в органы.",
    kindLabel: "Тип черновика", kinds: { application: "Заявление", appeal: "Жалоба", statement: "Объяснение", request: "Ходатайство" },
    waitingTitle: "Черновик с источниками готовится", waitingBody: "Приватный ИИ сверяет каждый абзац с подтверждёнными материалами дела и одобренными правовыми источниками.",
    failedTitle: "Черновик требует ручной проверки", failedBody: "Неподтверждённый текст не сохранён. Подтверждённые данные не изменились.",
    bodyTitle: "Текст черновика", sourcesTitle: "Указанные источники", observationSource: "Подтверждённый источник дела", legalSource: "Одобренный публичный правовой источник",
    requestReview: "Передать черновик специалисту на проверку", requestingReview: "Передаём на проверку", exportPdf: "Создать PDF черновика", exportingPdf: "Создаём PDF черновика",
    reviewRequested: "Запрошена проверка специалистом", notSubmitted: "Это рабочий черновик. AzylGo не отправлял его ни в один орган.", openLegalSource: "Открыть публичный источник",
    errors: {
      LEGAL_SOURCE_TOO_LARGE: "Одобренный правовой источник слишком велик для безопасной обработки.", LEGAL_SOURCE_INVALID: "Одобренный правовой источник содержит некорректные структурированные данные.",
      CONFIRMED_SOURCES_REQUIRED: "Перед созданием черновика подтвердите хотя бы один факт с источником.", SOURCE_SET_TOO_LARGE: "Набор источников слишком велик для одного безопасного черновика. Разделите задачу.",
      APPROVED_LEGAL_SOURCES_REQUIRED: "Для этого черновика пока нет активного одобренного публичного правового источника.", SOURCE_INTEGRITY_FAILED: "Подтверждённый источник дела не прошёл проверку целостности.",
      LEGAL_SOURCE_INTEGRITY_FAILED: "Одобренный публичный правовой источник не прошёл проверку целостности.",
    },
  },
  uk: {
    createDraft: "Створити чернетку з джерелами", creatingDraft: "Створюємо чернетку з джерелами",
    privacyNotice: "AzylGo використовує лише підтверджені факти, незмінні прив’язки до джерел і схвалені публічні правові джерела у приватному середовищі ШІ. Нічого не надсилається органам.",
    kindLabel: "Тип чернетки", kinds: { application: "Заява", appeal: "Скарга", statement: "Пояснення", request: "Клопотання" },
    waitingTitle: "Готуємо чернетку з джерелами", waitingBody: "Приватний ШІ звіряє кожен абзац із підтвердженими матеріалами справи та схваленими правовими джерелами.",
    failedTitle: "Чернетка потребує ручної перевірки", failedBody: "Непідтверджений текст не збережено. Підтверджені дані не змінено.",
    bodyTitle: "Текст чернетки", sourcesTitle: "Цитовані джерела", observationSource: "Підтверджене джерело справи", legalSource: "Схвалене публічне правове джерело",
    requestReview: "Передати чернетку фахівцю на перевірку", requestingReview: "Передаємо на перевірку", exportPdf: "Створити PDF чернетки", exportingPdf: "Створюємо PDF чернетки",
    reviewRequested: "Запитано перевірку фахівцем", notSubmitted: "Це робоча чернетка. AzylGo не надсилав її жодному органові.", openLegalSource: "Відкрити публічне джерело",
    errors: {
      LEGAL_SOURCE_TOO_LARGE: "Схвалене правове джерело завелике для безпечного використання.", LEGAL_SOURCE_INVALID: "Схвалене правове джерело має некоректні структуровані дані.",
      CONFIRMED_SOURCES_REQUIRED: "Перед створенням чернетки підтвердьте щонайменше один факт із джерелом.", SOURCE_SET_TOO_LARGE: "Набір джерел завеликий для однієї безпечної чернетки. Розділіть завдання.",
      APPROVED_LEGAL_SOURCES_REQUIRED: "Для цієї чернетки ще немає активного схваленого публічного правового джерела.", SOURCE_INTEGRITY_FAILED: "Підтверджене джерело справи не пройшло перевірку цілісності.",
      LEGAL_SOURCE_INTEGRITY_FAILED: "Схвалене публічне правове джерело не пройшло перевірку цілісності.",
    },
  },
  be: {
    createDraft: "Стварыць чарнавік з крыніцамі", creatingDraft: "Ствараем чарнавік з крыніцамі",
    privacyNotice: "AzylGo выкарыстоўвае толькі пацверджаныя факты, нязменныя спасылкі на крыніцы і ўхваленыя публічныя прававыя крыніцы ў прыватным асяроддзі ШІ. Нічога не дасылаецца органам.",
    kindLabel: "Тып чарнавіка", kinds: { application: "Заява", appeal: "Скарга", statement: "Тлумачэнне", request: "Хадайніцтва" },
    waitingTitle: "Рыхтуем чарнавік з крыніцамі", waitingBody: "Прыватны ШІ звярае кожны абзац з пацверджанымі матэрыяламі справы і ўхваленымі прававымі крыніцамі.",
    failedTitle: "Чарнавік патрабуе ручной праверкі", failedBody: "Непацверджаны тэкст не захаваны. Пацверджаныя даныя не змяніліся.",
    bodyTitle: "Тэкст чарнавіка", sourcesTitle: "Цытаваныя крыніцы", observationSource: "Пацверджаная крыніца справы", legalSource: "Ухваленая публічная прававая крыніца",
    requestReview: "Перадаць чарнавік спецыялісту на праверку", requestingReview: "Перадаём на праверку", exportPdf: "Стварыць PDF чарнавіка", exportingPdf: "Ствараем PDF чарнавіка",
    reviewRequested: "Запытана праверка спецыялістам", notSubmitted: "Гэта працоўны чарнавік. AzylGo не дасылаў яго ніводнаму органу.", openLegalSource: "Адкрыць публічную крыніцу",
    errors: {
      LEGAL_SOURCE_TOO_LARGE: "Ухваленая прававая крыніца занадта вялікая для бяспечнага выкарыстання.", LEGAL_SOURCE_INVALID: "Ухваленая прававая крыніца мае няправільныя структураваныя даныя.",
      CONFIRMED_SOURCES_REQUIRED: "Перад стварэннем чарнавіка пацвердзіце хаця б адзін факт з крыніцай.", SOURCE_SET_TOO_LARGE: "Набор крыніц занадта вялікі для аднаго бяспечнага чарнавіка. Падзяліце задачу.",
      APPROVED_LEGAL_SOURCES_REQUIRED: "Для гэтага чарнавіка пакуль няма актыўнай ухваленай публічнай прававой крыніцы.", SOURCE_INTEGRITY_FAILED: "Пацверджаная крыніца справы не прайшла праверку цэласнасці.",
      LEGAL_SOURCE_INTEGRITY_FAILED: "Ухваленая публічная прававая крыніца не прайшла праверку цэласнасці.",
    },
  },
  fr: {
    createDraft: "Créer un brouillon sourcé", creatingDraft: "Création du brouillon sourcé",
    privacyNotice: "AzylGo utilise uniquement les observations confirmées, les ancrages de source immuables et les sources juridiques publiques approuvées dans l’environnement d’IA privé. Rien n’est envoyé à une autorité.",
    kindLabel: "Type de brouillon", kinds: { application: "Demande", appeal: "Recours", statement: "Déclaration", request: "Requête" },
    waitingTitle: "Votre brouillon sourcé est en préparation", waitingBody: "L’IA privée vérifie chaque paragraphe avec les sources confirmées du dossier et les sources juridiques approuvées.",
    failedTitle: "Le brouillon nécessite une vérification manuelle", failedBody: "Aucun texte non étayé n’a été enregistré. Vos données confirmées sont inchangées.",
    bodyTitle: "Texte du brouillon", sourcesTitle: "Sources citées", observationSource: "Source confirmée du dossier", legalSource: "Source juridique publique approuvée",
    requestReview: "Envoyer le brouillon à un professionnel pour révision", requestingReview: "Envoi pour révision", exportPdf: "Créer le PDF du brouillon", exportingPdf: "Création du PDF",
    reviewRequested: "Révision professionnelle demandée", notSubmitted: "Ceci est un brouillon de travail. AzylGo ne l’a envoyé à aucune autorité.", openLegalSource: "Ouvrir la source publique",
    errors: {
      LEGAL_SOURCE_TOO_LARGE: "Une source juridique approuvée est trop volumineuse pour une utilisation sûre.", LEGAL_SOURCE_INVALID: "Une source juridique approuvée contient des données structurées invalides.",
      CONFIRMED_SOURCES_REQUIRED: "Confirmez au moins un fait sourcé avant de créer un brouillon.", SOURCE_SET_TOO_LARGE: "Cet ensemble de sources est trop volumineux pour un seul brouillon sûr. Divisez le travail.",
      APPROVED_LEGAL_SOURCES_REQUIRED: "Aucune source juridique publique approuvée n’est encore active pour ce brouillon.", SOURCE_INTEGRITY_FAILED: "Une source confirmée du dossier a échoué au contrôle d’intégrité.",
      LEGAL_SOURCE_INTEGRITY_FAILED: "Une source juridique publique approuvée a échoué au contrôle d’intégrité.",
    },
  },
  ar: {
    createDraft: "إنشاء مسودة موثّقة بالمصادر", creatingDraft: "جارٍ إنشاء المسودة الموثّقة",
    privacyNotice: "يستخدم AzylGo فقط الملاحظات المؤكدة وروابط المصادر غير القابلة للتغيير والمصادر القانونية العامة المعتمدة داخل بيئة الذكاء الاصطناعي الخاصة. لا يُرسل شيء إلى أي جهة.",
    kindLabel: "نوع المسودة", kinds: { application: "طلب", appeal: "طعن", statement: "إفادة", request: "التماس" },
    waitingTitle: "جارٍ إعداد مسودتك الموثّقة", waitingBody: "يتحقق الذكاء الاصطناعي الخاص من كل فقرة بالرجوع إلى مصادر الملف المؤكدة والمصادر القانونية المعتمدة.",
    failedTitle: "تحتاج المسودة إلى مراجعة يدوية", failedBody: "لم يُحفظ أي نص بلا سند. لم تتغير معلوماتك المؤكدة.",
    bodyTitle: "نص المسودة", sourcesTitle: "المصادر المستشهد بها", observationSource: "مصدر مؤكد من الملف", legalSource: "مصدر قانوني عام معتمد",
    requestReview: "إرسال المسودة إلى مختص للمراجعة", requestingReview: "جارٍ الإرسال للمراجعة", exportPdf: "إنشاء ملف PDF للمسودة", exportingPdf: "جارٍ إنشاء ملف PDF",
    reviewRequested: "طُلبت مراجعة مختص", notSubmitted: "هذه مسودة عمل. لم يرسلها AzylGo إلى أي جهة.", openLegalSource: "فتح المصدر العام",
    errors: {
      LEGAL_SOURCE_TOO_LARGE: "أحد المصادر القانونية المعتمدة كبير جدًا للاستخدام الآمن.", LEGAL_SOURCE_INVALID: "أحد المصادر القانونية المعتمدة يحتوي على بيانات منظّمة غير صالحة.",
      CONFIRMED_SOURCES_REQUIRED: "أكد واقعة واحدة على الأقل مع مصدرها قبل إنشاء المسودة.", SOURCE_SET_TOO_LARGE: "مجموعة المصادر كبيرة جدًا لمسودة آمنة واحدة. قسّم المهمة إلى مسودات أصغر.",
      APPROVED_LEGAL_SOURCES_REQUIRED: "لا يوجد بعد مصدر قانوني عام معتمد وفعّال لهذه المسودة.", SOURCE_INTEGRITY_FAILED: "لم يجتز مصدر مؤكد من الملف فحص السلامة.",
      LEGAL_SOURCE_INTEGRITY_FAILED: "لم يجتز مصدر قانوني عام معتمد فحص السلامة.",
    },
  },
  "fa-AF": {
    createDraft: "ساخت پیش‌نویس با منبع", creatingDraft: "در حال ساخت پیش‌نویس با منبع",
    privacyNotice: "AzylGo تنها از مشاهدات تأییدشده، پیوندهای تغییرناپذیر منبع و منابع حقوقی عمومی تأییدشده در محیط خصوصی هوش مصنوعی استفاده می‌کند. چیزی به اداره فرستاده نمی‌شود.",
    kindLabel: "نوع پیش‌نویس", kinds: { application: "درخواست", appeal: "اعتراض", statement: "اظهارنامه", request: "تقاضا" },
    waitingTitle: "پیش‌نویس دارای منبع آماده می‌شود", waitingBody: "هوش مصنوعی خصوصی هر بند را با منابع تأییدشده پرونده و منابع حقوقی تأییدشده می‌سنجد.",
    failedTitle: "پیش‌نویس به بررسی دستی نیاز دارد", failedBody: "متن بدون پشتوانه ذخیره نشد. معلومات تأییدشده شما تغییر نکرده است.",
    bodyTitle: "متن پیش‌نویس", sourcesTitle: "منابع یادشده", observationSource: "منبع تأییدشده پرونده", legalSource: "منبع حقوقی عمومی تأییدشده",
    requestReview: "فرستادن پیش‌نویس برای بررسی مسلکی", requestingReview: "در حال فرستادن برای بررسی", exportPdf: "ساخت PDF پیش‌نویس", exportingPdf: "در حال ساخت PDF",
    reviewRequested: "بررسی مسلکی درخواست شد", notSubmitted: "این یک پیش‌نویس کاری است. AzylGo آن را به هیچ اداره‌ای نفرستاده است.", openLegalSource: "باز کردن منبع عمومی",
    errors: {
      LEGAL_SOURCE_TOO_LARGE: "یک منبع حقوقی تأییدشده برای استفاده امن بیش از حد بزرگ است.", LEGAL_SOURCE_INVALID: "یک منبع حقوقی تأییدشده داده‌های ساختاری نامعتبر دارد.",
      CONFIRMED_SOURCES_REQUIRED: "پیش از ساخت پیش‌نویس حداقل یک واقعیت دارای منبع را تأیید کنید.", SOURCE_SET_TOO_LARGE: "این مجموعه منابع برای یک پیش‌نویس امن بیش از حد بزرگ است. کار را تقسیم کنید.",
      APPROVED_LEGAL_SOURCES_REQUIRED: "هنوز منبع حقوقی عمومی تأییدشده و فعالی برای این پیش‌نویس نیست.", SOURCE_INTEGRITY_FAILED: "یک منبع تأییدشده پرونده از بررسی تمامیت نگذشت.",
      LEGAL_SOURCE_INTEGRITY_FAILED: "یک منبع حقوقی عمومی تأییدشده از بررسی تمامیت نگذشت.",
    },
  },
  "fa-IR": {
    createDraft: "ساخت پیش‌نویس مستند", creatingDraft: "در حال ساخت پیش‌نویس مستند",
    privacyNotice: "AzylGo فقط از مشاهدات تأییدشده، پیوندهای تغییرناپذیر منبع و منابع حقوقی عمومی تأییدشده در محیط خصوصی هوش مصنوعی استفاده می‌کند. چیزی برای هیچ مرجعی ارسال نمی‌شود.",
    kindLabel: "نوع پیش‌نویس", kinds: { application: "درخواست", appeal: "اعتراض", statement: "اظهارنامه", request: "تقاضا" },
    waitingTitle: "پیش‌نویس مستند شما آماده می‌شود", waitingBody: "هوش مصنوعی خصوصی هر بند را با منابع تأییدشده پرونده و منابع حقوقی مصوب تطبیق می‌دهد.",
    failedTitle: "پیش‌نویس به بررسی دستی نیاز دارد", failedBody: "هیچ متن بی‌پشتوانه‌ای ذخیره نشد. اطلاعات تأییدشده شما تغییر نکرده است.",
    bodyTitle: "متن پیش‌نویس", sourcesTitle: "منابع استنادشده", observationSource: "منبع تأییدشده پرونده", legalSource: "منبع حقوقی عمومی تأییدشده",
    requestReview: "ارسال پیش‌نویس برای بازبینی تخصصی", requestingReview: "در حال ارسال برای بازبینی", exportPdf: "ساخت PDF پیش‌نویس", exportingPdf: "در حال ساخت PDF",
    reviewRequested: "بازبینی تخصصی درخواست شد", notSubmitted: "این یک پیش‌نویس کاری است. AzylGo آن را برای هیچ مرجعی ارسال نکرده است.", openLegalSource: "باز کردن منبع عمومی",
    errors: {
      LEGAL_SOURCE_TOO_LARGE: "یک منبع حقوقی تأییدشده برای استفاده ایمن بیش از حد بزرگ است.", LEGAL_SOURCE_INVALID: "یک منبع حقوقی تأییدشده داده ساختاری نامعتبر دارد.",
      CONFIRMED_SOURCES_REQUIRED: "پیش از ساخت پیش‌نویس دست‌کم یک واقعیت دارای منبع را تأیید کنید.", SOURCE_SET_TOO_LARGE: "این مجموعه منابع برای یک پیش‌نویس ایمن بیش از حد بزرگ است. کار را تقسیم کنید.",
      APPROVED_LEGAL_SOURCES_REQUIRED: "هنوز منبع حقوقی عمومی تأییدشده و فعالی برای این پیش‌نویس وجود ندارد.", SOURCE_INTEGRITY_FAILED: "یک منبع تأییدشده پرونده از بررسی یکپارچگی عبور نکرد.",
      LEGAL_SOURCE_INTEGRITY_FAILED: "یک منبع حقوقی عمومی تأییدشده از بررسی یکپارچگی عبور نکرد.",
    },
  },
  ps: {
    createDraft: "له سرچینو سره مسوده جوړول", creatingDraft: "له سرچینو سره مسوده جوړېږي",
    privacyNotice: "AzylGo یوازې تایید شوي معلومات، نه بدلېدونکي سرچینې او تایید شوې عامه حقوقي سرچینې په شخصي AI چاپېریال کې کاروي. هېڅ شی ادارې ته نه لېږل کېږي.",
    kindLabel: "د مسودې ډول", kinds: { application: "غوښتنلیک", appeal: "استیناف", statement: "بیان", request: "غوښتنه" },
    waitingTitle: "ستاسې سرچینه لرونکې مسوده چمتو کېږي", waitingBody: "شخصي AI هره فقره د دوسیې له تایید شویو سرچینو او تایید شویو حقوقي سرچینو سره ګوري.",
    failedTitle: "مسوده لاسي کتنې ته اړتیا لري", failedBody: "بې سرچینې متن نه دی خوندي شوی. ستاسې تایید شوي معلومات نه دي بدل شوي.",
    bodyTitle: "د مسودې متن", sourcesTitle: "یادې شوې سرچینې", observationSource: "د دوسیې تایید شوې سرچینه", legalSource: "تایید شوې عامه حقوقي سرچینه",
    requestReview: "مسوده مسلکي کتنې ته لېږل", requestingReview: "کتنې ته لېږل کېږي", exportPdf: "د مسودې PDF جوړول", exportingPdf: "PDF جوړېږي",
    reviewRequested: "مسلکي کتنه وغوښتل شوه", notSubmitted: "دا کاري مسوده ده. AzylGo هېڅ ادارې ته نه ده لېږلې.", openLegalSource: "عامه سرچینه پرانیستل",
    errors: {
      LEGAL_SOURCE_TOO_LARGE: "یوه تایید شوې حقوقي سرچینه د خوندي کارونې لپاره ډېره لویه ده.", LEGAL_SOURCE_INVALID: "یوه تایید شوې حقوقي سرچینه ناسمه جوړښتي معلومات لري.",
      CONFIRMED_SOURCES_REQUIRED: "د مسودې تر جوړولو مخکې لږ تر لږه یو سرچینه لرونکی حقیقت تایید کړئ.", SOURCE_SET_TOO_LARGE: "دا سرچینې د یوې خوندي مسودې لپاره ډېرې دي. کار په کوچنیو مسودو ووېشئ.",
      APPROVED_LEGAL_SOURCES_REQUIRED: "د دې مسودې لپاره لا تایید شوې فعاله عامه حقوقي سرچینه نشته.", SOURCE_INTEGRITY_FAILED: "د دوسیې یوه تایید شوې سرچینه د بشپړتیا له کتنې تېره نه شوه.",
      LEGAL_SOURCE_INTEGRITY_FAILED: "یوه تایید شوې عامه حقوقي سرچینه د بشپړتیا له کتنې تېره نه شوه.",
    },
  },
  ur: {
    createDraft: "حوالوں کے ساتھ مسودہ بنائیں", creatingDraft: "حوالوں والا مسودہ بن رہا ہے",
    privacyNotice: "AzylGo صرف تصدیق شدہ مشاہدات، ناقابلِ تبدیلی ماخذ روابط اور منظور شدہ عوامی قانونی ماخذ نجی AI ماحول میں استعمال کرتا ہے۔ کسی ادارے کو کچھ نہیں بھیجا جاتا۔",
    kindLabel: "مسودے کی قسم", kinds: { application: "درخواست", appeal: "اپیل", statement: "بیان", request: "استدعا" },
    waitingTitle: "آپ کا حوالہ شدہ مسودہ تیار ہو رہا ہے", waitingBody: "نجی AI ہر پیراگراف کو مقدمے کے تصدیق شدہ ماخذ اور منظور شدہ قانونی ماخذ سے جانچ رہا ہے۔",
    failedTitle: "مسودے کو دستی جانچ درکار ہے", failedBody: "بے حوالہ متن محفوظ نہیں ہوا۔ آپ کی تصدیق شدہ معلومات تبدیل نہیں ہوئیں۔",
    bodyTitle: "مسودے کا متن", sourcesTitle: "حوالہ شدہ ماخذ", observationSource: "مقدمے کا تصدیق شدہ ماخذ", legalSource: "منظور شدہ عوامی قانونی ماخذ",
    requestReview: "مسودہ پیشہ ورانہ جائزے کے لیے بھیجیں", requestingReview: "جائزے کے لیے بھیجا جا رہا ہے", exportPdf: "مسودے کی PDF بنائیں", exportingPdf: "PDF بن رہی ہے",
    reviewRequested: "پیشہ ورانہ جائزہ مانگا گیا", notSubmitted: "یہ کام کا مسودہ ہے۔ AzylGo نے اسے کسی ادارے کو نہیں بھیجا۔", openLegalSource: "عوامی ماخذ کھولیں",
    errors: {
      LEGAL_SOURCE_TOO_LARGE: "ایک منظور شدہ قانونی ماخذ محفوظ استعمال کے لیے بہت بڑا ہے۔", LEGAL_SOURCE_INVALID: "ایک منظور شدہ قانونی ماخذ میں غلط ساختی معلومات ہیں۔",
      CONFIRMED_SOURCES_REQUIRED: "مسودہ بنانے سے پہلے کم از کم ایک ماخذ والے واقعے کی تصدیق کریں۔", SOURCE_SET_TOO_LARGE: "یہ ماخذ ایک محفوظ مسودے کے لیے بہت زیادہ ہیں۔ کام کو چھوٹے مسودوں میں تقسیم کریں۔",
      APPROVED_LEGAL_SOURCES_REQUIRED: "اس مسودے کے لیے ابھی کوئی فعال منظور شدہ عوامی قانونی ماخذ نہیں۔", SOURCE_INTEGRITY_FAILED: "مقدمے کا ایک تصدیق شدہ ماخذ سالمیت کی جانچ میں ناکام ہوا۔",
      LEGAL_SOURCE_INTEGRITY_FAILED: "ایک منظور شدہ عوامی قانونی ماخذ سالمیت کی جانچ میں ناکام ہوا۔",
    },
  },
  so: {
    createDraft: "Samee qabyo leh tixraacyo", creatingDraft: "Waxaa la samaynayaa qabyo leh tixraacyo",
    privacyNotice: "AzylGo wuxuu adeegsadaa oo keliya xogta la xaqiijiyey, xirayaasha ilaha aan la beddeli karin iyo ilaha sharciga dadweynaha ee la ansixiyey gudaha deegaanka AI-ga gaarka ah. Waxba looma diro hay’ad.",
    kindLabel: "Nooca qabyada", kinds: { application: "Codsi", appeal: "Racfaan", statement: "Bayaan", request: "Dalab" },
    waitingTitle: "Qabyadaada tixraacyadu way diyaargaroobaysaa", waitingBody: "AI-ga gaarka ah wuxuu faqrad kasta la hubinayaa ilaha dacwadda ee la xaqiijiyey iyo ilaha sharciga ee la ansixiyey.",
    failedTitle: "Qabyadu waxay u baahan tahay hubin gacanta ah", failedBody: "Qoraal aan caddayn lahayn lama kaydin. Xogtaada la xaqiijiyey isma beddelin.",
    bodyTitle: "Qoraalka qabyada", sourcesTitle: "Ilaha la tixraacay", observationSource: "Il la xaqiijiyey oo dacwadda ah", legalSource: "Il sharci oo dadweyne oo la ansixiyey",
    requestReview: "U dir qabyada dib-u-eegis xirfadeed", requestingReview: "Waxaa loo dirayaa dib-u-eegis", exportPdf: "Samee PDF-ga qabyada", exportingPdf: "PDF ayaa la samaynayaa",
    reviewRequested: "Dib-u-eegis xirfadeed ayaa la codsaday", notSubmitted: "Tani waa qabyo shaqo. AzylGo uma dirin wax hay’ad ah.", openLegalSource: "Fur isha dadweynaha",
    errors: {
      LEGAL_SOURCE_TOO_LARGE: "Il sharci oo la ansixiyey ayaa aad ugu weyn isticmaal ammaan ah.", LEGAL_SOURCE_INVALID: "Il sharci oo la ansixiyey waxay leedahay xog habaysan oo aan sax ahayn.",
      CONFIRMED_SOURCES_REQUIRED: "Xaqiiji ugu yaraan hal xaqiiqo oo il leh ka hor samaynta qabyada.", SOURCE_SET_TOO_LARGE: "Ilahan ayaa aad ugu badan hal qabyo oo ammaan ah. Hawsha u qaybi qabyooyin yaryar.",
      APPROVED_LEGAL_SOURCES_REQUIRED: "Weli ma jiro il sharci oo dadweyne oo la ansixiyey oo firfircoon qabyadan.", SOURCE_INTEGRITY_FAILED: "Il la xaqiijiyey oo dacwadda ah kama gudbin hubinta isku-dhammaystirka.",
      LEGAL_SOURCE_INTEGRITY_FAILED: "Il sharci oo dadweyne oo la ansixiyey kama gudbin hubinta isku-dhammaystirka.",
    },
  },
  am: {
    createDraft: "ምንጮች ያሉት ረቂቅ ይፍጠሩ", creatingDraft: "ምንጮች ያሉት ረቂቅ እየተፈጠረ ነው",
    privacyNotice: "AzylGo በግል AI አካባቢ ውስጥ የተረጋገጡ ምልከታዎችን፣ የማይለወጡ የምንጭ ማጣቀሻዎችን እና የጸደቁ የሕዝብ ሕጋዊ ምንጮችን ብቻ ይጠቀማል። ምንም ነገር ወደ ባለሥልጣን አይላክም።",
    kindLabel: "የረቂቁ ዓይነት", kinds: { application: "ማመልከቻ", appeal: "ይግባኝ", statement: "መግለጫ", request: "ጥያቄ" },
    waitingTitle: "ምንጭ ያለው ረቂቅዎ እየተዘጋጀ ነው", waitingBody: "የግል AI እያንዳንዱን አንቀጽ ከተረጋገጡ የጉዳይ ምንጮች እና ከጸደቁ ሕጋዊ ምንጮች ጋር ያረጋግጣል።",
    failedTitle: "ረቂቁ በእጅ ምርመራ ይፈልጋል", failedBody: "ያልተደገፈ ጽሑፍ አልተቀመጠም። የተረጋገጠው መረጃዎ አልተለወጠም።",
    bodyTitle: "የረቂቁ ጽሑፍ", sourcesTitle: "የተጠቀሱ ምንጮች", observationSource: "የተረጋገጠ የጉዳይ ምንጭ", legalSource: "የጸደቀ የሕዝብ ሕጋዊ ምንጭ",
    requestReview: "ረቂቁን ለባለሙያ ምርመራ ይላኩ", requestingReview: "ለምርመራ እየተላከ ነው", exportPdf: "የረቂቁን PDF ይፍጠሩ", exportingPdf: "PDF እየተፈጠረ ነው",
    reviewRequested: "የባለሙያ ምርመራ ተጠይቋል", notSubmitted: "ይህ የሥራ ረቂቅ ነው። AzylGo ወደ ማንኛውም ባለሥልጣን አልላከውም።", openLegalSource: "የሕዝብ ምንጩን ይክፈቱ",
    errors: {
      LEGAL_SOURCE_TOO_LARGE: "የጸደቀ ሕጋዊ ምንጭ በደህንነት ለመጠቀም በጣም ትልቅ ነው።", LEGAL_SOURCE_INVALID: "የጸደቀ ሕጋዊ ምንጭ ልክ ያልሆነ የተዋቀረ መረጃ አለው።",
      CONFIRMED_SOURCES_REQUIRED: "ረቂቅ ከመፍጠርዎ በፊት ቢያንስ አንድ ምንጭ ያለውን እውነታ ያረጋግጡ።", SOURCE_SET_TOO_LARGE: "ይህ የምንጮች ስብስብ ለአንድ ደህንነቱ የተጠበቀ ረቂቅ በጣም ትልቅ ነው። ሥራውን ይከፋፍሉ።",
      APPROVED_LEGAL_SOURCES_REQUIRED: "ለዚህ ረቂቅ እስካሁን ንቁ የጸደቀ የሕዝብ ሕጋዊ ምንጭ የለም።", SOURCE_INTEGRITY_FAILED: "የተረጋገጠ የጉዳይ ምንጭ የታማኝነት ምርመራውን አላለፈም።",
      LEGAL_SOURCE_INTEGRITY_FAILED: "የጸደቀ የሕዝብ ሕጋዊ ምንጭ የታማኝነት ምርመራውን አላለፈም።",
    },
  },
}) satisfies Readonly<Record<NonEnglishLocale, CabinetMessages["drafting"]>>;

export const cabinetLocalizedCatalogs = Object.freeze(Object.fromEntries(
  (Object.entries(localizedCabinetBase) as [NonEnglishLocale, LocalizedCabinetBase][])
    .map(([key, value]) => [key, {
      ...value,
      assembly: localizedAssembly[key],
      drafting: localizedDrafting[key],
    }]),
)) as Readonly<Record<NonEnglishLocale, CabinetMessages>>;
