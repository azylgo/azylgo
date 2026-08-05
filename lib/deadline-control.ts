export const DEADLINE_SOURCES = [
  "instruction",
  "delivery_proof",
  "court_order",
  "official_letter",
  "representative_confirmation",
  "other",
] as const;

export type DeadlineSource = typeof DEADLINE_SOURCES[number];
export type DeadlineStatus = "unverified" | "verified";

export type DeadlineReminderPlanItem = {
  sourceKey: string;
  labelKey: string;
  remindOn: string;
  daysBefore: number;
};

const REMINDER_OFFSETS = [14, 7, 3, 1, 0] as const;

function utcDate(value: string) {
  return new Date(`${value}T00:00:00Z`);
}

function dateKey(value: Date) {
  return value.toISOString().slice(0, 10);
}

export function isDeadlineSource(value: string): value is DeadlineSource {
  return DEADLINE_SOURCES.includes(value as DeadlineSource);
}

export function deadlineDays(value: string | null, verified: boolean, today = new Date()) {
  if (!value || !verified) return null;
  const deadline = utcDate(value).getTime();
  if (Number.isNaN(deadline)) return null;
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return Math.round((deadline - todayUtc) / 86_400_000);
}

export function priorityForVerifiedDeadline(daysLeft: number) {
  if (daysLeft <= 2) return "critical" as const;
  if (daysLeft <= 7) return "urgent" as const;
  if (daysLeft <= 14) return "normal" as const;
  return "low" as const;
}

export function keepHigherPriority(current: string, proposed: string) {
  const rank: Record<string, number> = { critical: 0, urgent: 1, normal: 2, low: 3 };
  return (rank[current] ?? rank.normal) <= (rank[proposed] ?? rank.normal) ? current : proposed;
}

export function deadlineReminderPlan(deadlineDate: string, today = new Date()): DeadlineReminderPlanItem[] {
  const deadline = utcDate(deadlineDate);
  if (Number.isNaN(deadline.getTime())) return [];
  const todayKey = dateKey(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate())));
  return REMINDER_OFFSETS.flatMap((daysBefore) => {
    const reminderDate = new Date(deadline.getTime() - daysBefore * 86_400_000);
    const remindOn = dateKey(reminderDate);
    return remindOn >= todayKey ? [{
      sourceKey: `deadline.auto.${deadlineDate}.${daysBefore}d`,
      labelKey: `${daysBefore}d`,
      remindOn,
      daysBefore,
    }] : [];
  });
}

