// Pure recurring-registry logic (v1.14), extracted for Node tests.
//
// The rule the whole module serves: the registry PREDICTS, the ledger
// RECORDS. Nothing here writes an expense — it only works out what is
// due, what a commitment costs per month, and how much of a finite
// commitment is left. Confirming is a server call (confirm_recurring),
// because the due strip is shared and two phones must not be able to
// log the same charge twice.

import { toCents, isoDate } from "./helpers.js";

// Mirrors the steps in public.recurring_next_due; a test compares them,
// because an unknown cadence breaks confirm_recurring. 'once' steps 12
// only to land past its own end date, which is what stops it.
export const CADENCE_MONTHS = { monthly: 1, quarterly: 3, "half-yearly": 6, yearly: 12, once: 12 };

// How a charge's repeat reads beside its amount.
export const CADENCE_LABEL = {
  monthly: "a month",
  quarterly: "a quarter",
  "half-yearly": "every 6 months",
  yearly: "a year",
  once: "one time",
};

// Mirrors public.recurring_next_due in the migration. Re-anchors every
// step instead of adding a month to the last due date: an item anchored
// on the 31st must land on the 28th in February and RETURN to the 31st
// in March. Stepping from the previous due date would drift to the 28th
// permanently — the bug this function exists to prevent.
export function nextDue(fromDue, cadence, anchorDay) {
  const from = new Date(fromDue + "T00:00:00");
  const target = new Date(from.getFullYear(), from.getMonth() + CADENCE_MONTHS[cadence], 1);
  const daysInMonth = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(anchorDay, daysInMonth));
  return isoDate(target);
}

// v1.31: where a Due now item is paid from, as the small bracketed tag
// after its name. It reads the card joined onto the item itself
// (item.cards), so a failed ledger load can't blank it, and falls back
// to the cards list. A card's short label when it has one, else its full
// name, which may wrap (short: false). A card that is set but found
// nowhere says so, so it never passes for "no card". No card: null.
export function payerTag(item, cards = []) {
  if (item.card_id == null) return null;
  const card = item.cards ?? cards.find((c) => c.id === item.card_id);
  if (!card) return { text: "card not loaded", short: true };
  const label = card.short_label?.trim();
  return label ? { text: label, short: true } : { text: card.name, short: false };
}

// What the due strip shows: everything already owed, oldest first.
// Confirming late is normal (nobody opens the app on the 1st), so a
// backlog is an expected state, not an error — it is the visible form
// of "we haven't logged these yet", which is the whole point.
export function dueItems(registry, todayIso) {
  return registry
    .filter((r) => r.active && r.next_due && r.next_due <= todayIso)
    .sort((a, b) => a.next_due.localeCompare(b.next_due));
}

// Amortisation lives HERE and nowhere else: a yearly premium shows as a
// monthly figure in the registry so "what are we committed to" is one
// honest number. The ledger never sees this — it records the single
// real charge on its real date. A one-time charge has no monthly cost:
// spreading it would invent a commitment that isn't there.
export function monthlyEquivalentCents(item) {
  if (item.cadence === "once") return 0;
  return Math.round(toCents(item.amount) / CADENCE_MONTHS[item.cadence]);
}

// For a commitment with an end date: how many payments are left and
// what they add up to. This is the "$X until age Y" note turned into a
// number the app can derive instead of a fact someone has to remember.
// Counts the payment already due as one of them.
export function remaining(item) {
  if (!item.active || !item.next_due || !item.end_date) return null;
  let count = 0;
  let cursor = item.next_due;
  // a commitment is finite by definition; the guard is only against a
  // mistyped end date decades out
  while (cursor <= item.end_date && count < 1200) {
    count += 1;
    cursor = nextDue(cursor, item.cadence, item.anchor_day);
  }
  const cents = toCents(item.amount) * count;
  return { payments: count, cents };
}

// What an edit actually changes (v1.21), or why it can't be saved. Only
// changed fields go back. The other phone may confirm this item while the
// editor is open: resending an untouched due date would move it back and
// log the charge twice. An untouched date also keeps its anchor, so a
// 31st item showing 28 Feb doesn't get pinned to the 28th by a name edit.
export function recurringEdit(item, { name, amount, categoryId, nextDueDate }) {
  const trimmed = name.trim();
  if (!trimmed) return { error: "Give it a name." };
  if (amount === null || amount <= 0 || amount > 99999999) {
    return { error: "Enter an amount greater than zero." };
  }
  if (!nextDueDate) return { error: "Pick the next due date." };

  const fields = {};
  if (trimmed !== item.name) fields.name = trimmed;
  if (toCents(amount) !== toCents(item.amount)) fields.amount = amount;
  if (categoryId !== item.category_id) fields.category_id = categoryId;
  if (nextDueDate !== item.next_due) {
    if (item.cadence === "once") {
      fields.end_date = nextDueDate; // the database insists: it must stop after one confirm
    } else if (item.end_date && nextDueDate > item.end_date) {
      return { error: "The next due date can't be after it ends." };
    }
    fields.next_due = nextDueDate;
    fields.anchor_day = Number(nextDueDate.slice(8, 10));
  }
  return { fields };
}

// How late something is, in whole days — the strip's badge.
export function daysLate(dueIso, todayIso) {
  const due = new Date(dueIso + "T00:00:00");
  const today = new Date(todayIso + "T00:00:00");
  return Math.round((today - due) / 86400000);
}
