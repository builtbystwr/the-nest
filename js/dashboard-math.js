// Pure dashboard math, extracted from main.js for Node tests (v1.1
// piece 2a). Sums in integer cents: amounts are exact numeric in
// Postgres, but JS numbers are floats — 84.2 + 9.9 style drift would
// show on screen.

export function categoryLabel(cat) {
  return cat?.icon ? `${cat.icon} ${cat.name}` : (cat?.name ?? "");
}

// expenses arrive newest-first (ledger order). Categories flagged
// excluded_from_totals (e.g. Giving) are logged but never counted —
// not in the headline, not in the bars; they surface separately in
// `excluded` for this month.
//
// `now` is any day in the month on screen; `today` is the real one. While
// that month is still running, the comparison stops at the same day of
// the month before: 5 days of January against 5 of December. Against the
// whole of December every bar would read "down" until the month ended.
// `prevThroughDay` is that day, or null when the whole month counts (a
// finished month, or a shorter month before that ended earlier).
export function summarize(expenses, now, today = null) {
  const thisKey = monthKey(now);
  // the month before the one on screen — its per-category totals are
  // what the bars compare against (v1.13.0). Computed in the same pass:
  // the data was always here, only the delta was missing.
  const prevKey = monthKey(new Date(now.getFullYear(), now.getMonth() - 1, 1));
  const prevLastDay = new Date(now.getFullYear(), now.getMonth(), 0).getDate();
  const running = today !== null && monthKey(today) === thisKey;
  const prevThroughDay = running && today.getDate() < prevLastDay ? today.getDate() : null;
  let thisCents = 0;
  const byCategory = new Map();
  const prevByCategory = new Map();
  const excluded = new Map();

  for (const expense of expenses) {
    const key = expense.date.slice(0, 7);
    const cents = Math.round(Number(expense.amount) * 100);
    const label = categoryLabel(expense.categories);
    if (expense.categories?.excluded_from_totals) {
      if (key === thisKey) excluded.set(label, (excluded.get(label) ?? 0) + cents);
      continue;
    }
    if (key === thisKey) {
      thisCents += cents;
      byCategory.set(label, (byCategory.get(label) ?? 0) + cents);
    } else if (key === prevKey && (prevThroughDay === null || Number(expense.date.slice(8, 10)) <= prevThroughDay)) {
      prevByCategory.set(label, (prevByCategory.get(label) ?? 0) + cents);
    }
  }

  // v1.20.3: everything that left, counted or not. The headline answers
  // "what did we spend"; a user also wants "what went out", and the two
  // differ by whatever is excluded from totals.
  const notCountedCents = [...excluded.values()].reduce((sum, cents) => sum + cents, 0);
  return {
    thisCents,
    byCategory,
    prevByCategory,
    prevThroughDay,
    excluded,
    notCountedCents,
    outflowCents: thisCents + notCountedCents,
  };
}

// The month Money opens on. In a new month's first week the demo opens on
// the month before: a visitor on 1 January would otherwise meet S$0.00
// and an empty chart. A household's own app always opens on this month.
export function openingMonth(today, demo) {
  const back = demo && today.getDate() <= 7 ? 1 : 0;
  return new Date(today.getFullYear(), today.getMonth() - back, 1);
}

// The month Money shows once an entry is saved: the one the entry landed
// in, from wherever it was. Except from the month it opened on, for an
// entry in the present one: in the demo's first week the tour's coffee
// would otherwise swap last month for a new one with only the coffee in
// it. The ledger shows the entry either way.
export function monthAfterSave(shown, entryDate, today, demo) {
  const asOpened = monthKey(shown) === monthKey(openingMonth(today, demo));
  if (asOpened && monthKey(entryDate) === monthKey(today)) return shown;
  return new Date(entryDate.getFullYear(), entryDate.getMonth(), 1);
}

export function monthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}
