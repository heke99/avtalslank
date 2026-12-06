const stockholmClock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Stockholm",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function stockholmLocalMinute(instant: number): string {
  const values = Object.fromEntries(stockholmClock.formatToParts(instant).map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}T${values.hour}:${values.minute}`;
}

export function stockholmPaymentEnd(value: string): string {
  const local = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? Date.parse(value + "Z") : NaN;
  if (!Number.isFinite(local)) throw Error("INVALID_PAYMENT_END");
  const day = 86_400_000;
  const candidates = new Set([local - day, local + day].map(reference => {
    const offset = Date.parse(stockholmLocalMinute(reference) + "Z") - reference;
    return local - offset;
  }));
  const matches = [...candidates].filter(instant => stockholmLocalMinute(instant) === value);
  if (!matches.length) throw Error("INVALID_PAYMENT_END");
  if (matches.length > 1) throw Error("AMBIGUOUS_PAYMENT_END");
  return new Date(matches[0]).toISOString();
}
