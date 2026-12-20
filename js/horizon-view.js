// "Coming up" — the household horizon (v1.15). Pure, Node-tested.
//
// What this is NOT: a calendar. A calendar holds your dentist
// appointment, and Google already does that better on both phones.
// This assembles the things the HOUSEHOLD jointly needs to see — a
// charge landing, a chore due, an evening booked — which no external
// calendar can build, because it knows nothing about the money or the
// lists. The test for anything proposed here: would a dentist
// appointment belong? If yes, it belongs in Google instead.
//
// Forward-looking on purpose. Overdue to-dos are already surfaced on
// the To-dos tab and overdue charges on the due strip; repeating them
// here would make "what's coming" mean "what's late", which is a
// different question that already has two answers.

import { toCents, isoDate } from "./helpers.js";

const RANK = { event: 0, recurring: 1, todo: 2 };

export function addDays(iso, days) {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + days);
  return isoDate(d);
}

export function endOfMonth(iso) {
  const d = new Date(iso + "T00:00:00");
  return isoDate(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

export function horizon(sources, todayIso, days = 30) {
  const { todos = [], recurring = [], events = [] } = sources;
  const end = addDays(todayIso, days);
  const inWindow = (date) => date >= todayIso && date <= end;
  const items = [];

  for (const t of todos) {
    // only the to-do list carries dated obligations: a shopping item
    // and a wish are both undated by nature
    if (t.list !== "todo" || t.done_at || !t.due_date) continue;
    if (!inWindow(t.due_date)) continue;
    items.push({ kind: "todo", date: t.due_date, label: t.body, urgent: Boolean(t.urgent) });
  }

  for (const r of recurring) {
    if (!r.active || !r.next_due || !inWindow(r.next_due)) continue;
    items.push({
      kind: "recurring",
      date: r.next_due,
      label: r.name,
      amount: Number(r.amount),
      who: r.paid_by,
      cadence: r.cadence,
    });
  }

  for (const e of events) {
    if (!inWindow(e.date)) continue;
    items.push({
      kind: "event",
      date: e.date,
      label: e.title,
      time: e.at_time ?? null,
      note: e.note ?? null,
      who: e.author,
    });
  }

  // Within a day: timed events in clock order, then all-day events,
  // then charges, then chores. A day reads as "when, then what".
  items.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      RANK[a.kind] - RANK[b.kind] ||
      (a.time ?? "99:99").localeCompare(b.time ?? "99:99") ||
      a.label.localeCompare(b.label),
  );

  const groups = [];
  for (const item of items) {
    const last = groups.at(-1);
    if (last?.date === item.date) last.items.push(item);
    else groups.push({ date: item.date, items: [item] });
  }
  return groups;
}

// What the day list shows (v1.19). Monthly charges stay inside the
// summary line, which still opens to all of them: with most of the
// registry monthly, they buried the events and to-dos this view is for,
// and it read as a bills list. Anything rarer still earns its date,
// because those are the charges worth a heads-up.
export function dayList(groups) {
  return groups
    .map((group) => ({
      date: group.date,
      items: group.items.filter((item) => !isMonthlyCharge(item)),
    }))
    .filter((group) => group.items.length > 0);
}

export function isMonthlyCharge(item) {
  return item.kind === "recurring" && item.cadence === "monthly";
}

// The charges inside the view, split at the month boundary.
//
// Why split (v1.15.1, caught in use): the horizon is a ROLLING 30 days,
// so a single total silently mixes two months — on 19 September it
// includes a 2 October charge. The headline figure has to be the one
// that composes with the dashboard's "spent this month", or someone
// will add the two and get a number that means nothing. The rest of
// the window is still worth showing; it just isn't the same fact.
export function upcomingCharges(groups, todayIso) {
  const items = [];
  for (const group of groups) {
    for (const item of group.items) if (item.kind === "recurring") items.push(item);
  }
  const monthEnd = endOfMonth(todayIso);
  let monthCents = 0;
  let laterCents = 0;
  let monthCount = 0;
  for (const item of items) {
    const cents = toCents(item.amount);
    if (item.date <= monthEnd) {
      monthCents += cents;
      monthCount += 1;
    } else {
      laterCents += cents;
    }
  }
  return { items, monthCents, laterCents, monthCount, laterCount: items.length - monthCount };
}
