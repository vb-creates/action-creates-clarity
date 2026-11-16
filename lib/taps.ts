export type TapRecord = {
  eventId: string;
  personId: number;
  action: string;
  nextHref: string;
  backHref: string;
  fields: Record<string, string>;
};

export function requestTap(queue: TapRecord[], input: Omit<TapRecord, "eventId"> & { eventId?: string }): { queue: TapRecord[]; accepted: boolean; tap: TapRecord } {
  const existing = queue.find((item) => item.personId === input.personId && item.action === input.action);
  if (existing) return { queue, accepted: false, tap: existing };
  const tap: TapRecord = {
    eventId: input.eventId || newEventId(),
    personId: input.personId,
    action: input.action,
    nextHref: input.nextHref,
    backHref: input.backHref,
    fields: input.fields,
  };
  return { queue: [...queue, tap], accepted: true, tap };
}

export function advanceTap(tap: TapRecord): { toast: "Saved"; href: string } {
  return { toast: "Saved", href: tap.nextHref };
}

export function tapButtonView(input: { intent: string; label: string; pending: string; canUndo: boolean }): { text: string; disabled: boolean } {
  if (input.intent === "back" || input.intent === "next") return { text: input.label, disabled: false };
  if (input.intent === "undo") return { text: input.label, disabled: !input.canUndo };
  const saving = input.pending === input.intent;
  return { text: saving ? "Saved" : input.label, disabled: saving };
}

export function pendingAfterResync(): string {
  return "";
}

export function dropTap(queue: TapRecord[], eventId: string): TapRecord[] {
  return queue.filter((item) => item.eventId !== eventId);
}

function newEventId(): string {
  const cryptoRef = globalThis.crypto;
  if (cryptoRef?.randomUUID) return cryptoRef.randomUUID();
  return `tap-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
