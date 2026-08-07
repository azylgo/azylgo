import { legalSource } from "../../lib/legal-assurance";

const source = legalSource("udscTypesOfAssistance");
const reviewedAt = new Intl.DateTimeFormat("pl-PL", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
}).format(new Date(`${source.reviewedAt}T00:00:00Z`));

export const v118BenefitPl = {
  amountTitle: "Ile Urząd podaje na jedną osobę miesięcznie?",
  amountText:
    "Gdy pomoc obejmuje 1 osobę — 750 zł. Przy 2 osobach — po 600 zł na każdą. Przy 3 osobach — po 450 zł na każdą. Przy 4 osobach — po 375 zł na każdą. Jeżeli osób jest więcej albo sytuacja jest inna, sprawdź aktualną kwotę w źródle.",
  sourceLabel: "Oficjalne źródło: Urząd do Spraw Cudzoziemców — Rodzaje przyznawanej pomocy",
  sourceHref: source.url,
  reviewedAt: `Sprawdzono ${reviewedAt} r.`,
  limitation:
    "To informacja ogólna. Samo mieszkanie poza ośrodkiem nie potwierdza jeszcze prawa do wypłaty w konkretnej sprawie.",
} as const;
