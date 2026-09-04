"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { AzylGoLocale } from "../../lib/azylgo-locale";

const CabinetLocaleContext = createContext<AzylGoLocale>("en");

export function CabinetLocaleProvider({ locale, children }: { locale: AzylGoLocale; children: ReactNode }) {
  return <CabinetLocaleContext.Provider value={locale}>{children}</CabinetLocaleContext.Provider>;
}

export function useCabinetLocale() {
  return useContext(CabinetLocaleContext);
}
