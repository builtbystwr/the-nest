// The bank-alert pile (release 2): which alert rows to show, which pairs
// to settle quietly, and what a review starts from. Pure, so the rules
// the household set are tested in Node, not on the phones.
//
// Rules (2026-12-10):
// - "Drop it for me": a cancellation that matches a charge exactly (card,
//   currency, amount, shop) clears both quietly. If the charge was already
//   approved, its ledger entry goes too (1A). Anything else shows (2A).
// - Hold-prone shops wait a day before showing, so a same-day release
//   clears first (3A). Tiny checks and repeats get no special rule (4A).
// - A refund takes its amount off the entry it belongs to; with no entry,
//   it is logged as money in (5B).
// - Nothing is logged without a tick or an Approve.
// Release 4 (2026-12-19):
// - EV chargers hold on every charge, so every such charge waits a day.
// - PayNow to one person's own accounts or to the other is hidden: money moving
//   inside the household, never spending.
// - Recurring bills: learn once per shop. A charge that looks like a
//   Recurring item shows once, with no tick, as "Due now logs …"; once
//   it's left to Due now, that shop's charges near that item's due date
//   clear by themselves, so Due now and the pile never both log it.

const DAY_MS = 24 * 60 * 60 * 1000;
export const HOLD_WAIT_MS = DAY_MS;
export const QUIET_WARN_MS = 2 * DAY_MS;
// "a few days' gap": a charge this many days either side of a
// Recurring item's due date, or of its entry logged from Due now
export const RECURRING_NEAR_DAYS = 7;

// Shops that take a deposit first and release it later. Matched on the
// bank's shop name, so the words are the ones card terminals print.
const HOLD_PRONE = /\b(ev|volt|charg\w*|hotel|resort|inn|esso|shell|caltex|spc|sinopec|petrol)\b/i;

export function isHoldProne(merchant) {
  return HOLD_PRONE.test(merchant ?? "");
}

// Trims spaces only, as Postgres btrim does in settle_reversal and
// apply_refund: the two must agree, or the database refuses a pair the
// app matched.
const shopText = (s) => (s ?? "").replace(/^ +| +$/g, "").toUpperCase();
const sameText = (a, b) => shopText(a) === shopText(b);

// Grab prints a booking code after the name ("Grab* A-…") and wallets a
// QR code, so the exact name never repeats. The key drops tokens that
// look like codes: digits mixed with letters (two digits or more, so
// "7-ELEVEN" survives) and long numbers.
export function merchantKey(merchant) {
  return (merchant ?? "")
    .toUpperCase()
    .split(/\s+/)
    .map((token) => {
      const digits = (token.match(/\d/g) ?? []).length;
      const letters = /[A-Z]/.test(token);
      if (!letters && digits >= 3) return "";
      if (letters && digits >= 2) return token.replace(/[A-Z0-9-]*\d[A-Z0-9-]*$/, "");
      return token;
    })
    .filter(Boolean)
    .join(" ")
    .trim();
}

// A reversal's partner: the latest earlier charge on the same card, same
// currency, amount and shop, not already paired with something else.
function exactPartner(reversal, charges, claimed) {
  let best = null;
  for (const c of charges) {
    if (c.kind !== "charge" || claimed.has(c.id)) continue;
    if (c.bank !== reversal.bank || c.card_last4 !== reversal.card_last4) continue;
    if (c.currency !== reversal.currency || Number(c.amount) !== Number(reversal.amount)) continue;
    if (!sameText(c.merchant, reversal.merchant)) continue;
    if (c.emailed_at > reversal.emailed_at) continue;
    if (!best || c.emailed_at > best.emailed_at) best = c;
  }
  return best;
}

// A refund's entry: the latest earlier charge on the same card and shop,
// in the same currency, at least as large as the refund.
function refundTarget(refund, charges, reviews, settled) {
  let approved = null;
  let waiting = null;
  for (const c of charges) {
    if (c.kind !== "charge") continue;
    if (c.bank !== refund.bank || c.card_last4 !== refund.card_last4) continue;
    if (c.currency !== refund.currency || Number(c.amount) < Number(refund.amount)) continue;
    if (!sameText(c.merchant, refund.merchant) || c.emailed_at > refund.emailed_at) continue;
    const review = reviews.get(c.id);
    if (review?.outcome === "approved" && review.expense_id != null) {
      if (!approved || c.emailed_at > approved.emailed_at) approved = c;
    } else if (!review && !settled.has(c.id)) {
      if (!waiting || c.emailed_at > waiting.emailed_at) waiting = c;
    }
  }
  return { approved, waiting };
}

// A PayNow inside the household: its alert names one of the household's
// own payees ("Mobile ending 1234", from alert_own_payees). The bank's
// line keeps the payee in full, so that's where it's looked for.
export function isOwnTransfer(charge, markers = []) {
  const line = (charge.bank_line ?? "").toUpperCase();
  return markers.some((m) => typeof m === "string" && m.trim().length >= 6 && line.includes(m.trim().toUpperCase()));
}

const daysApart = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY_MS;

// An S$ charge close to a Recurring item's amount: within a tenth of it,
// or S$1, since a bill with usage in it moves a little month to month.
// A foreign charge has no S$ amount to compare, so it's never close.
export function closeToBill(charge, item) {
  if (charge.currency !== "SGD") return false;
  const bill = Number(item.amount);
  return Math.abs(Number(charge.amount) - bill) <= Math.max(1, bill * 0.1);
}

// Words too common in shop and bill names to tell one from another.
// TAX too: banks mask a PayNow payee's name ("Tay" arrives as "TAX"),
// and a tax bill's shop names it by IRAS or ROAD anyway (2026-12-19).
const COMMON_WORDS = new Set(["THE", "AND", "PTE", "LTD", "SGP", "SINGAPORE", "COM", "WWW", "BILL", "PAY", "PAYMENT", "MONTHLY", "PLAN", "TAX"]);
const words = (s) => (s ?? "").toUpperCase().split(/[^A-Z0-9]+/).filter((w) => w.length >= 3 && !COMMON_WORDS.has(w));

// A word of the item's name in the shop's: "Fitclub" and "FITCLUB SG".
export function namesBill(charge, item) {
  const shop = new Set(words(merchantKey(charge.merchant)));
  return words(item.name).some((w) => shop.has(w));
}

// The Recurring items a charge could be: active, on the same Nest card
// (either half of a split card), due within RECURRING_NEAR_DAYS of the
// charge's day or logged that near it from Due now, and close to its
// amount or named in its shop. A card's other charges near a due date
// stay ordinary. Best first: the exact amount, then a close one, the
// shop's name breaking a tie, then the nearest day. entries:
// [{ recurring_id, date }].
export function recurringNear(charge, { recurring = [], entries = [], alertCards = [] } = {}) {
  if (charge.kind !== "charge" || !charge.txn_date) return [];
  const entry = alertCards.find((a) => a.bank === charge.bank && a.card_last4 === charge.card_last4);
  const cards = entry ? [entry.card_id, entry.foreign_card_id].filter((id) => id != null) : [];
  if (cards.length === 0) return [];
  const near = [];
  for (const item of recurring) {
    if (!item.active || !cards.includes(item.card_id)) continue;
    const days = entries.filter((e) => e.recurring_id === item.id).map((e) => e.date);
    if (item.next_due) days.push(item.next_due);
    const gap = Math.min(...days.map((d) => daysApart(d, charge.txn_date)));
    if (gap > RECURRING_NEAR_DAYS) continue;
    const close = closeToBill(charge, item);
    const named = namesBill(charge, item);
    if (!close && !named) continue;
    const exact = charge.currency === "SGD" && Number(item.amount) === Number(charge.amount);
    near.push({ item, gap, rank: (exact ? 4 : close ? 2 : 0) + (named ? 1 : 0) });
  }
  near.sort((a, b) => b.rank - a.rank || a.gap - b.gap);
  return near.map((n) => n.item);
}

// What a charge left to Due now teaches: this card's charges from this
// shop are that Recurring item. Null for a shop name with nothing left
// once codes are dropped, which would match every such shop.
function learnKey(charge, recurringId) {
  const shop = merchantKey(charge.merchant);
  return shop ? `${charge.bank}|${charge.card_last4}|${shop}|${recurringId}` : null;
}

// charges: every pending_charges row. reviews: every pending_reviews row.
// unsettled: ids of cancellations the database refused to settle; they
// and their charges show instead, so nothing vanishes unlogged.
// context (release 4): { markers, recurring, entries, alertCards,
// leaveFailed }. leaveFailed: ids of charges the database refused to
// leave to Due now; they show instead.
// Returns what to settle quietly and what to show, newest first.
//   settle: [{ reversal, charge, outcome: "cleared" | "removed" }]
//   leave:  [{ charge, recurring }]: learned bills, left to Due now quietly
//   rows:   [{ type: "charge" | "refund" | "reversal" | "unread", charge,
//              recurring?, target?, waiting?, waitingHeld? }]; a charge
//              with `recurring` is one Due now logs, shown once to learn
//   later:  hold-prone charges still inside their day's wait
export function pileView(charges, reviewRows, now, unsettled = new Set(), context = {}) {
  const { markers = [], leaveFailed = new Set() } = context;
  const reviews = new Map(reviewRows.map((r) => [r.charge_id, r]));
  const byId = new Map(charges.map((c) => [c.id, c]));
  const learned = new Set();
  // the days of charges already left to each item: one bill a cycle
  const leftOn = new Map();
  const noteLeft = (recurringId, day) => leftOn.set(recurringId, [...(leftOn.get(recurringId) ?? []), day]);
  for (const r of reviewRows) {
    const c = r.outcome === "recurring" && r.recurring_id != null ? byId.get(r.charge_id) : null;
    const key = c ? learnKey(c, r.recurring_id) : null;
    if (key) learned.add(key);
    if (c) noteLeft(r.recurring_id, c.txn_date);
  }
  // A learned shop's charge leaves quietly only when it looks like the
  // bill: close to its amount (or foreign, with no S$ amount to compare)
  // and the first for that item this cycle. A bigger purchase from the
  // same shop, or a second charge, shows instead, as one Due now logs.
  const leavesQuietly = (c, item) =>
    learned.has(learnKey(c, item.id)) &&
    (c.currency !== "SGD" || closeToBill(c, item)) &&
    !(leftOn.get(item.id) ?? []).some((day) => daysApart(day, c.txn_date) <= 2 * RECURRING_NEAR_DAYS);
  // a charge already paired by an earlier reversal can't pair again
  const claimed = new Set(reviewRows.map((r) => r.partner_id).filter((id) => id != null));
  const ordered = [...charges].sort((a, b) => (a.emailed_at < b.emailed_at ? -1 : 1));
  const settle = [];
  const rows = [];
  const settledCharges = new Set();

  for (const r of ordered) {
    if (r.kind !== "reversal" || reviews.has(r.id)) continue;
    const charge = exactPartner(r, ordered, claimed);
    const review = charge ? reviews.get(charge.id) : null;
    // a charge from before the pile was logged by hand, or one Due now
    // logged: its entry isn't linked, so the cancellation shows for a
    // person to deal with
    if (!charge || unsettled.has(r.id) || ["logged_before", "cleared", "recurring"].includes(review?.outcome)) {
      rows.push({ type: "reversal", charge: r });
      continue;
    }
    claimed.add(charge.id);
    settledCharges.add(charge.id);
    const removes = review?.outcome === "approved" && review.expense_id != null;
    settle.push({ reversal: r, charge, outcome: removes ? "removed" : "cleared" });
  }

  const later = [];
  const leave = [];
  for (const c of ordered) {
    if (reviews.has(c.id) || settledCharges.has(c.id)) continue;
    if (isOwnTransfer(c, markers)) continue;
    if (c.kind === "charge") {
      if (isHoldProne(c.merchant) && now - Date.parse(c.emailed_at) < HOLD_WAIT_MS) {
        later.push(c);
        continue;
      }
      const near = recurringNear(c, context);
      const known = leaveFailed.has(c.id) ? null : near.find((item) => leavesQuietly(c, item));
      if (known) {
        leave.push({ charge: c, recurring: known });
        noteLeft(known.id, c.txn_date);
      } else {
        rows.push(near.length > 0 ? { type: "charge", charge: c, recurring: near[0] } : { type: "charge", charge: c });
      }
    } else if (c.kind === "refund") {
      const { approved, waiting } = refundTarget(c, ordered, reviews, settledCharges);
      const pending = approved ? null : waiting;
      rows.push({
        type: "refund",
        charge: c,
        target: approved,
        waiting: pending,
        // its charge is in its day's wait, so not on screen yet
        waitingHeld: pending != null && later.includes(pending),
      });
    } else if (c.kind === "unread") {
      rows.push({ type: "unread", charge: c });
    }
  }
  rows.sort((a, b) => (a.charge.emailed_at < b.charge.emailed_at ? 1 : -1));
  return { settle, leave, rows, later };
}

// The category last approved for each shop, judged by the entry as it
// stands now (an edit after approval counts). history: [{ merchant,
// category_id, reviewed_at }]. Built once a render; categoryGuess reads it.
export function categoryGuesses(history) {
  const latest = new Map();
  for (const h of history) {
    const key = merchantKey(h.merchant);
    if (!key || h.category_id == null) continue;
    const seen = latest.get(key);
    if (!seen || h.reviewed_at > seen.reviewed_at) latest.set(key, h);
  }
  return new Map([...latest].map(([key, h]) => [key, h.category_id]));
}

export function categoryGuess(merchant, guesses) {
  return guesses.get(merchantKey(merchant)) ?? null;
}

// The Nest card for an alert: the map's card, or its foreign-currency
// card for anything not in SGD (a card split into local and foreign halves).
export function cardGuess(charge, alertCards) {
  const entry = alertCards.find((a) => a.bank === charge.bank && a.card_last4 === charge.card_last4);
  if (!entry) return null;
  if (charge.currency !== "SGD" && entry.foreign_card_id != null) return entry.foreign_card_id;
  return entry.card_id ?? null;
}

export const isForeign = (charge) => charge.currency !== "SGD";

// What a review starts from. A foreign charge has no S$ amount until
// someone types one (7A): the bank bills it later at its own rate.
export function reviewStart(charge, { categoryId, cardId }) {
  const foreign = isForeign(charge);
  const amount = foreign ? null : Number(charge.amount);
  const shop = (charge.merchant ?? "").trim();
  return {
    amount,
    cardCharged: amount,
    categoryId,
    cardId,
    date: charge.txn_date,
    note: foreign ? `${shop} · ${charge.currency} ${Number(charge.amount).toFixed(2)}` : shop,
  };
}

// A tick approves the row as it stands, so it needs everything a save
// needs. A foreign charge, a new shop or an unmapped card goes through Edit.
export function canTick(start) {
  return start.amount != null && start.categoryId != null && start.cardId != null;
}

// What a row lacks before it can be ticked, in the order Edit asks for it.
export function tickNeeds(start) {
  if (start.amount == null) return "Edit to add the S$ amount";
  if (start.categoryId == null) return "Edit to pick a category";
  if (start.cardId == null) return "Edit to pick a card";
  return null;
}

// A refund off a group bill comes off the household's share in
// proportion: the share was a fraction of the charge, so it stays that
// fraction of what's left. Mirrors apply_refund. Amounts in dollars;
// returns null when the refund takes the whole charge (the entry goes).
export function afterRefund({ amount, card_charged }, refund) {
  const charged = Number(card_charged ?? amount);
  if (refund >= charged) return null;
  const left = charged - refund;
  const share = Math.max(Math.round((Number(amount) * left) / charged * 100) / 100, 0.01);
  const card = card_charged == null ? null : Math.round(left * 100) / 100;
  return { amount: share, card_charged: card === share ? null : card };
}

// Claimed back (8A): one cent as the household's spend, the full charge
// kept on the card, as with the clinic claims logged by hand.
export const CLAIMED_BACK = 0.01;

// Two days with no bank alert means the reader may have stopped (10A).
// Measured from the newest alert of any kind.
export function readerQuiet(charges, now) {
  let newest = null;
  for (const c of charges) if (!newest || c.emailed_at > newest) newest = c.emailed_at;
  if (!newest) return false;
  return now - Date.parse(newest) > QUIET_WARN_MS;
}
