"use client";

import { useState } from "react";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import styles from "./SelfAccountActions.module.css";
import SelfAccountActionsDeletion from "./SelfAccountActionsDeletion";

type Messages = {
  account: string;
  signOut: string;
  signingOut: string;
  privacy: string;
  privacyUnavailable: string;
  deleteAccount: string;
  deleteUnavailable: string;
};

const messages: Record<AzylGoLocale, Messages> = {
  "en": {
    "account": "Account",
    "signOut": "Sign out",
    "signingOut": "Signing out",
    "privacy": "Privacy",
    "privacyUnavailable": "The privacy information page is not available yet.",
    "deleteAccount": "Delete account",
    "deleteUnavailable": "Account deletion is not available yet."
  },
  "pl": {
    "account": "Konto",
    "signOut": "Wyloguj si\u0119",
    "signingOut": "Wylogowywanie",
    "privacy": "Prywatno\u015b\u0107",
    "privacyUnavailable": "Strona informacji o prywatno\u015bci nie jest jeszcze dost\u0119pna.",
    "deleteAccount": "Usu\u0144 konto",
    "deleteUnavailable": "Usuwanie konta nie jest jeszcze dost\u0119pne."
  },
  "uk": {
    "account": "\u0410\u043a\u0430\u0443\u043d\u0442",
    "signOut": "\u0412\u0438\u0439\u0442\u0438",
    "signingOut": "\u0412\u0438\u0445\u0456\u0434",
    "privacy": "\u041a\u043e\u043d\u0444\u0456\u0434\u0435\u043d\u0446\u0456\u0439\u043d\u0456\u0441\u0442\u044c",
    "privacyUnavailable": "\u0421\u0442\u043e\u0440\u0456\u043d\u043a\u0430 \u0456\u043d\u0444\u043e\u0440\u043c\u0430\u0446\u0456\u0457 \u043f\u0440\u043e \u043a\u043e\u043d\u0444\u0456\u0434\u0435\u043d\u0446\u0456\u0439\u043d\u0456\u0441\u0442\u044c \u0449\u0435 \u043d\u0435\u0434\u043e\u0441\u0442\u0443\u043f\u043d\u0430.",
    "deleteAccount": "\u0412\u0438\u0434\u0430\u043b\u0438\u0442\u0438 \u0430\u043a\u0430\u0443\u043d\u0442",
    "deleteUnavailable": "\u0412\u0438\u0434\u0430\u043b\u0435\u043d\u043d\u044f \u0430\u043a\u0430\u0443\u043d\u0442\u0430 \u0449\u0435 \u043d\u0435\u0434\u043e\u0441\u0442\u0443\u043f\u043d\u0435."
  },
  "ru": {
    "account": "\u0410\u043a\u043a\u0430\u0443\u043d\u0442",
    "signOut": "\u0412\u044b\u0439\u0442\u0438",
    "signingOut": "\u0412\u044b\u0445\u043e\u0434",
    "privacy": "\u041a\u043e\u043d\u0444\u0438\u0434\u0435\u043d\u0446\u0438\u0430\u043b\u044c\u043d\u043e\u0441\u0442\u044c",
    "privacyUnavailable": "\u0421\u0442\u0440\u0430\u043d\u0438\u0446\u0430 \u0441 \u0438\u043d\u0444\u043e\u0440\u043c\u0430\u0446\u0438\u0435\u0439 \u043e \u043a\u043e\u043d\u0444\u0438\u0434\u0435\u043d\u0446\u0438\u0430\u043b\u044c\u043d\u043e\u0441\u0442\u0438 \u043f\u043e\u043a\u0430 \u043d\u0435\u0434\u043e\u0441\u0442\u0443\u043f\u043d\u0430.",
    "deleteAccount": "\u0423\u0434\u0430\u043b\u0438\u0442\u044c \u0430\u043a\u043a\u0430\u0443\u043d\u0442",
    "deleteUnavailable": "\u0423\u0434\u0430\u043b\u0435\u043d\u0438\u0435 \u0430\u043a\u043a\u0430\u0443\u043d\u0442\u0430 \u043f\u043e\u043a\u0430 \u043d\u0435\u0434\u043e\u0441\u0442\u0443\u043f\u043d\u043e."
  },
  "be": {
    "account": "\u0410\u043a\u0430\u045e\u043d\u0442",
    "signOut": "\u0412\u044b\u0439\u0441\u0446\u0456",
    "signingOut": "\u0412\u044b\u0445\u0430\u0434",
    "privacy": "\u041f\u0440\u044b\u0432\u0430\u0442\u043d\u0430\u0441\u0446\u044c",
    "privacyUnavailable": "\u0421\u0442\u0430\u0440\u043e\u043d\u043a\u0430 \u0437 \u0456\u043d\u0444\u0430\u0440\u043c\u0430\u0446\u044b\u044f\u0439 \u043f\u0440\u0430 \u043f\u0440\u044b\u0432\u0430\u0442\u043d\u0430\u0441\u0446\u044c \u043f\u0430\u043a\u0443\u043b\u044c \u043d\u0435\u0434\u0430\u0441\u0442\u0443\u043f\u043d\u0430\u044f.",
    "deleteAccount": "\u0412\u044b\u0434\u0430\u043b\u0456\u0446\u044c \u0430\u043a\u0430\u045e\u043d\u0442",
    "deleteUnavailable": "\u0412\u044b\u0434\u0430\u043b\u0435\u043d\u043d\u0435 \u0430\u043a\u0430\u045e\u043d\u0442\u0430 \u043f\u0430\u043a\u0443\u043b\u044c \u043d\u0435\u0434\u0430\u0441\u0442\u0443\u043f\u043d\u0430\u0435."
  },
  "fr": {
    "account": "Compte",
    "signOut": "Se d\u00e9connecter",
    "signingOut": "D\u00e9connexion",
    "privacy": "Confidentialit\u00e9",
    "privacyUnavailable": "La page d'information sur la confidentialit\u00e9 n'est pas encore disponible.",
    "deleteAccount": "Supprimer le compte",
    "deleteUnavailable": "La suppression du compte n'est pas encore disponible."
  },
  "ar": {
    "account": "\u0627\u0644\u062d\u0633\u0627\u0628",
    "signOut": "\u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062e\u0631\u0648\u062c",
    "signingOut": "\u062c\u0627\u0631\u064a \u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062e\u0631\u0648\u062c",
    "privacy": "\u0627\u0644\u062e\u0635\u0648\u0635\u064a\u0629",
    "privacyUnavailable": "\u0635\u0641\u062d\u0629 \u0645\u0639\u0644\u0648\u0645\u0627\u062a \u0627\u0644\u062e\u0635\u0648\u0635\u064a\u0629 \u063a\u064a\u0631 \u0645\u062a\u0627\u062d\u0629 \u0628\u0639\u062f.",
    "deleteAccount": "\u062d\u0630\u0641 \u0627\u0644\u062d\u0633\u0627\u0628",
    "deleteUnavailable": "\u062d\u0630\u0641 \u0627\u0644\u062d\u0633\u0627\u0628 \u063a\u064a\u0631 \u0645\u062a\u0627\u062d \u0628\u0639\u062f."
  },
  "fa-AF": {
    "account": "\u062d\u0633\u0627\u0628",
    "signOut": "\u062e\u0631\u0648\u062c",
    "signingOut": "\u062f\u0631 \u062d\u0627\u0644 \u062e\u0631\u0648\u062c",
    "privacy": "\u062d\u0631\u06cc\u0645 \u062e\u0635\u0648\u0635\u06cc",
    "privacyUnavailable": "\u0635\u0641\u062d\u0647 \u0645\u0639\u0644\u0648\u0645\u0627\u062a \u062d\u0631\u06cc\u0645 \u062e\u0635\u0648\u0635\u06cc \u0647\u0646\u0648\u0632 \u062f\u0631 \u062f\u0633\u062a\u0631\u0633 \u0646\u06cc\u0633\u062a.",
    "deleteAccount": "\u062d\u0630\u0641 \u062d\u0633\u0627\u0628",
    "deleteUnavailable": "\u062d\u0630\u0641 \u062d\u0633\u0627\u0628 \u0647\u0646\u0648\u0632 \u062f\u0631 \u062f\u0633\u062a\u0631\u0633 \u0646\u06cc\u0633\u062a."
  },
  "fa-IR": {
    "account": "\u062d\u0633\u0627\u0628",
    "signOut": "\u062e\u0631\u0648\u062c",
    "signingOut": "\u062f\u0631 \u062d\u0627\u0644 \u062e\u0631\u0648\u062c",
    "privacy": "\u062d\u0631\u06cc\u0645 \u062e\u0635\u0648\u0635\u06cc",
    "privacyUnavailable": "\u0635\u0641\u062d\u0647 \u0627\u0637\u0644\u0627\u0639\u0627\u062a \u062d\u0631\u06cc\u0645 \u062e\u0635\u0648\u0635\u06cc \u0647\u0646\u0648\u0632 \u062f\u0631 \u062f\u0633\u062a\u0631\u0633 \u0646\u06cc\u0633\u062a.",
    "deleteAccount": "\u062d\u0630\u0641 \u062d\u0633\u0627\u0628",
    "deleteUnavailable": "\u062d\u0630\u0641 \u062d\u0633\u0627\u0628 \u0647\u0646\u0648\u0632 \u062f\u0631 \u062f\u0633\u062a\u0631\u0633 \u0646\u06cc\u0633\u062a."
  },
  "ps": {
    "account": "\u062d\u0633\u0627\u0628",
    "signOut": "\u0648\u062a\u0644",
    "signingOut": "\u062f \u0648\u062a\u0644\u0648 \u067e\u0647 \u062d\u0627\u0644 \u06a9\u06d0",
    "privacy": "\u0645\u062d\u0631\u0645\u06cc\u062a",
    "privacyUnavailable": "\u062f \u0645\u062d\u0631\u0645\u06cc\u062a \u062f \u0645\u0639\u0644\u0648\u0645\u0627\u062a\u0648 \u067e\u0627\u06bc\u0647 \u0644\u0627 \u0646\u0647 \u062f\u0647 \u0686\u0645\u062a\u0648.",
    "deleteAccount": "\u062d\u0633\u0627\u0628 \u0693\u0646\u06ab\u0648\u0644",
    "deleteUnavailable": "\u062f \u062d\u0633\u0627\u0628 \u0693\u0646\u06ab\u0648\u0644 \u0644\u0627 \u0646\u0647 \u062f\u064a \u0686\u0645\u062a\u0648."
  },
  "ur": {
    "account": "\u0627\u06a9\u0627\u0624\u0646\u0679",
    "signOut": "\u0633\u0627\u0626\u0646 \u0622\u0624\u0679",
    "signingOut": "\u0633\u0627\u0626\u0646 \u0622\u0624\u0679 \u06c1\u0648 \u0631\u06c1\u0627 \u06c1\u06d2",
    "privacy": "\u0631\u0627\u0632\u062f\u0627\u0631\u06cc",
    "privacyUnavailable": "\u0631\u0627\u0632\u062f\u0627\u0631\u06cc \u06a9\u06cc \u0645\u0639\u0644\u0648\u0645\u0627\u062a \u06a9\u0627 \u0635\u0641\u062d\u06c1 \u0627\u0628\u06be\u06cc \u062f\u0633\u062a\u06cc\u0627\u0628 \u0646\u06c1\u06cc\u06ba\u06d4",
    "deleteAccount": "\u0627\u06a9\u0627\u0624\u0646\u0679 \u062d\u0630\u0641 \u06a9\u0631\u06cc\u06ba",
    "deleteUnavailable": "\u0627\u06a9\u0627\u0624\u0646\u0679 \u062d\u0630\u0641 \u06a9\u0631\u0646\u0627 \u0627\u0628\u06be\u06cc \u062f\u0633\u062a\u06cc\u0627\u0628 \u0646\u06c1\u06cc\u06ba\u06d4"
  },
  "so": {
    "account": "Akoon",
    "signOut": "Ka bax",
    "signingOut": "Waa laga baxayaa",
    "privacy": "Asturnaanta",
    "privacyUnavailable": "Bogga macluumaadka asturnaanta weli lama heli karo.",
    "deleteAccount": "Tirtir akoonka",
    "deleteUnavailable": "Tirtiridda akoonka weli lama heli karo."
  },
  "am": {
    "account": "\u1218\u1208\u12eb",
    "signOut": "\u12cd\u1323",
    "signingOut": "\u1260\u1218\u12cd\u1323\u1275 \u120b\u12ed",
    "privacy": "\u130d\u120b\u12ca\u1290\u1275",
    "privacyUnavailable": "\u12e8\u130d\u120b\u12ca\u1290\u1275 \u1218\u1228\u1303 \u1308\u133d \u1308\u1293 \u12a0\u12ed\u1308\u129d\u121d\u1362",
    "deleteAccount": "\u1218\u1208\u12eb\u12cd\u1295 \u1230\u122d\u12dd",
    "deleteUnavailable": "\u1218\u1208\u12eb \u1218\u1230\u1228\u12dd \u1308\u1293 \u12a0\u12ed\u1308\u129d\u121d\u1362"
  }
};

export default function SelfAccountActions({ locale }: { locale: AzylGoLocale }) {
  const copy = messages[locale];
  const [busy, setBusy] = useState(false);

  async function signOut() {
    if (busy) return;
    setBusy(true);
    try {
      await fetch("/api/auth/sign-out", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
      });
    } finally {
      window.location.assign("/?pickLanguage=1");
    }
  }

  return (
    <details className={styles.menu}>
      <summary>{copy.account}</summary>
      <div className={styles.panel}>
        <div className={styles.status}>
          <strong>{copy.privacy}</strong>
          <span>{copy.privacyUnavailable}</span>
        </div>
        <SelfAccountActionsDeletion locale={locale} label={copy.deleteAccount} />
        <button type="button" disabled={busy} onClick={() => void signOut()}>
          {busy ? copy.signingOut : copy.signOut}
        </button>
      </div>
    </details>
  );
}
