"use client";

import { v127LegalWorkspacePl } from "../../content/v127-legal-workspace-pl";

export default function PrintButton() {
  return <button type="button" lang={v127LegalWorkspacePl.locale.htmlLang} onClick={() => window.print()}>{v127LegalWorkspacePl.print.printOrSave}</button>;
}
