import { redirect } from "next/navigation";

/** Profile handover was superseded by auditable dossier grants. */
export default function RetiredProfileHandoverPage() {
  redirect("/konto/wspolpraca");
}
