import type { V118Locale } from "../../lib/v118-locale";
import {
  v118OnboardingMessages,
  type V118OnboardingMessages,
} from "./v118-onboarding-locales";

const draftStatusCopy: Record<V118Locale, {
  loadingDraft: string;
  draftRestored: string;
}> = {
  pl: {
    loadingDraft: "Wczytujemy zapisane odpowiedzi…",
    draftRestored: "Przywrócono zapisane odpowiedzi.",
  },
  ru: {
    loadingDraft: "Загружаем сохранённые ответы…",
    draftRestored: "Сохранённые ответы восстановлены.",
  },
  uk: {
    loadingDraft: "Завантажуємо збережені відповіді…",
    draftRestored: "Збережені відповіді відновлено.",
  },
  ar: {
    loadingDraft: "جارٍ تحميل الإجابات المحفوظة…",
    draftRestored: "تمت استعادة الإجابات المحفوظة.",
  },
  fa: {
    loadingDraft: "پاسخ‌های ذخیره‌شده در حال بارگذاری است…",
    draftRestored: "پاسخ‌های ذخیره‌شده بازیابی شد.",
  },
  ps: {
    loadingDraft: "خوندي شوي ځوابونه پورته کېږي…",
    draftRestored: "خوندي شوي ځوابونه بېرته راوګرځول شول.",
  },
  ur: {
    loadingDraft: "محفوظ جوابات لوڈ ہو رہے ہیں…",
    draftRestored: "محفوظ جوابات بحال ہو گئے۔",
  },
};

function benefitApplicationOptions(messages: V118OnboardingMessages) {
  return {
    submitted: messages.steps.benefitApplication.options.applied,
    not_submitted: messages.steps.benefitApplication.options.not_applied,
    unknown: messages.steps.benefitApplication.options.unknown,
  };
}

function benefitPaymentOptions(messages: V118OnboardingMessages) {
  return {
    receiving_now: messages.steps.benefitPayment.options.receiving,
    received_before: messages.steps.benefitPayment.options.received_before,
    never_received: messages.steps.benefitPayment.options.never_paid,
    stopped: messages.steps.benefitPayment.options.stopped,
    unknown: messages.steps.benefitPayment.options.unknown,
  };
}

function legalRiskOptions(messages: V118OnboardingMessages) {
  return {
    removal_or_transfer_soon: messages.steps.urgent.options.removal_or_transfer_soon,
    deadline_or_letter: messages.steps.urgent.options.deadline_or_letter,
    documents_taken: messages.steps.urgent.options.documents_taken,
  };
}

export function v118OnboardingRuntimeMessages(locale: V118Locale) {
  const messages = v118OnboardingMessages(locale);
  return {
    ...messages,
    ...draftStatusCopy[locale],
    steps: {
      ...messages.steps,
      urgent: {
        ...messages.steps.urgent,
        options: legalRiskOptions(messages),
      },
    },
    draftBenefit: {
      application: {
        title: messages.steps.benefitApplication.title,
        lead: messages.steps.benefitApplication.lead,
        options: benefitApplicationOptions(messages),
      },
      payment: {
        title: messages.steps.benefitPayment.title,
        lead: messages.steps.benefitPayment.lead,
        options: benefitPaymentOptions(messages),
      },
      household: messages.steps.benefitHousehold,
      lastPayment: messages.steps.benefitLastPayment,
      addressChanged: messages.steps.benefitAddressChanged,
      addressNotified: messages.steps.benefitAddressNotified,
    },
  };
}

export type V118OnboardingRuntimeMessages = ReturnType<typeof v118OnboardingRuntimeMessages>;
