"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { getLegacyWorkspaceMessages } from "../content";

type ModuleType = "payments" | "negative_decision" | "detention" | "complex" | "correspondence";

const c = getLegacyWorkspaceMessages().caseWorkspace;

export default function SaveCaseResult({
  moduleType,
  title,
  summary,
  result,
}: {
  moduleType: ModuleType;
  title: string;
  summary: string;
  result: Record<string, unknown>;
}) {
  const searchParams = useSearchParams();
  const caseId = searchParams.get("caseId") ?? "";
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [error, setError] = useState("");

  if (!/^[a-zA-Z0-9-]{8,64}$/.test(caseId)) return null;

  async function save() {
    setState("saving");
    setError("");
    try {
      const completeResult = JSON.stringify(result);
      const resultJson = completeResult.length <= 11_000
        ? completeResult
        : JSON.stringify({ summary, truncated: true });
      const response = await fetch("/api/portal/case", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "save_module_result", caseId, moduleType, title, summary, resultJson }),
      });
      const data = await response.json() as { error?: string };
      if (!response.ok) throw new Error(data.error || c.saveResultError);
      setState("saved");
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : c.saveResultError);
      setState("error");
    }
  }

  return (
    <section className="case-save-result no-print" aria-live="polite">
      <div>
        <strong>{c.saveResultTitle}</strong>
        <p>{state === "saved" ? c.saveResultDone : c.saveResultLead}</p>
        {error && <small>{error}</small>}
      </div>
      {state === "saved"
        ? <Link href={`/konto/sprawa/${encodeURIComponent(caseId)}`}>{c.returnToSavedCase} →</Link>
        : <button type="button" onClick={save} disabled={state === "saving"}>{state === "saving" ? c.savingResult : c.saveResult}</button>}
    </section>
  );
}

