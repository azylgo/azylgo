"use client";

import Link from "next/link";
import { useState } from "react";
import type { AzylGoLocale } from "../../lib/azylgo-locale";
import styles from "./SelfAccountActions.module.css";
import SelfAccountActionsDeletion from "./SelfAccountActionsDeletion";

type Messages = {
  account: string;
  signOut: string;
  signingOut: string;
  privacy: string;
  deleteAccount: string;
};

const messages: Record<AzylGoLocale, Messages> = {
  "en": {
    "account": "Account",
    "signOut": "Sign out",
    "signingOut": "Signing out",
    "privacy": "Privacy (in Polish)",
    "deleteAccount": "Delete account",
  },
  "pl": {
    "account": "Konto",
    "signOut": "Wyloguj si\u0119",
    "signingOut": "Wylogowywanie",
    "privacy": "Prywatno\u015b\u0107",
    "deleteAccount": "Usu\u0144 konto",
  },
  "uk": {
    "account": "\u0410\u043a\u0430\u0443\u043d\u0442",
    "signOut": "\u0412\u0438\u0439\u0442\u0438",
    "signingOut": "\u0412\u0438\u0445\u0456\u0434",
    "privacy": "Політика конфіденційності (польською)",
    "deleteAccount": "\u0412\u0438\u0434\u0430\u043b\u0438\u0442\u0438 \u0430\u043a\u0430\u0443\u043d\u0442",
  },
  "ru": {
    "account": "\u0410\u043a\u043a\u0430\u0443\u043d\u0442",
    "signOut": "\u0412\u044b\u0439\u0442\u0438",
    "signingOut": "\u0412\u044b\u0445\u043e\u0434",
    "privacy": "Политика конфиденциальности (на польском)",
    "deleteAccount": "\u0423\u0434\u0430\u043b\u0438\u0442\u044c \u0430\u043a\u043a\u0430\u0443\u043d\u0442",
  },
  "be": {
    "account": "\u0410\u043a\u0430\u045e\u043d\u0442",
    "signOut": "\u0412\u044b\u0439\u0441\u0446\u0456",
    "signingOut": "\u0412\u044b\u0445\u0430\u0434",
    "privacy": "Палітыка прыватнасці (па-польску)",
    "deleteAccount": "\u0412\u044b\u0434\u0430\u043b\u0456\u0446\u044c \u0430\u043a\u0430\u045e\u043d\u0442",
  },
  "fr": {
    "account": "Compte",
    "signOut": "Se d\u00e9connecter",
    "signingOut": "D\u00e9connexion",
    "privacy": "Politique de confidentialité (en polonais)",
    "deleteAccount": "Supprimer le compte",
  },
  "ar": {
    "account": "\u0627\u0644\u062d\u0633\u0627\u0628",
    "signOut": "\u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062e\u0631\u0648\u062c",
    "signingOut": "\u062c\u0627\u0631\u064a \u062a\u0633\u062c\u064a\u0644 \u0627\u0644\u062e\u0631\u0648\u062c",
    "privacy": "سياسة الخصوصية (باللغة البولندية)",
    "deleteAccount": "\u062d\u0630\u0641 \u0627\u0644\u062d\u0633\u0627\u0628",
  },
  "fa-AF": {
    "account": "\u062d\u0633\u0627\u0628",
    "signOut": "\u062e\u0631\u0648\u062c",
    "signingOut": "\u062f\u0631 \u062d\u0627\u0644 \u062e\u0631\u0648\u062c",
    "privacy": "سیاست حریم خصوصی (به زبان پولندی)",
    "deleteAccount": "\u062d\u0630\u0641 \u062d\u0633\u0627\u0628",
  },
  "fa-IR": {
    "account": "\u062d\u0633\u0627\u0628",
    "signOut": "\u062e\u0631\u0648\u062c",
    "signingOut": "\u062f\u0631 \u062d\u0627\u0644 \u062e\u0631\u0648\u062c",
    "privacy": "سیاست حریم خصوصی (به زبان لهستانی)",
    "deleteAccount": "\u062d\u0630\u0641 \u062d\u0633\u0627\u0628",
  },
  "ps": {
    "account": "\u062d\u0633\u0627\u0628",
    "signOut": "\u0648\u062a\u0644",
    "signingOut": "\u062f \u0648\u062a\u0644\u0648 \u067e\u0647 \u062d\u0627\u0644 \u06a9\u06d0",
    "privacy": "د محرمیت تګلاره (په پولنډي ژبه)",
    "deleteAccount": "\u062d\u0633\u0627\u0628 \u0693\u0646\u06ab\u0648\u0644",
  },
  "ur": {
    "account": "\u0627\u06a9\u0627\u0624\u0646\u0679",
    "signOut": "\u0633\u0627\u0626\u0646 \u0622\u0624\u0679",
    "signingOut": "\u0633\u0627\u0626\u0646 \u0622\u0624\u0679 \u06c1\u0648 \u0631\u06c1\u0627 \u06c1\u06d2",
    "privacy": "رازداری کی پالیسی (پولش زبان میں)",
    "deleteAccount": "\u0627\u06a9\u0627\u0624\u0646\u0679 \u062d\u0630\u0641 \u06a9\u0631\u06cc\u06ba",
  },
  "so": {
    "account": "Akoon",
    "signOut": "Ka bax",
    "signingOut": "Waa laga baxayaa",
    "privacy": "Siyaasadda asturnaanta (af Polish)",
    "deleteAccount": "Tirtir akoonka",
  },
  "am": {
    "account": "\u1218\u1208\u12eb",
    "signOut": "\u12cd\u1323",
    "signingOut": "\u1260\u1218\u12cd\u1323\u1275 \u120b\u12ed",
    "privacy": "የግላዊነት ፖሊሲ (በፖላንድኛ)",
    "deleteAccount": "\u1218\u1208\u12eb\u12cd\u1295 \u1230\u122d\u12dd",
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
        <Link className={styles.status} href="/polityka-prywatnosci" hrefLang="pl">
          <strong>{copy.privacy}</strong>
          <span aria-hidden="true">→</span>
        </Link>
        <SelfAccountActionsDeletion locale={locale} label={copy.deleteAccount} />
        <button type="button" disabled={busy} onClick={() => void signOut()}>
          {busy ? copy.signingOut : copy.signOut}
        </button>
      </div>
    </details>
  );
}
