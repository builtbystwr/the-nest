import { supabase } from "./supabase.js";
import { fetchAllPages } from "./paging.js";

export async function fetchCategories() {
  const { data, error } = await supabase
    .from("categories")
    // sort_order must be selected: the manager computes "end of list"
    // from it (2026-07-29 bug: omitting it sent new categories to the
    // top — caught it on the phone within minutes)
    .select("id, name, icon, excluded_from_totals, sort_order, kind")
    .order("sort_order")
    .order("name");
  if (error) throw error;
  return data;
}

// Every entry, not just the first page (v1.26): the API returns at most
// 1000 rows a request, and a ledger cut off there shows its oldest month
// as a part-total. A failed page throws, so the caller shows the load
// error rather than a short ledger.
export async function fetchExpenses() {
  return fetchAllPages(
    async (from, to) => {
      const { data, error } = await supabase
        .from("expenses")
        .select("id, amount, date, paid_by, note, created_by, category_id, card_id, card_charged, recurring_id, categories(name, icon, excluded_from_totals, kind)")
        .order("date", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);
      if (error) throw error;
      return data;
    },
    { keyOf: (row) => row.id },
  );
}

// ── cards: household-managed miles/cap list (v1.4) ───────────────────

export async function fetchCards() {
  const { data, error } = await supabase
    .from("cards")
    .select("id, name, cap, note, earn_types, color, image, sort_order, earn_review_date, retired, bills_only")
    .order("sort_order")
    .order("name");
  if (error) throw error;
  return data;
}

export async function addCard(fields) {
  const { error } = await supabase.from("cards").insert(fields);
  if (error) throw error;
}

export async function updateCard(id, fields) {
  const { error } = await supabase.from("cards").update(fields).eq("id", id);
  if (error) throw error;
}

// Card images live in the private "cards" storage bucket; signed URLs
// keep them household-only (the bucket is not public). 12h expiry
// comfortably outlives a session. Returns Map(card_id -> url), empty
// on any failure — the CSS mini-card is always the fallback.
export async function fetchCardImageUrls(cards) {
  const withImage = cards.filter((c) => c.image);
  if (withImage.length === 0) return new Map();
  const { data, error } = await supabase.storage
    .from("cards")
    .createSignedUrls(withImage.map((c) => c.image), 60 * 60 * 12);
  if (error) throw error;
  const byPath = new Map(data.filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
  return new Map(
    withImage.filter((c) => byPath.has(c.image)).map((c) => [c.id, byPath.get(c.image)]),
  );
}

// FK on expenses.card_id is on-delete-restrict: deleting a card with
// history fails at the database — the UI maps that to a friendly
// message rather than offering a reassign flow nobody has needed yet.
export async function deleteCard(id) {
  const { error } = await supabase.from("cards").delete().eq("id", id);
  if (error) throw error;
}

// Checks the database, not the local list — catches the other person's
// entry logged moments ago on their phone.
export async function findPossibleDuplicates(amount, date, excludeId = null) {
  let query = supabase
    .from("expenses")
    .select("id, date, paid_by, categories(name)")
    .eq("amount", amount)
    .gte("date", shiftDate(date, -1))
    .lte("date", shiftDate(date, 1));
  if (excludeId !== null) query = query.neq("id", excludeId);
  const { data, error } = await query;
  if (error) throw error;
  return data;
}

// Its own query, not the ledger cache: it started when the cache held only
// the newest 1000 rows. The cache is complete since v1.26; this stays
// because it is in use and the server does the narrowing. classifyEntry
// has the final say.
export async function fetchOneOffCandidates(sinceIso, minAmount, lumpyCategoryIds) {
  const candidates = [`amount.gte.${minAmount}`];
  if (lumpyCategoryIds.length) candidates.push(`category_id.in.(${lumpyCategoryIds.join(",")})`);
  const { data, error } = await supabase
    .from("expenses")
    .select("id, amount, date, note, recurring_id, categories(name, icon, excluded_from_totals, kind)")
    .gte("date", sinceIso)
    .is("recurring_id", null)
    .or(candidates.join(","))
    .order("date", { ascending: false });
  if (error) throw error;
  return data;
}

// PostgREST caps responses at 1000 rows; a backup that silently
// truncates is worse than none, so page until done.
export async function fetchAllExpensesForExport() {
  return fetchAllPages(async (from, to) => {
    const { data, error } = await supabase
      .from("expenses")
      .select("date, amount, card_charged, paid_by, note, categories(name), cards(name)")
      .order("date", { ascending: true })
      .order("id", { ascending: true })
      .range(from, to);
    if (error) throw error;
    return data;
  });
}

function shiftDate(dateStr, days) {
  const d = new Date(dateStr + "T00:00:00");
  d.setDate(d.getDate() + days);
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

// created_by is stamped server-side (default auth.uid()) and verified by RLS.
// Returns the new row's id so the form can offer a jump to it (v1.10).
// The id is a courtesy, not a contract: if the returning row were ever
// withheld, throwing here would report "couldn't save" on an entry
// that DID save — the double-log trap. Missing id degrades to null.
export async function addExpense(fields) {
  const { data, error } = await supabase.from("expenses").insert(fields).select("id");
  if (error) throw error;
  return data?.[0]?.id ?? null;
}

export async function updateExpense(id, fields) {
  const { error } = await supabase.from("expenses").update(fields).eq("id", id);
  if (error) throw error;
}

export async function deleteExpense(id) {
  const { error } = await supabase.from("expenses").delete().eq("id", id);
  if (error) throw error;
}

// ── categories: household-managed in-app (v1.1 piece 2b) ─────────────

export async function addCategory(fields) {
  const { error } = await supabase.from("categories").insert(fields);
  if (error) throw error;
}

export async function updateCategory(id, fields) {
  const { error } = await supabase.from("categories").update(fields).eq("id", id);
  if (error) throw error;
}

export async function countExpensesForCategory(id) {
  const { count, error } = await supabase
    .from("expenses")
    .select("id", { count: "exact", head: true })
    .eq("category_id", id);
  if (error) throw error;
  return count ?? 0;
}

// Delete-via-reassign must move BOTH users' rows; the expenses RLS
// policy (update own only) rightly blocks that client-side, so a
// SECURITY DEFINER function is the one narrow door (see
// db/setup.sql).
export async function reassignAndDeleteCategory(fromId, toId) {
  const { error } = await supabase.rpc("reassign_and_delete_category", {
    from_id: fromId,
    to_id: toId,
  });
  if (error) throw error;
}

// ── to-dos: one shared household list (v1.2 ship 1) ──────────────────
// Sorting/overdue live in todos-view.js (pure, Node-tested); the fetch
// order is just a stable base.

export async function fetchTodos() {
  const { data, error } = await supabase
    .from("todos")
    .select("id, body, due_date, urgent, list, author, done_at, done_by, created_by, created_at")
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data;
}

export async function addTodo(fields) {
  const { error } = await supabase.from("todos").insert(fields);
  if (error) throw error;
}

// Check-off and un-check both land here; RLS lets either account update
// any row — completing the other person's item is the point of a
// shared list (see db/setup.sql).
export async function updateTodo(id, fields) {
  const { error } = await supabase.from("todos").update(fields).eq("id", id);
  if (error) throw error;
}

export async function deleteTodo(id) {
  const { error } = await supabase.from("todos").delete().eq("id", id);
  if (error) throw error;
}

// ── recurring: standing commitments registry (v1.14) ─────────────────
// The registry predicts; the ledger records. Nothing here writes an
// expense directly — confirming goes through an RPC so the insert and
// the schedule advance happen atomically (the due strip is shared, and
// two phones tapping Confirm must not log the charge twice).

export async function fetchRecurring() {
  const { data, error } = await supabase
    .from("recurring")
    .select(
      "id, name, amount, cadence, anchor_day, next_due, end_date, category_id, card_id, paid_by, active, last_confirmed, categories(name, icon, excluded_from_totals, kind), cards(name, short_label)",
    )
    .order("next_due", { ascending: true, nullsFirst: false })
    .order("name");
  if (error) throw error;
  return data;
}

export async function addRecurring(fields) {
  const { error } = await supabase.from("recurring").insert(fields);
  if (error) throw error;
}

export async function updateRecurring(id, fields) {
  const { error } = await supabase.from("recurring").update(fields).eq("id", id);
  if (error) throw error;
}

// expectedDue pins the confirm to the due date the caller SAW. If the
// other phone got there first the function raises instead of writing a
// second charge; the UI turns that into "already confirmed", not an
// error the user has to interpret.
export async function confirmRecurring(id, amount, expectedDue) {
  const { data, error } = await supabase.rpc("confirm_recurring", {
    p_id: id,
    p_amount: amount,
    p_expected_due: expectedDue,
  });
  if (error) throw error;
  return data;
}

export async function skipRecurring(id, expectedDue) {
  const { error } = await supabase.rpc("skip_recurring", {
    p_id: id,
    p_expected_due: expectedDue,
  });
  if (error) throw error;
}

// Cancelling never deletes: the row holds the history its linked
// expenses point at, and expenses.recurring_id is on-delete-restrict.
export async function deactivateRecurring(id) {
  const { error } = await supabase
    .from("recurring")
    .update({ active: false, next_due: null })
    .eq("id", id);
  if (error) throw error;
}

// ── events: the shared half of the Coming-up view (v1.15) ────────────
// Deliberately thin — a title, a day, an optional time. No recurrence,
// no invites, no external sync: the moment this grows those, it has
// become a worse copy of the calendar already on both phones.

export async function fetchEvents() {
  const { data, error } = await supabase
    .from("events")
    .select("id, title, date, at_time, note, author, created_by")
    .order("date", { ascending: true })
    .order("at_time", { ascending: true, nullsFirst: false });
  if (error) throw error;
  return data;
}

export async function addEvent(fields) {
  const { error } = await supabase.from("events").insert(fields);
  if (error) throw error;
}

export async function deleteEvent(id) {
  const { error } = await supabase.from("events").delete().eq("id", id);
  if (error) throw error;
}

// ── money in (v1.24) ─────────────────────────────────────────────────
// Every row: a household logs a handful a month, so the whole table is
// small, and the month view filters it client-side.

export async function fetchInflows() {
  const { data, error } = await supabase
    .from("inflows")
    .select("id, amount, date, whose, kind, note, created_by")
    .order("date", { ascending: false })
    .order("id", { ascending: false });
  if (error) throw error;
  return data;
}

export async function addInflow(fields) {
  const { error } = await supabase.from("inflows").insert(fields);
  if (error) throw error;
}

export async function updateInflow(id, fields) {
  const { error } = await supabase.from("inflows").update(fields).eq("id", id);
  if (error) throw error;
}

export async function deleteInflow(id) {
  const { error } = await supabase.from("inflows").delete().eq("id", id);
  if (error) throw error;
}

// ── the bank-alert pile (release 2) ──────────────────────────────────
// Alerts arrive from the bank-alerts function; the app only reads them.
// Every change goes through a review: a plain add for delete/dismiss,
// a database function for anything that touches the ledger.

async function wholeTable(table, columns, order) {
  return fetchAllPages(
    async (from, to) => {
      const { data, error } = await supabase
        .from(table)
        .select(columns)
        .order(order, { ascending: true })
        .range(from, to);
      if (error) throw error;
      return data;
    },
    { keyOf: (row) => row[order] },
  );
}

const rowsOf = ({ data, error }) => {
  if (error) throw error;
  return data;
};

// Release 4: the pile also reads the household's own payees, to hide
// transfers inside it, and the Recurring items with the entries Due now
// logged in the last four months, so a bill is never logged twice. They
// load here, not from the Recurring card, so the pile never draws
// without them.
export async function fetchPile() {
  const since = new Date(Date.now() - 120 * 86400000).toISOString().slice(0, 10);
  const [charges, reviews, alertCards, ownPayees, recurring, recurringEntries] = await Promise.all([
    wholeTable("pending_charges", "id, bank, kind, card_last4, currency, amount, merchant, txn_date, bank_line, emailed_at", "id"),
    wholeTable("pending_reviews", "charge_id, outcome, expense_id, partner_id, recurring_id, reviewed_at", "charge_id"),
    supabase.from("alert_cards").select("bank, card_last4, card_id, foreign_card_id").then(rowsOf),
    supabase.from("alert_own_payees").select("marker").then(rowsOf),
    supabase.from("recurring").select("id, name, amount, next_due, card_id, active").then(rowsOf),
    supabase.from("expenses").select("recurring_id, date").not("recurring_id", "is", null).gte("date", since).then(rowsOf),
  ]);
  return { charges, reviews, alertCards, markers: ownPayees.map((p) => p.marker), recurring, recurringEntries };
}

export async function approvePendingCharge(chargeId, f) {
  const { data, error } = await supabase.rpc("approve_pending_charge", {
    p_charge_id: chargeId,
    p_amount: f.amount,
    p_card_charged: f.card_charged,
    p_category_id: f.category_id,
    p_card_id: f.card_id,
    p_paid_by: f.paid_by,
    p_date: f.date,
    p_note: f.note,
  });
  if (error) throw error;
  return data;
}

// outcome: 'deleted' (a charge taken off the pile), 'dismissed', or
// 'recurring' (a bill left to Due now, which logs recurringId)
export async function markReviewed(chargeId, outcome, reviewedBy, recurringId = null) {
  const row = { charge_id: chargeId, outcome, reviewed_by: reviewedBy };
  if (recurringId != null) row.recurring_id = recurringId;
  const { error } = await supabase.from("pending_reviews").insert(row);
  if (error) throw error;
}

export async function settleReversal(reversalId, chargeId) {
  const { data, error } = await supabase.rpc("settle_reversal", {
    p_reversal_id: reversalId,
    p_charge_id: chargeId,
  });
  if (error) throw error;
  return data;
}

export async function applyRefund(refundId, chargeId, sgd) {
  const { data, error } = await supabase.rpc("apply_refund", {
    p_refund_id: refundId,
    p_charge_id: chargeId,
    p_sgd: sgd,
  });
  if (error) throw error;
  return data;
}

export async function refundAsMoneyIn(refundId, f) {
  const { data, error } = await supabase.rpc("refund_as_money_in", {
    p_refund_id: refundId,
    p_amount: f.amount,
    p_date: f.date,
    p_whose: f.whose,
    p_note: f.note,
  });
  if (error) throw error;
  return data;
}
