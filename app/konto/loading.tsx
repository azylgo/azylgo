"use client";

import { cabinetMessages } from "../../shared/i18n/cabinet";
import { useCabinetLocale } from "../../shared/ui/CabinetLocaleContext";
import { CabinetLoading } from "../../shared/ui/CabinetState";

export default function AccountLoading() {
  return <CabinetLoading copy={cabinetMessages(useCabinetLocale()).common} />;
}
