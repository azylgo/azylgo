import type { AzylGoLocale } from "../../lib/azylgo-locale";
import { messagesWithEnglishFallback } from "../../lib/i18n";

export type LandingR4Messages = {
  meta: {
    title: string;
    description: string;
  };
  navigation: {
    brandAria: string;
    signIn: string;
    register: string;
    languageLabel: string;
  };
  hero: {
    eyebrow: string;
    title: string;
    lead: string;
    primary: string;
    signals: readonly [string, string, string];
    checking: string;
  };
  problems: {
    title: string;
    aria: string;
    items: readonly [string, string, string, string, string, string];
  };
  journey: {
    title: string;
    aria: string;
    items: readonly [string, string, string, string];
  };
  workspace: {
    eyebrow: string;
    title: string;
    lead: string;
    items: readonly [string, string, string, string, string];
  };
  trust: {
    aria: string;
    items: readonly [string, string, string];
  };
  professionals: {
    eyebrow: string;
    title: string;
    lead: string;
    stepsAria: string;
    steps: readonly [string, string, string, string];
    action: string;
  };
  finalCta: {
    title: string;
    primary: string;
  };
  footer: {
    independence: string;
    privacy: string;
    navigationAria: string;
  };
};

export const landingR4LocaleRegistry: Record<AzylGoLocale, LandingR4Messages> = {
  "pl": {
    "meta": {
      "title": "AzylGo — mniej chaosu, jeden następny krok",
      "description": "AzylGo pomaga osobom w Polsce zrozumieć pisma, ryzyko, terminy i następny krok w sprawach ochrony i migracji."
    },
    "navigation": {
      "brandAria": "AzylGo — strona główna",
      "signIn": "Zaloguj się",
      "register": "Zarejestruj się",
      "languageLabel": "Wybierz język"
    },
    "hero": {
      "eyebrow": "NIEZALEŻNA POMOC W SPRAWACH OCHRONY I MIGRACJI",
      "title": "Powiedz, co się stało",
      "lead": "AzylGo pomaga zrozumieć pismo, sprawdzić ryzyko i zobaczyć następny krok.",
      "primary": "Zarejestruj się",
      "signals": [
        "Pismo",
        "Termin",
        "Następny krok"
      ],
      "checking": "Sprawdzam Twoją sytuację…"
    },
    "problems": {
      "title": "Co się stało?",
      "aria": "Najczęstsze problemy, z którymi pomaga AzylGo",
      "items": [
        "Nie dostałem pieniędzy",
        "Mam pismo i nie rozumiem",
        "Dostałem decyzję negatywną",
        "Jestem w detencji",
        "Nie mam gdzie spać",
        "Nie wiem, co zrobić dalej"
      ]
    },
    "journey": {
      "title": "Jak pomaga AzylGo",
      "aria": "Droga od problemu do następnego działania",
      "items": [
        "Co się stało",
        "Ryzyko",
        "Następny krok",
        "Dokument / człowiek / przypomnienie"
      ]
    },
    "workspace": {
      "eyebrow": "PO ZAŁOŻENIU KONTA",
      "title": "Wszystko w jednej sprawie",
      "lead": "Dokumenty, terminy, zadania i dostęp — razem.",
      "items": [
        "Dokumenty",
        "Terminy",
        "Zadania",
        "Status sprawy",
        "Osoba pomagająca"
      ]
    },
    "trust": {
      "aria": "Najważniejsze zasady AzylGo",
      "items": [
        "W Twoim języku",
        "Twoje dane pod kontrolą",
        "AzylGo nie jest urzędem"
      ]
    },
    "professionals": {
      "eyebrow": "DLA PRAWNIKÓW I FUNDACJI",
      "title": "Klient łączy sprawę kodem. Zespół widzi, co jest do zrobienia.",
      "lead": "Mniej wiadomości. Więcej jasnych zadań.",
      "stepsAria": "Jak klient łączy sprawę z prawnikiem lub fundacją",
      "steps": [
        "Kod klienta",
        "Sprawa w panelu",
        "Terminy i dokumenty",
        "Automatyczne przypomnienia"
      ],
      "action": "Utwórz konto profesjonalne"
    },
    "finalCta": {
      "title": "Mniej chaosu. Jeden następny krok.",
      "primary": "Zarejestruj się"
    },
    "footer": {
      "independence": "Niezależny projekt. Nie jesteśmy urzędem ani Strażą Graniczną.",
      "navigationAria": "Nawigacja w stopce",
      "privacy": "Polityka prywatności"
    }
  },
  "en": {
    "meta": {
      "title": "AzylGo — less chaos, one next step",
      "description": "AzylGo helps people in Poland understand letters, risks, deadlines and the next step in protection and migration matters."
    },
    "navigation": {
      "brandAria": "AzylGo home page",
      "signIn": "Sign in",
      "register": "Register",
      "languageLabel": "Choose language"
    },
    "hero": {
      "eyebrow": "INDEPENDENT HELP WITH PROTECTION AND MIGRATION MATTERS",
      "title": "Tell us what happened",
      "lead": "AzylGo helps you understand a letter, check the risk and see the next step.",
      "primary": "Register",
      "signals": [
        "Letter",
        "Deadline",
        "Next step"
      ],
      "checking": "Checking your situation…"
    },
    "problems": {
      "title": "What happened?",
      "aria": "Common problems AzylGo helps with",
      "items": [
        "I did not receive the money",
        "I have a letter and do not understand it",
        "I received a negative decision",
        "I am in detention",
        "I have nowhere to sleep",
        "I do not know what to do next"
      ]
    },
    "journey": {
      "title": "How AzylGo helps",
      "aria": "The path from a problem to the next action",
      "items": [
        "What happened",
        "Risk",
        "Next step",
        "Document / person / reminder"
      ]
    },
    "workspace": {
      "eyebrow": "AFTER CREATING AN ACCOUNT",
      "title": "Everything in one case",
      "lead": "Documents, deadlines, tasks and access — together.",
      "items": [
        "Documents",
        "Deadlines",
        "Tasks",
        "Case status",
        "Person helping"
      ]
    },
    "trust": {
      "aria": "The main AzylGo principles",
      "items": [
        "In your language",
        "Your data under your control",
        "AzylGo is not an authority"
      ]
    },
    "professionals": {
      "eyebrow": "FOR LAWYERS AND FOUNDATIONS",
      "title": "A client connects the case with a code. The team sees what needs to be done.",
      "lead": "Fewer messages. More clear tasks.",
      "stepsAria": "How a client connects a case with a lawyer or foundation",
      "steps": [
        "Client code",
        "Case in the panel",
        "Deadlines and documents",
        "Automatic reminders"
      ],
      "action": "Create a professional account"
    },
    "finalCta": {
      "title": "Less chaos. One next step.",
      "primary": "Register"
    },
    "footer": {
      "independence": "An independent project. We are not a government office or the Border Guard.",
      "navigationAria": "Footer navigation",
      "privacy": "Privacy policy (in Polish)"
    }
  },
  "uk": {
    "meta": {
      "title": "AzylGo — менше хаосу, один наступний крок",
      "description": "AzylGo допомагає людям у Польщі зрозуміти листи, ризики, строки та наступний крок у справах захисту й міграції."
    },
    "navigation": {
      "brandAria": "AzylGo — головна сторінка",
      "signIn": "Увійти",
      "register": "Зареєструватися",
      "languageLabel": "Вибрати мову"
    },
    "hero": {
      "eyebrow": "НЕЗАЛЕЖНА ДОПОМОГА У СПРАВАХ ЗАХИСТУ ТА МІГРАЦІЇ",
      "title": "Розкажіть, що сталося",
      "lead": "AzylGo допомагає зрозуміти лист, перевірити ризик і побачити наступний крок.",
      "primary": "Зареєструватися",
      "signals": [
        "Лист",
        "Строк",
        "Наступний крок"
      ],
      "checking": "Перевіряю вашу ситуацію…"
    },
    "problems": {
      "title": "Що сталося?",
      "aria": "Найпоширеніші проблеми, з якими допомагає AzylGo",
      "items": [
        "Я не отримав гроші",
        "Я маю лист і не розумію його",
        "Я отримав негативне рішення",
        "Я перебуваю в детенції",
        "Мені ніде спати",
        "Я не знаю, що робити далі"
      ]
    },
    "journey": {
      "title": "Як допомагає AzylGo",
      "aria": "Шлях від проблеми до наступної дії",
      "items": [
        "Що сталося",
        "Ризик",
        "Наступний крок",
        "Документ / людина / нагадування"
      ]
    },
    "workspace": {
      "eyebrow": "ПІСЛЯ СТВОРЕННЯ ОБЛІКОВОГО ЗАПИСУ",
      "title": "Усе в одній справі",
      "lead": "Документи, строки, завдання та доступ — разом.",
      "items": [
        "Документи",
        "Строки",
        "Завдання",
        "Статус справи",
        "Людина, яка допомагає"
      ]
    },
    "trust": {
      "aria": "Головні принципи AzylGo",
      "items": [
        "Вашою мовою",
        "Ваші дані під вашим контролем",
        "AzylGo не є державним органом"
      ]
    },
    "professionals": {
      "eyebrow": "ДЛЯ ЮРИСТІВ І ФОНДІВ",
      "title": "Клієнт підключає справу кодом. Команда бачить, що потрібно зробити.",
      "lead": "Менше повідомлень. Більше зрозумілих завдань.",
      "stepsAria": "Як клієнт підключає справу до юриста або фонду",
      "steps": [
        "Код клієнта",
        "Справа в панелі",
        "Строки й документи",
        "Автоматичні нагадування"
      ],
      "action": "Створити професійний обліковий запис"
    },
    "finalCta": {
      "title": "Менше хаосу. Один наступний крок.",
      "primary": "Зареєструватися"
    },
    "footer": {
      "independence": "Незалежний проєкт. Ми не є державним органом або Прикордонною службою.",
      "navigationAria": "Навігація внизу сторінки",
      "privacy": "Політика конфіденційності (польською)"
    }
  },
  "ru": {
    "meta": {
      "title": "AzylGo — меньше хаоса, один следующий шаг",
      "description": "AzylGo помогает людям в Польше понять письма, риски, сроки и следующий шаг в делах защиты и миграции."
    },
    "navigation": {
      "brandAria": "AzylGo — главная страница",
      "signIn": "Войти",
      "register": "Зарегистрироваться",
      "languageLabel": "Выбрать язык"
    },
    "hero": {
      "eyebrow": "НЕЗАВИСИМАЯ ПОМОЩЬ В ДЕЛАХ ЗАЩИТЫ И МИГРАЦИИ",
      "title": "Расскажите, что случилось",
      "lead": "AzylGo помогает понять письмо, проверить риск и увидеть следующий шаг.",
      "primary": "Зарегистрироваться",
      "signals": [
        "Письмо",
        "Срок",
        "Следующий шаг"
      ],
      "checking": "Проверяю вашу ситуацию…"
    },
    "problems": {
      "title": "Что случилось?",
      "aria": "Частые проблемы, с которыми помогает AzylGo",
      "items": [
        "Я не получил деньги",
        "У меня есть письмо, и я его не понимаю",
        "Я получил отрицательное решение",
        "Я нахожусь в детенции",
        "Мне негде спать",
        "Я не знаю, что делать дальше"
      ]
    },
    "journey": {
      "title": "Как помогает AzylGo",
      "aria": "Путь от проблемы к следующему действию",
      "items": [
        "Что случилось",
        "Риск",
        "Следующий шаг",
        "Документ / человек / напоминание"
      ]
    },
    "workspace": {
      "eyebrow": "ПОСЛЕ СОЗДАНИЯ АККАУНТА",
      "title": "Всё в одном деле",
      "lead": "Документы, сроки, задачи и доступ — вместе.",
      "items": [
        "Документы",
        "Сроки",
        "Задачи",
        "Статус дела",
        "Человек, который помогает"
      ]
    },
    "trust": {
      "aria": "Главные принципы AzylGo",
      "items": [
        "На вашем языке",
        "Ваши данные под вашим контролем",
        "AzylGo не является государственным органом"
      ]
    },
    "professionals": {
      "eyebrow": "ДЛЯ ЮРИСТОВ И ФОНДОВ",
      "title": "Клиент подключает дело кодом. Команда видит, что нужно сделать.",
      "lead": "Меньше сообщений. Больше понятных задач.",
      "stepsAria": "Как клиент подключает дело к юристу или фонду",
      "steps": [
        "Код клиента",
        "Дело в панели",
        "Сроки и документы",
        "Автоматические напоминания"
      ],
      "action": "Создать профессиональный аккаунт"
    },
    "finalCta": {
      "title": "Меньше хаоса. Один следующий шаг.",
      "primary": "Зарегистрироваться"
    },
    "footer": {
      "independence": "Независимый проект. Мы не являемся государственным органом или Пограничной службой.",
      "navigationAria": "Навигация внизу страницы",
      "privacy": "Политика конфиденциальности (на польском)"
    }
  },
  "be": {
    "meta": {
      "title": "AzylGo — менш хаосу, адзін наступны крок",
      "description": "AzylGo дапамагае людзям у Польшчы зразумець лісты, рызыкі, тэрміны і наступны крок у справах абароны і міграцыі."
    },
    "navigation": {
      "brandAria": "AzylGo — галоўная старонка",
      "signIn": "Увайсці",
      "register": "Зарэгістравацца",
      "languageLabel": "Выбраць мову"
    },
    "hero": {
      "eyebrow": "НЕЗАЛЕЖНАЯ ДАПАМОГА Ў СПРАВАХ АБАРОНЫ І МІГРАЦЫІ",
      "title": "Раскажыце, што здарылася",
      "lead": "AzylGo дапамагае зразумець ліст, праверыць рызыку і ўбачыць наступны крок.",
      "primary": "Зарэгістравацца",
      "signals": [
        "Ліст",
        "Тэрмін",
        "Наступны крок"
      ],
      "checking": "Правяраю вашу сітуацыю…"
    },
    "problems": {
      "title": "Што здарылася?",
      "aria": "Частыя праблемы, з якімі дапамагае AzylGo",
      "items": [
        "Я не атрымаў грошы",
        "У мяне ёсць ліст, і я яго не разумею",
        "Я атрымаў адмоўнае рашэнне",
        "Я знаходжуся ў дэтэнцыі",
        "Мне няма дзе спаць",
        "Я не ведаю, што рабіць далей"
      ]
    },
    "journey": {
      "title": "Як дапамагае AzylGo",
      "aria": "Шлях ад праблемы да наступнага дзеяння",
      "items": [
        "Што здарылася",
        "Рызыка",
        "Наступны крок",
        "Дакумент / чалавек / напамін"
      ]
    },
    "workspace": {
      "eyebrow": "ПАСЛЯ СТВАРЭННЯ АКАЎНТА",
      "title": "Усё ў адной справе",
      "lead": "Дакументы, тэрміны, заданні і доступ — разам.",
      "items": [
        "Дакументы",
        "Тэрміны",
        "Заданні",
        "Статус справы",
        "Чалавек, які дапамагае"
      ]
    },
    "trust": {
      "aria": "Галоўныя прынцыпы AzylGo",
      "items": [
        "На вашай мове",
        "Вашы даныя пад вашым кантролем",
        "AzylGo не з’яўляецца дзяржаўным органам"
      ]
    },
    "professionals": {
      "eyebrow": "ДЛЯ ЮРЫСТАЎ І ФОНДАЎ",
      "title": "Кліент падключае справу кодам. Каманда бачыць, што трэба зрабіць.",
      "lead": "Менш паведамленняў. Больш зразумелых заданняў.",
      "stepsAria": "Як кліент падключае справу да юрыста або фонду",
      "steps": [
        "Код кліента",
        "Справа ў панэлі",
        "Тэрміны і дакументы",
        "Аўтаматычныя напаміны"
      ],
      "action": "Стварыць прафесійны акаўнт"
    },
    "finalCta": {
      "title": "Менш хаосу. Адзін наступны крок.",
      "primary": "Зарэгістравацца"
    },
    "footer": {
      "independence": "Незалежны праект. Мы не з’яўляемся дзяржаўным органам або Памежнай службай.",
      "navigationAria": "Навігацыя ўнізе старонкі",
      "privacy": "Палітыка прыватнасці (па-польску)"
    }
  },
  "fr": {
    "meta": {
      "title": "AzylGo — moins de chaos, une prochaine étape",
      "description": "AzylGo aide les personnes en Pologne à comprendre les courriers, les risques, les délais et la prochaine étape dans les démarches de protection et de migration."
    },
    "navigation": {
      "brandAria": "Accueil AzylGo",
      "signIn": "Se connecter",
      "register": "S’inscrire",
      "languageLabel": "Choisir la langue"
    },
    "hero": {
      "eyebrow": "AIDE INDÉPENDANTE POUR LES DÉMARCHES DE PROTECTION ET DE MIGRATION",
      "title": "Dites-nous ce qui s’est passé",
      "lead": "AzylGo vous aide à comprendre un courrier, vérifier le risque et voir la prochaine étape.",
      "primary": "S’inscrire",
      "signals": [
        "Courrier",
        "Délai",
        "Prochaine étape"
      ],
      "checking": "Nous vérifions votre situation…"
    },
    "problems": {
      "title": "Que s’est-il passé ?",
      "aria": "Problèmes fréquents pour lesquels AzylGo peut aider",
      "items": [
        "Je n’ai pas reçu l’argent",
        "J’ai un courrier et je ne le comprends pas",
        "J’ai reçu une décision négative",
        "Je suis en rétention",
        "Je n’ai nulle part où dormir",
        "Je ne sais pas quoi faire ensuite"
      ]
    },
    "journey": {
      "title": "Comment AzylGo aide",
      "aria": "Le chemin du problème à l’action suivante",
      "items": [
        "Ce qui s’est passé",
        "Risque",
        "Prochaine étape",
        "Document / personne / rappel"
      ]
    },
    "workspace": {
      "eyebrow": "APRÈS LA CRÉATION DU COMPTE",
      "title": "Tout dans un seul dossier",
      "lead": "Documents, délais, tâches et accès — ensemble.",
      "items": [
        "Vos documents",
        "Délais",
        "Tâches",
        "État du dossier",
        "Personne qui aide"
      ]
    },
    "trust": {
      "aria": "Principes essentiels d’AzylGo",
      "items": [
        "Dans votre langue",
        "Vos données sous votre contrôle",
        "AzylGo n’est pas une autorité"
      ]
    },
    "professionals": {
      "eyebrow": "POUR LES AVOCATS ET LES ASSOCIATIONS",
      "title": "Le client relie son dossier avec un code. L’équipe voit ce qu’il faut faire.",
      "lead": "Moins de messages. Plus de tâches claires.",
      "stepsAria": "Comment un client relie son dossier à un avocat ou une association",
      "steps": [
        "Code client",
        "Dossier dans le tableau de bord",
        "Délais et documents",
        "Rappels automatiques"
      ],
      "action": "Créer un compte professionnel"
    },
    "finalCta": {
      "title": "Moins de chaos. Une prochaine étape.",
      "primary": "S’inscrire"
    },
    "footer": {
      "independence": "Projet indépendant. Nous ne sommes ni une administration ni les gardes-frontières.",
      "navigationAria": "Navigation de pied de page",
      "privacy": "Politique de confidentialité (en polonais)"
    }
  },
  "ar": {
    "meta": {
      "title": "AzylGo — فوضى أقل وخطوة تالية واحدة",
      "description": "يساعد AzylGo الأشخاص في بولندا على فهم الرسائل والمخاطر والمواعيد والخطوة التالية في قضايا الحماية والهجرة."
    },
    "navigation": {
      "brandAria": "الصفحة الرئيسية لـ AzylGo",
      "signIn": "تسجيل الدخول",
      "register": "إنشاء حساب",
      "languageLabel": "اختر اللغة"
    },
    "hero": {
      "eyebrow": "مساعدة مستقلة في قضايا الحماية والهجرة",
      "title": "أخبرنا ماذا حدث",
      "lead": "يساعدك AzylGo على فهم الرسالة والتحقق من الخطر ومعرفة الخطوة التالية.",
      "primary": "إنشاء حساب",
      "signals": [
        "رسالة",
        "موعد",
        "الخطوة التالية"
      ],
      "checking": "نراجع وضعك…"
    },
    "problems": {
      "title": "ماذا حدث؟",
      "aria": "مشكلات شائعة يساعد فيها AzylGo",
      "items": [
        "لم أستلم المال",
        "لدي رسالة ولا أفهمها",
        "تلقيت قرارًا سلبيًا",
        "أنا في الاحتجاز",
        "ليس لدي مكان أنام فيه",
        "لا أعرف ماذا أفعل بعد ذلك"
      ]
    },
    "journey": {
      "title": "كيف يساعد AzylGo",
      "aria": "الطريق من المشكلة إلى الإجراء التالي",
      "items": [
        "ماذا حدث",
        "الخطر",
        "الخطوة التالية",
        "وثيقة / شخص / تذكير"
      ]
    },
    "workspace": {
      "eyebrow": "بعد إنشاء الحساب",
      "title": "كل شيء في قضية واحدة",
      "lead": "الوثائق والمواعيد والمهام والوصول — معًا.",
      "items": [
        "الوثائق",
        "المواعيد",
        "المهام",
        "حالة القضية",
        "الشخص المساعد"
      ]
    },
    "trust": {
      "aria": "المبادئ الأساسية لـ AzylGo",
      "items": [
        "بلغتك",
        "بياناتك تحت سيطرتك",
        "AzylGo ليس جهة حكومية"
      ]
    },
    "professionals": {
      "eyebrow": "للمحامين والمؤسسات",
      "title": "يربط العميل القضية برمز. ويرى الفريق ما يجب فعله.",
      "lead": "رسائل أقل. مهام أوضح.",
      "stepsAria": "كيف يربط العميل قضيته بمحامٍ أو مؤسسة",
      "steps": [
        "رمز العميل",
        "القضية في لوحة التحكم",
        "المواعيد والوثائق",
        "تذكيرات تلقائية"
      ],
      "action": "إنشاء حساب مهني"
    },
    "finalCta": {
      "title": "فوضى أقل. خطوة تالية واحدة.",
      "primary": "إنشاء حساب"
    },
    "footer": {
      "independence": "مشروع مستقل. لسنا جهة حكومية ولا حرس الحدود.",
      "navigationAria": "التنقل في أسفل الصفحة",
      "privacy": "سياسة الخصوصية (باللغة البولندية)"
    }
  },
  "fa-AF": {
    "meta": {
      "title": "AzylGo — بی‌نظمی کمتر، یک گام بعدی",
      "description": "AzylGo به افراد در پولند کمک می‌کند نامه‌ها، خطرها، مهلت‌ها و گام بعدی را در موضوعات حمایت و مهاجرت بفهمند."
    },
    "navigation": {
      "brandAria": "صفحه اصلی AzylGo",
      "signIn": "ورود",
      "register": "ثبت‌نام",
      "languageLabel": "انتخاب زبان"
    },
    "hero": {
      "eyebrow": "کمک مستقل در موضوعات حمایت و مهاجرت",
      "title": "بگویید چه اتفاق افتاده است",
      "lead": "AzylGo کمک می‌کند نامه را بفهمید، خطر را بررسی کنید و گام بعدی را ببینید.",
      "primary": "ثبت‌نام",
      "signals": [
        "نامه",
        "مهلت",
        "گام بعدی"
      ],
      "checking": "وضعیت شما را بررسی می‌کنیم…"
    },
    "problems": {
      "title": "چه اتفاق افتاده است؟",
      "aria": "مشکلات رایجی که AzylGo در آن‌ها کمک می‌کند",
      "items": [
        "پول را دریافت نکرده‌ام",
        "نامه دارم و آن را نمی‌فهمم",
        "تصمیم منفی گرفته‌ام",
        "در بازداشت هستم",
        "جایی برای خواب ندارم",
        "نمی‌دانم بعد چه کنم"
      ]
    },
    "journey": {
      "title": "AzylGo چگونه کمک می‌کند",
      "aria": "راه از مشکل تا اقدام بعدی",
      "items": [
        "چه اتفاق افتاده",
        "خطر",
        "گام بعدی",
        "سند / شخص / یادآوری"
      ]
    },
    "workspace": {
      "eyebrow": "پس از ساخت حساب",
      "title": "همه‌چیز در یک پرونده",
      "lead": "اسناد، مهلت‌ها، وظایف و دسترسی — یک‌جا.",
      "items": [
        "اسناد",
        "مهلت‌ها",
        "وظایف",
        "وضعیت پرونده",
        "شخص کمک‌کننده"
      ]
    },
    "trust": {
      "aria": "اصول مهم AzylGo",
      "items": [
        "به زبان شما",
        "داده‌های شما زیر کنترل شما",
        "AzylGo اداره دولتی نیست"
      ]
    },
    "professionals": {
      "eyebrow": "برای وکلا و بنیادها",
      "title": "موکل پرونده را با کد وصل می‌کند. تیم می‌بیند چه کاری لازم است.",
      "lead": "پیام کمتر. وظیفه روشن‌تر.",
      "stepsAria": "چگونه موکل پرونده را به وکیل یا بنیاد وصل می‌کند",
      "steps": [
        "کد موکل",
        "پرونده در پنل",
        "مهلت‌ها و اسناد",
        "یادآوری‌های خودکار"
      ],
      "action": "ساخت حساب حرفه‌ای"
    },
    "finalCta": {
      "title": "بی‌نظمی کمتر. یک گام بعدی.",
      "primary": "ثبت‌نام"
    },
    "footer": {
      "independence": "پروژه مستقل. ما اداره دولتی یا گارد مرزی نیستیم.",
      "navigationAria": "راهنمای پایین صفحه",
      "privacy": "سیاست حریم خصوصی (به زبان پولندی)"
    }
  },
  "fa-IR": {
    "meta": {
      "title": "AzylGo — آشفتگی کمتر، یک قدم بعدی",
      "description": "AzylGo به افراد در لهستان کمک می‌کند نامه‌ها، خطرها، مهلت‌ها و قدم بعدی را در موضوعات حمایت و مهاجرت بفهمند."
    },
    "navigation": {
      "brandAria": "صفحه اصلی AzylGo",
      "signIn": "ورود",
      "register": "ثبت‌نام",
      "languageLabel": "انتخاب زبان"
    },
    "hero": {
      "eyebrow": "کمک مستقل در موضوعات حمایت و مهاجرت",
      "title": "بگویید چه اتفاقی افتاده است",
      "lead": "AzylGo کمک می‌کند نامه را بفهمید، خطر را بررسی کنید و قدم بعدی را ببینید.",
      "primary": "ثبت‌نام",
      "signals": [
        "نامه",
        "مهلت",
        "قدم بعدی"
      ],
      "checking": "وضعیت شما را بررسی می‌کنیم…"
    },
    "problems": {
      "title": "چه اتفاقی افتاده است؟",
      "aria": "مشکلات رایجی که AzylGo در آن‌ها کمک می‌کند",
      "items": [
        "پول را دریافت نکرده‌ام",
        "نامه دارم و آن را نمی‌فهمم",
        "تصمیم منفی گرفته‌ام",
        "در بازداشت هستم",
        "جایی برای خواب ندارم",
        "نمی‌دانم بعد چه کار کنم"
      ]
    },
    "journey": {
      "title": "AzylGo چگونه کمک می‌کند",
      "aria": "مسیر از مشکل تا اقدام بعدی",
      "items": [
        "چه اتفاقی افتاده",
        "خطر",
        "قدم بعدی",
        "مدرک / شخص / یادآوری"
      ]
    },
    "workspace": {
      "eyebrow": "پس از ساخت حساب",
      "title": "همه‌چیز در یک پرونده",
      "lead": "مدارک، مهلت‌ها، کارها و دسترسی — یک‌جا.",
      "items": [
        "مدارک",
        "مهلت‌ها",
        "کارها",
        "وضعیت پرونده",
        "فرد کمک‌کننده"
      ]
    },
    "trust": {
      "aria": "اصول اصلی AzylGo",
      "items": [
        "به زبان شما",
        "داده‌های شما تحت کنترل شما",
        "AzylGo نهاد دولتی نیست"
      ]
    },
    "professionals": {
      "eyebrow": "برای وکلا و مؤسسه‌ها",
      "title": "موکل پرونده را با کد متصل می‌کند. تیم می‌بیند چه کاری لازم است.",
      "lead": "پیام کمتر. کارهای روشن‌تر.",
      "stepsAria": "چگونه موکل پرونده را به وکیل یا مؤسسه متصل می‌کند",
      "steps": [
        "کد موکل",
        "پرونده در پنل",
        "مهلت‌ها و مدارک",
        "یادآوری‌های خودکار"
      ],
      "action": "ساخت حساب حرفه‌ای"
    },
    "finalCta": {
      "title": "آشفتگی کمتر. یک قدم بعدی.",
      "primary": "ثبت‌نام"
    },
    "footer": {
      "independence": "پروژه‌ای مستقل. ما نهاد دولتی یا مرزبانی نیستیم.",
      "navigationAria": "راهنمای پایین صفحه",
      "privacy": "سیاست حریم خصوصی (به زبان لهستانی)"
    }
  },
  "ps": {
    "meta": {
      "title": "AzylGo — لږ ګډوډي، یو بل ګام",
      "description": "AzylGo په پولنډ کې له خلکو سره مرسته کوي چې لیکونه، خطرونه، نېټې او د ساتنې او کډوالۍ په چارو کې بل ګام درک کړي."
    },
    "navigation": {
      "brandAria": "د AzylGo کورپاڼه",
      "signIn": "ننوتل",
      "register": "نوم‌لیکنه",
      "languageLabel": "ژبه وټاکئ"
    },
    "hero": {
      "eyebrow": "د ساتنې او کډوالۍ په چارو کې خپلواکه مرسته",
      "title": "ووایئ چې څه شوي دي",
      "lead": "AzylGo درسره مرسته کوي چې لیک درک کړئ، خطر وڅېړئ او بل ګام ووینئ.",
      "primary": "نوم‌لیکنه",
      "signals": [
        "لیک",
        "مهلت",
        "بل ګام"
      ],
      "checking": "ستاسو حالت څېړو…"
    },
    "problems": {
      "title": "څه شوي دي؟",
      "aria": "هغه عامې ستونزې چې AzylGo پکې مرسته کوي",
      "items": [
        "پیسې مې نه دي ترلاسه کړې",
        "لیک لرم او نه یې پوهېږم",
        "منفي پرېکړه مې ترلاسه کړې",
        "زه په توقیف کې یم",
        "د خوب ځای نه لرم",
        "نه پوهېږم چې وروسته څه وکړم"
      ]
    },
    "journey": {
      "title": "AzylGo څنګه مرسته کوي",
      "aria": "له ستونزې څخه تر بل اقدام پورې لاره",
      "items": [
        "څه شوي",
        "خطر",
        "بل ګام",
        "سند / کس / یادونه"
      ]
    },
    "workspace": {
      "eyebrow": "د حساب له جوړولو وروسته",
      "title": "هرڅه په یوه قضیه کې",
      "lead": "اسناد، مهلتونه، دندې او لاسرسی — یوځای.",
      "items": [
        "اسناد",
        "مهلتونه",
        "دندې",
        "د قضیې حالت",
        "مرسته کوونکی کس"
      ]
    },
    "trust": {
      "aria": "د AzylGo مهم اصول",
      "items": [
        "ستاسو په ژبه",
        "ستاسو معلومات ستاسو تر کنټرول لاندې",
        "AzylGo دولتي اداره نه ده"
      ]
    },
    "professionals": {
      "eyebrow": "د وکیلانو او بنسټونو لپاره",
      "title": "مراجع قضیه د کوډ له لارې نښلوي. ټیم ویني چې څه باید وشي.",
      "lead": "لږ پیغامونه. روښانه دندې.",
      "stepsAria": "مراجع څنګه قضیه له وکیل یا بنسټ سره نښلوي",
      "steps": [
        "د مراجع کوډ",
        "قضیه په پینل کې",
        "مهلتونه او اسناد",
        "اتومات یادونې"
      ],
      "action": "مسلکي حساب جوړ کړئ"
    },
    "finalCta": {
      "title": "لږ ګډوډي. یو بل ګام.",
      "primary": "نوم‌لیکنه"
    },
    "footer": {
      "independence": "خپلواکه پروژه. موږ دولتي اداره یا سرحدي ساتونکي نه یو.",
      "navigationAria": "د پاڼې لاندې لارښود",
      "privacy": "د محرمیت تګلاره (په پولنډي ژبه)"
    }
  },
  "ur": {
    "meta": {
      "title": "AzylGo — کم الجھن، ایک اگلا قدم",
      "description": "AzylGo پولینڈ میں لوگوں کو خطوط، خطرات، آخری تاریخیں اور تحفظ و ہجرت کے معاملات میں اگلا قدم سمجھنے میں مدد دیتا ہے۔"
    },
    "navigation": {
      "brandAria": "AzylGo کا مرکزی صفحہ",
      "signIn": "لاگ اِن",
      "register": "رجسٹر کریں",
      "languageLabel": "زبان منتخب کریں"
    },
    "hero": {
      "eyebrow": "تحفظ اور ہجرت کے معاملات میں آزاد مدد",
      "title": "بتائیں کیا ہوا",
      "lead": "AzylGo خط سمجھنے، خطرہ جانچنے اور اگلا قدم دیکھنے میں مدد دیتا ہے۔",
      "primary": "رجسٹر کریں",
      "signals": [
        "خط",
        "آخری تاریخ",
        "اگلا قدم"
      ],
      "checking": "ہم آپ کی صورتِ حال دیکھ رہے ہیں…"
    },
    "problems": {
      "title": "کیا ہوا؟",
      "aria": "عام مسائل جن میں AzylGo مدد کرتا ہے",
      "items": [
        "مجھے رقم نہیں ملی",
        "میرے پاس خط ہے اور میں اسے نہیں سمجھتا",
        "مجھے منفی فیصلہ ملا ہے",
        "میں حراست میں ہوں",
        "میرے پاس سونے کی جگہ نہیں",
        "مجھے نہیں معلوم آگے کیا کرنا ہے"
      ]
    },
    "journey": {
      "title": "AzylGo کیسے مدد کرتا ہے",
      "aria": "مسئلے سے اگلی کارروائی تک راستہ",
      "items": [
        "کیا ہوا",
        "خطرہ",
        "اگلا قدم",
        "دستاویز / شخص / یاد دہانی"
      ]
    },
    "workspace": {
      "eyebrow": "اکاؤنٹ بنانے کے بعد",
      "title": "سب کچھ ایک معاملے میں",
      "lead": "دستاویزات، آخری تاریخیں، کام اور رسائی — ایک جگہ۔",
      "items": [
        "دستاویزات",
        "آخری تاریخیں",
        "کام",
        "معاملے کی حالت",
        "مدد کرنے والا شخص"
      ]
    },
    "trust": {
      "aria": "AzylGo کے بنیادی اصول",
      "items": [
        "آپ کی زبان میں",
        "آپ کا ڈیٹا آپ کے اختیار میں",
        "AzylGo سرکاری ادارہ نہیں"
      ]
    },
    "professionals": {
      "eyebrow": "وکیلوں اور فاؤنڈیشنز کے لیے",
      "title": "موکل کوڈ کے ذریعے معاملہ جوڑتا ہے۔ ٹیم دیکھتی ہے کیا کرنا ہے۔",
      "lead": "کم پیغامات۔ زیادہ واضح کام۔",
      "stepsAria": "موکل معاملہ وکیل یا فاؤنڈیشن سے کیسے جوڑتا ہے",
      "steps": [
        "موکل کا کوڈ",
        "پینل میں معاملہ",
        "آخری تاریخیں اور دستاویزات",
        "خودکار یاد دہانیاں"
      ],
      "action": "پیشہ ورانہ اکاؤنٹ بنائیں"
    },
    "finalCta": {
      "title": "کم الجھن۔ ایک اگلا قدم۔",
      "primary": "رجسٹر کریں"
    },
    "footer": {
      "independence": "آزاد منصوبہ۔ ہم سرکاری ادارہ یا بارڈر گارڈ نہیں ہیں۔",
      "navigationAria": "صفحے کے آخر کی نیویگیشن",
      "privacy": "رازداری کی پالیسی (پولش زبان میں)"
    }
  },
  "so": {
    "meta": {
      "title": "AzylGo — jahawareer yar, hal tallaabo oo xigta",
      "description": "AzylGo wuxuu dadka jooga Poland ka caawiyaa fahamka waraaqaha, khataraha, waqtiyada kama dambaysta ah iyo tallaabada xigta ee arrimaha ilaalinta iyo socdaalka."
    },
    "navigation": {
      "brandAria": "Bogga hore ee AzylGo",
      "signIn": "Gal",
      "register": "Isdiiwaangeli",
      "languageLabel": "Dooro luqadda"
    },
    "hero": {
      "eyebrow": "CAAWIN MADAXBANNAAN OO ARRIMAHA ILAALINTA IYO SOCDAALKA AH",
      "title": "Noo sheeg waxa dhacay",
      "lead": "AzylGo wuxuu kaa caawiyaa inaad fahanto warqad, hubiso khatarta oo aad aragto tallaabada xigta.",
      "primary": "Isdiiwaangeli",
      "signals": [
        "Warqad",
        "Waqti kama dambays ah",
        "Tallaabada xigta"
      ],
      "checking": "Waxaan hubinaynaa xaaladdaada…"
    },
    "problems": {
      "title": "Maxaa dhacay?",
      "aria": "Dhibaatooyinka caanka ah ee AzylGo ka caawiyo",
      "items": [
        "Lacagtii ma helin",
        "Warqad ayaan hayaa mana fahmin",
        "Go’aan diidmo ah ayaan helay",
        "Xabsi hayn ayaan ku jiraa",
        "Meel aan seexdo ma haysto",
        "Ma garanayo waxa xiga ee aan sameeyo"
      ]
    },
    "journey": {
      "title": "Sida AzylGo kuu caawiyo",
      "aria": "Jidka dhibaatada ilaa tallaabada xigta",
      "items": [
        "Waxa dhacay",
        "Khatar",
        "Tallaabada xigta",
        "Dukumenti / qof / xusuusin"
      ]
    },
    "workspace": {
      "eyebrow": "KA DIB MARKA AKOON LA SAMEEYO",
      "title": "Wax walba hal kiis",
      "lead": "Dukumentiyada, waqtiyada, hawlaha iyo gelitaanka — wadajir.",
      "items": [
        "Dukumentiyo",
        "Waqtiyo kama dambays ah",
        "Hawlo",
        "Xaaladda kiiska",
        "Qofka ku caawinaya"
      ]
    },
    "trust": {
      "aria": "Mabaadi’da ugu muhiimsan ee AzylGo",
      "items": [
        "Luqaddaada",
        "Xogtaada adigaa maamula",
        "AzylGo ma aha hay’ad dowladeed"
      ]
    },
    "professionals": {
      "eyebrow": "QAREENNADA IYO HAY’ADAHA",
      "title": "Macmiilku kiiska wuxuu ku xiraa kood. Kooxdu waxay aragtaa waxa la qabanayo.",
      "lead": "Farriimo yar. Hawlo cad.",
      "stepsAria": "Sida macmiilku kiis ula xiro qareen ama hay’ad",
      "steps": [
        "Koodka macmiilka",
        "Kiiska guddiga",
        "Waqtiyada iyo dukumentiyada",
        "Xusuusinno otomaatig ah"
      ],
      "action": "Samee akoon xirfadeed"
    },
    "finalCta": {
      "title": "Jahawareer yar. Hal tallaabo oo xigta.",
      "primary": "Isdiiwaangeli"
    },
    "footer": {
      "independence": "Mashruuc madax-bannaan. Ma nihin hay’ad dowladeed ama Ilaalada Xadka.",
      "navigationAria": "Hagidda hoose ee bogga",
      "privacy": "Siyaasadda asturnaanta (af Polish)"
    }
  },
  "am": {
    "meta": {
      "title": "AzylGo — ያነሰ ውዥንብር፣ አንድ ቀጣይ እርምጃ",
      "description": "AzylGo በፖላንድ ያሉ ሰዎች ደብዳቤዎችን፣ አደጋዎችን፣ የጊዜ ገደቦችን እና በጥበቃና ፍልሰት ጉዳዮች ውስጥ ቀጣዩን እርምጃ እንዲረዱ ይረዳል።"
    },
    "navigation": {
      "brandAria": "የAzylGo መነሻ ገጽ",
      "signIn": "ግባ",
      "register": "ይመዝገቡ",
      "languageLabel": "ቋንቋ ምረጥ"
    },
    "hero": {
      "eyebrow": "በጥበቃና ፍልሰት ጉዳዮች ላይ ገለልተኛ እርዳታ",
      "title": "ምን እንደተፈጠረ ይንገሩን",
      "lead": "AzylGo ደብዳቤን እንዲረዱ፣ አደጋን እንዲያረጋግጡ እና ቀጣዩን እርምጃ እንዲያዩ ይረዳል።",
      "primary": "ይመዝገቡ",
      "signals": [
        "ደብዳቤ",
        "የጊዜ ገደብ",
        "ቀጣይ እርምጃ"
      ],
      "checking": "ሁኔታዎን እየመረመርን ነው…"
    },
    "problems": {
      "title": "ምን ተፈጠረ?",
      "aria": "AzylGo የሚረዳባቸው የተለመዱ ችግሮች",
      "items": [
        "ገንዘቡን አልተቀበልኩም",
        "ደብዳቤ አለኝ ግን አልገባኝም",
        "አሉታዊ ውሳኔ ተቀብያለሁ",
        "በእስር ማዕከል ውስጥ ነኝ",
        "የምተኛበት ቦታ የለኝም",
        "ቀጥሎ ምን ማድረግ እንዳለብኝ አላውቅም"
      ]
    },
    "journey": {
      "title": "AzylGo እንዴት ይረዳል",
      "aria": "ከችግሩ ወደ ቀጣዩ እርምጃ የሚወስድ መንገድ",
      "items": [
        "ምን ተፈጠረ",
        "አደጋ",
        "ቀጣይ እርምጃ",
        "ሰነድ / ሰው / ማስታወሻ"
      ]
    },
    "workspace": {
      "eyebrow": "መለያ ከተፈጠረ በኋላ",
      "title": "ሁሉም ነገር በአንድ ጉዳይ",
      "lead": "ሰነዶች፣ የጊዜ ገደቦች፣ ተግባራት እና መዳረሻ — አንድ ላይ።",
      "items": [
        "ሰነዶች",
        "የጊዜ ገደቦች",
        "ተግባራት",
        "የጉዳዩ ሁኔታ",
        "የሚረዳ ሰው"
      ]
    },
    "trust": {
      "aria": "የAzylGo ዋና መርሆች",
      "items": [
        "በእርስዎ ቋንቋ",
        "ውሂብዎ በእርስዎ ቁጥጥር",
        "AzylGo የመንግሥት ባለሥልጣን አይደለም"
      ]
    },
    "professionals": {
      "eyebrow": "ለጠበቆች እና ድርጅቶች",
      "title": "ደንበኛው ጉዳዩን በኮድ ያገናኛል። ቡድኑ ምን መሥራት እንዳለበት ያያል።",
      "lead": "ያነሱ መልዕክቶች። ግልጽ ተግባራት።",
      "stepsAria": "ደንበኛ ጉዳዩን ከጠበቃ ወይም ድርጅት ጋር እንዴት እንደሚያገናኝ",
      "steps": [
        "የደንበኛ ኮድ",
        "ጉዳዩ በፓነል",
        "የጊዜ ገደቦች እና ሰነዶች",
        "ራስ-ሰር ማስታወሻዎች"
      ],
      "action": "የሙያ መለያ ፍጠር"
    },
    "finalCta": {
      "title": "ያነሰ ውዥንብር። አንድ ቀጣይ እርምጃ።",
      "primary": "ይመዝገቡ"
    },
    "footer": {
      "independence": "ገለልተኛ ፕሮጀክት። የመንግሥት ቢሮ ወይም የድንበር ጥበቃ አይደለንም።",
      "navigationAria": "የገጹ ግርጌ አሰሳ",
      "privacy": "የግላዊነት ፖሊሲ (በፖላንድኛ)"
    }
  }
};

export function landingR4Messages(locale: AzylGoLocale) {
  return messagesWithEnglishFallback(landingR4LocaleRegistry, locale);
}
