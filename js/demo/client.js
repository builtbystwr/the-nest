// A stand-in for the Supabase client, used when js/config.js names no
// project. It answers the calls js/data.js and the sign-in make, from
// sample data kept in this browser's localStorage, so the demo runs with
// no backend and a visitor's changes stay on their own phone.
//
// It copies only what the app relies on: the query-builder calls in
// data.js, the two joins (categories, cards), the database functions in
// db/setup.sql, and the few constraint errors the app turns into
// friendly messages. It is not a general PostgREST.

import { PEOPLE } from "../config.js";
import { nextDue } from "../recurring-view.js";
import { buildSeed } from "./seed.js";

const DATA_KEY = "nest-demo-data-v1";
const SESSION_KEY = "nest-demo-session-v1";
// Bump when seed.js or a table's shape changes: stored data from an
// older seed is rebuilt, even if the visitor changed it.
const SEED_VERSION = 5;

export const DEMO_USERS = PEOPLE.map((name, i) => ({
  id: `00000000-0000-4000-8000-00000000000${i + 1}`,
  email: `${name.toLowerCase()}@example.com`,
  user_metadata: { display_name: name },
}));

// Storage can throw (private windows, blocked site data): the demo then
// still runs, it just forgets on reload.
function readStore(key, area = "localStorage") {
  try {
    return JSON.parse(globalThis[area].getItem(key));
  } catch {
    return null;
  }
}
function writeStore(key, value, area = "localStorage") {
  try {
    if (value == null) globalThis[area].removeItem(key);
    else globalThis[area].setItem(key, JSON.stringify(value));
  } catch {
    // memory only
  }
}

export function resetDemo() {
  writeStore(DATA_KEY, null);
}

// The page the visitor opened: in the phone frame on a computer
// (js/start.js), the one around the app.
export function openedPage() {
  return globalThis.frameElement?.className === "phone" ? globalThis.parent : globalThis;
}

// Whether it was opened from its Home Screen icon, as an app of its own.
// navigator.standalone is the iPhone's own, older way of saying so.
export function fromHomeScreen() {
  const page = openedPage();
  return Boolean(page.matchMedia?.("(display-mode: standalone)").matches || page.navigator?.standalone);
}

// Whether this browser has had something already, marking it had from now
// on. A reset keeps the marks; the footer brings both back any time.
function hadBefore(key) {
  const before = Boolean(readStore(key));
  writeStore(key, true);
  return before;
}
// the tour runs by itself once, on the first way in
export const demoToured = () => hadBefore("nest-demo-toured-v1");
// the Home Screen sheet comes up once, on a phone (install.js)
export const installOffered = () => hadBefore("nest-demo-install-offered-v1");

// Defaults the database fills in, per table. created_by and the
// timestamps are added for every table that has them.
const DEFAULTS = {
  categories: { sort_order: 0, icon: null, excluded_from_totals: false, kind: "everyday" },
  expenses: { note: null, card_id: null, card_charged: null, recurring_id: null },
  cards: {
    cap: null, note: null, sort_order: 0, earn_types: [], color: null, image: null,
    earn_review_date: null, retired: false, bills_only: false, short_label: null,
  },
  todos: { due_date: null, done_at: null, done_by: null, urgent: false, list: "todo" },
  recurring: { next_due: null, end_date: null, card_id: null, active: true, last_confirmed: null },
  events: { at_time: null, note: null },
  inflows: { kind: "other", note: null },
  pending_reviews: { expense_id: null, inflow_id: null, partner_id: null, recurring_id: null },
};
const STAMPED = new Set(["expenses", "todos", "recurring", "events", "inflows", "ideas"]);
const NO_ID = new Set(["pending_reviews", "alert_cards", "alert_own_payees"]);
// Unique keys the app's error handling depends on.
const UNIQUE = { pending_reviews: "charge_id", categories: "name", cards: "name" };
// on delete restrict: [child table, column]
const RESTRICT = {
  categories: [["expenses", "category_id"], ["recurring", "category_id"]],
  cards: [["expenses", "card_id"], ["recurring", "card_id"]],
  recurring: [["expenses", "recurring_id"]],
};
// on delete set null: [child table, column]
const SET_NULL = {
  expenses: [["pending_reviews", "expense_id"]],
  inflows: [["pending_reviews", "inflow_id"]],
  recurring: [["pending_reviews", "recurring_id"]],
  cards: [["alert_cards", "card_id"], ["alert_cards", "foreign_card_id"]],
};
const JOINS = { categories: "category_id", cards: "card_id" };

const pgError = (code, message) => ({ code, message, details: null, hint: null });

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// Postgres compares numerics as numbers; the app sends amounts as
// numbers or numeric strings, so compare those as numbers too.
const numeric = (v) => (typeof v === "number" ? v : typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : null);
function compare(a, b) {
  const na = numeric(a);
  const nb = numeric(b);
  if (na !== null && nb !== null) return na - nb;
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}
const same = (a, b) => a != null && b != null && compare(a, b) === 0;

// "id, name, categories(name, icon)" → ["id", "name", {join, cols}]
function parseColumns(text) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const ch of text) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else current += ch;
  }
  if (current.trim()) parts.push(current.trim());
  return parts.map((p) => {
    const m = p.match(/^(\w+)\((.*)\)$/s);
    return m ? { join: m[1], cols: parseColumns(m[2]) } : p;
  });
}

function filterFromText(expr) {
  const m = expr.match(/^(\w+)\.(eq|neq|gte|lte|gt|lt|in|is)\.(.*)$/);
  if (!m) throw new Error(`demo: unsupported filter ${expr}`);
  const [, col, op, raw] = m;
  if (op === "in") {
    const values = raw.replace(/^\(|\)$/g, "").split(",");
    return (r) => values.some((v) => same(r[col], v));
  }
  if (op === "is") return (r) => (raw === "null" ? r[col] == null : String(r[col]) === raw);
  return OPS[op](col, raw);
}

const OPS = {
  eq: (c, v) => (r) => same(r[c], v),
  neq: (c, v) => (r) => r[c] != null && !same(r[c], v),
  gte: (c, v) => (r) => r[c] != null && compare(r[c], v) >= 0,
  lte: (c, v) => (r) => r[c] != null && compare(r[c], v) <= 0,
  gt: (c, v) => (r) => r[c] != null && compare(r[c], v) > 0,
  lt: (c, v) => (r) => r[c] != null && compare(r[c], v) < 0,
};

class Query {
  constructor(db, table) {
    this.db = db;
    this.table = table;
    this.action = "select";
    this.columns = "*";
    this.filters = [];
    this.orders = [];
    this.window = null;
    this.count = null;
    this.head = false;
    this.returning = null;
  }

  select(columns = "*", options = {}) {
    if (this.action === "select") {
      this.columns = columns;
      this.count = options.count ?? null;
      this.head = Boolean(options.head);
    } else this.returning = columns;
    return this;
  }
  insert(rows) {
    this.action = "insert";
    this.payload = Array.isArray(rows) ? rows : [rows];
    return this;
  }
  update(fields) {
    this.action = "update";
    this.payload = fields;
    return this;
  }
  delete() {
    this.action = "delete";
    return this;
  }
  eq(c, v) { this.filters.push(OPS.eq(c, v)); return this; }
  neq(c, v) { this.filters.push(OPS.neq(c, v)); return this; }
  gte(c, v) { this.filters.push(OPS.gte(c, v)); return this; }
  lte(c, v) { this.filters.push(OPS.lte(c, v)); return this; }
  gt(c, v) { this.filters.push(OPS.gt(c, v)); return this; }
  lt(c, v) { this.filters.push(OPS.lt(c, v)); return this; }
  in(c, values) { this.filters.push((r) => values.some((v) => same(r[c], v))); return this; }
  is(c, v) { this.filters.push((r) => (v === null ? r[c] == null : r[c] === v)); return this; }
  not(c, op, v) {
    const keep = op === "is" ? (r) => (v === null ? r[c] == null : r[c] === v) : OPS[op](c, v);
    this.filters.push((r) => !keep(r));
    return this;
  }
  or(text) {
    const tests = text.split(/,(?![^(]*\))/).map(filterFromText);
    this.filters.push((r) => tests.some((t) => t(r)));
    return this;
  }
  order(column, { ascending = true, nullsFirst } = {}) {
    // Postgres: nulls last when ascending, first when descending
    this.orders.push({ column, ascending, nullsFirst: nullsFirst ?? !ascending });
    return this;
  }
  range(from, to) {
    this.window = [from, to];
    return this;
  }

  then(resolve, reject) {
    return Promise.resolve()
      .then(() => this.db.run(this))
      .then(resolve, reject);
  }
}

class DemoDb {
  constructor(auth) {
    this.auth = auth;
    this.state = readStore(DATA_KEY);
    // Sample data goes stale (the alerts age, the bills fall behind), so
    // it is rebuilt after two days, or a week if the visitor changed
    // something, and whenever the seed itself has changed.
    const age = this.state ? Date.now() - Date.parse(this.state.seededAt) : 0;
    const stale = this.state && (this.state.seedVersion !== SEED_VERSION || age > (this.state.touched ? 7 : 2) * 86400000);
    if (!this.state?.tables || stale) {
      this.state = { ...buildSeed(new Date(), DEMO_USERS), seedVersion: SEED_VERSION };
      this.save(false);
    }
  }

  save(touched = true) {
    if (touched) this.state.touched = true;
    writeStore(DATA_KEY, this.state);
  }

  rows(table) {
    return (this.state.tables[table] ??= []);
  }

  matching(q) {
    return this.rows(q.table).filter((r) => q.filters.every((f) => f(r)));
  }

  shape(row, columns) {
    const out = {};
    for (const col of parseColumns(columns)) {
      if (col === "*") Object.assign(out, row);
      else if (typeof col === "string") out[col] = row[col] ?? null;
      else {
        const target = this.rows(col.join).find((r) => r.id === row[JOINS[col.join]]);
        out[col.join] = target ? this.shape(target, col.cols.join(",")) : null;
      }
    }
    return out;
  }

  fill(table, fields) {
    const row = { ...DEFAULTS[table], ...fields };
    if (!NO_ID.has(table)) row.id = this.state.seq[table] = (this.state.seq[table] ?? 0) + 1;
    const uid = this.auth.uid();
    const now = new Date().toISOString();
    if (STAMPED.has(table)) {
      row.created_by ??= uid;
      row.created_at ??= now;
    }
    if (table === "expenses") row.date ??= todayIso();
    if (table === "pending_reviews") {
      if (!("reviewed_by" in fields)) row.reviewed_by = uid;
      row.reviewed_at ??= now;
    }
    return row;
  }

  checkUnique(table, row, except = null) {
    const key = UNIQUE[table];
    if (!key) return null;
    const clash = this.rows(table).some((r) => r !== except && same(r[key], row[key]));
    return clash ? pgError("23505", `duplicate key value violates unique constraint "${table}_${key}_key"`) : null;
  }

  insert(table, fields) {
    const row = this.fill(table, fields);
    const clash = this.checkUnique(table, row);
    if (clash) throw clash;
    this.rows(table).push(row);
    return row;
  }

  remove(table, row) {
    for (const [child, col] of RESTRICT[table] ?? []) {
      if (this.rows(child).some((r) => r[col] === row.id)) {
        throw pgError("23503", `update or delete on table "${table}" violates foreign key constraint on table "${child}"`);
      }
    }
    this.drop(table, row);
  }

  // The delete itself, with the links that point at it set to null.
  drop(table, row) {
    if (!row) return;
    for (const [child, col] of SET_NULL[table] ?? []) {
      for (const r of this.rows(child)) if (r[col] === row.id) r[col] = null;
    }
    this.state.tables[table] = this.rows(table).filter((r) => r !== row);
  }

  run(q) {
    if (!this.auth.uid()) return { data: null, error: pgError("42501", "permission denied: sign in first") };
    // a write is all or nothing, like a single statement in Postgres
    const before = q.action === "select" ? null : JSON.stringify(this.state);
    try {
      return this.execute(q);
    } catch (error) {
      if (before) this.state = JSON.parse(before);
      if (error?.code) return { data: null, error, count: null };
      throw error;
    }
  }

  execute(q) {
    if (q.action === "insert") {
      const added = q.payload.map((fields) => this.insert(q.table, fields));
      this.save();
      return { data: q.returning ? added.map((r) => this.shape(r, q.returning)) : null, error: null };
    }
    if (q.action === "update") {
      for (const row of this.matching(q)) {
        const next = { ...row, ...q.payload };
        const clash = this.checkUnique(q.table, next, row);
        if (clash) throw clash;
        Object.assign(row, q.payload);
      }
      this.save();
      return { data: null, error: null };
    }
    if (q.action === "delete") {
      for (const row of this.matching(q)) this.remove(q.table, row);
      this.save();
      return { data: null, error: null };
    }

    let rows = this.matching(q);
    const count = rows.length;
    if (q.head) return { data: null, error: null, count };
    rows = [...rows].sort((a, b) => {
      for (const o of q.orders) {
        const av = a[o.column];
        const bv = b[o.column];
        if (av == null || bv == null) {
          if (av == null && bv == null) continue;
          return (av == null) === o.nullsFirst ? -1 : 1;
        }
        const c = compare(av, bv);
        if (c !== 0) return o.ascending ? c : -c;
      }
      return 0;
    });
    if (q.window) rows = rows.slice(q.window[0], q.window[1] + 1);
    return { data: rows.map((r) => this.shape(r, q.columns)), error: null, count: q.count ? count : null };
  }

  // ── the database functions in db/setup.sql, same rules ─────────────

  rpc(name, args) {
    if (!this.auth.uid()) return { data: null, error: pgError("42501", "sign in first") };
    const fn = RPC[name];
    if (!fn) return { data: null, error: pgError("42883", `function ${name} does not exist`) };
    // all or nothing, like a transaction
    const before = JSON.stringify(this.state);
    try {
      const data = fn(this, args, this.auth.uid());
      this.save();
      return { data: data ?? null, error: null };
    } catch (error) {
      this.state = JSON.parse(before);
      if (error?.code) return { data: null, error };
      return { data: null, error: pgError("P0001", error.message) };
    }
  }
}

const find = (db, table, id) => db.rows(table).find((r) => r.id === id);
const reviewOf = (db, chargeId) => db.rows("pending_reviews").find((r) => r.charge_id === chargeId);
const alreadyDealt = () => pgError("23505", "already dealt with on the other phone");
const shop = (s) => (s ?? "").replace(/^ +| +$/g, "").toUpperCase();

function advance(db, r, update) {
  const following = nextDue(r.next_due, r.cadence, r.anchor_day);
  const ends = r.cadence === "once" || (r.end_date != null && following > r.end_date);
  Object.assign(r, update, ends ? { active: false, next_due: null } : { next_due: following });
  return ends ? null : following;
}

const RPC = {
  reassign_and_delete_category(db, { from_id, to_id }) {
    if (from_id === to_id) throw new Error("target category must differ");
    if (!find(db, "categories", to_id)) throw new Error("target category does not exist");
    for (const t of ["expenses", "recurring"]) {
      for (const r of db.rows(t)) if (r.category_id === from_id) r.category_id = to_id;
    }
    db.state.tables.categories = db.rows("categories").filter((c) => c.id !== from_id);
  },

  confirm_recurring(db, { p_id, p_amount, p_expected_due }) {
    const r = find(db, "recurring", p_id);
    if (!r) throw new Error(`recurring item ${p_id} not found`);
    if (!r.active) throw new Error(`recurring item ${p_id} is not running`);
    if (r.next_due !== p_expected_due) {
      throw pgError("40001", `already confirmed — ${r.name} is now due ${r.next_due}`);
    }
    const e = db.insert("expenses", {
      amount: Number(p_amount), category_id: r.category_id, paid_by: r.paid_by,
      date: r.next_due, note: r.name, card_id: r.card_id, recurring_id: r.id,
    });
    advance(db, r, { last_confirmed: r.next_due, amount: Number(p_amount) });
    return e.id;
  },

  skip_recurring(db, { p_id, p_expected_due }) {
    const r = find(db, "recurring", p_id);
    if (!r || !r.active) throw new Error(`recurring item ${p_id} is not running`);
    if (r.next_due !== p_expected_due) {
      throw pgError("40001", `already moved on — ${r.name} is now due ${r.next_due}`);
    }
    return advance(db, r, {});
  },

  approve_pending_charge(db, a) {
    const c = find(db, "pending_charges", a.p_charge_id);
    if (!c || c.kind !== "charge") throw new Error(`alert ${a.p_charge_id} is not a charge`);
    if (reviewOf(db, c.id)) throw alreadyDealt();
    const e = db.insert("expenses", {
      amount: Number(a.p_amount), card_charged: a.p_card_charged == null ? null : Number(a.p_card_charged),
      category_id: a.p_category_id, card_id: a.p_card_id, paid_by: a.p_paid_by, date: a.p_date, note: a.p_note,
    });
    db.insert("pending_reviews", { charge_id: c.id, outcome: "approved", expense_id: e.id });
    return e.id;
  },

  settle_reversal(db, { p_reversal_id, p_charge_id }, who) {
    const r = find(db, "pending_charges", p_reversal_id);
    const c = find(db, "pending_charges", p_charge_id);
    if (!r || !c || r.kind !== "reversal" || c.kind !== "charge" || r.bank !== c.bank ||
        r.card_last4 !== c.card_last4 || r.currency !== c.currency || Number(r.amount) !== Number(c.amount) ||
        shop(r.merchant) !== shop(c.merchant) || c.emailed_at > r.emailed_at) {
      throw new Error(`alerts ${p_charge_id} and ${p_reversal_id} are not a charge and its cancellation`);
    }
    if (reviewOf(db, p_reversal_id) || db.rows("pending_reviews").some((x) => x.partner_id === p_charge_id)) {
      throw alreadyDealt();
    }
    const cr = reviewOf(db, p_charge_id);
    if (!cr) {
      db.insert("pending_reviews", { charge_id: p_charge_id, outcome: "cleared", partner_id: p_reversal_id, reviewed_by: who });
    } else if (cr.outcome === "approved" && cr.expense_id != null) {
      db.drop("expenses", find(db, "expenses", cr.expense_id));
      db.insert("pending_reviews", { charge_id: p_reversal_id, outcome: "removed", partner_id: p_charge_id, reviewed_by: who });
      return "removed";
    } else if (!["approved", "deleted"].includes(cr.outcome)) {
      throw new Error(`alert ${p_charge_id} can't be settled automatically`);
    }
    db.insert("pending_reviews", { charge_id: p_reversal_id, outcome: "cleared", partner_id: p_charge_id, reviewed_by: who });
    return "cleared";
  },

  apply_refund(db, { p_refund_id, p_charge_id, p_sgd }, who) {
    if (p_sgd == null || Number(p_sgd) <= 0) throw new Error("the refund needs an amount");
    const f = find(db, "pending_charges", p_refund_id);
    const c = find(db, "pending_charges", p_charge_id);
    if (!f || !c || f.kind !== "refund" || c.kind !== "charge" || f.bank !== c.bank ||
        f.card_last4 !== c.card_last4 || f.currency !== c.currency || Number(f.amount) > Number(c.amount) ||
        shop(f.merchant) !== shop(c.merchant)) {
      throw new Error(`alert ${p_refund_id} is not a refund of ${p_charge_id}`);
    }
    if (reviewOf(db, p_refund_id)) throw alreadyDealt();
    const cr = reviewOf(db, p_charge_id);
    if (cr?.outcome !== "approved" || cr.expense_id == null) throw new Error("the charge for this refund has no entry");
    const e = find(db, "expenses", cr.expense_id);
    const sgd = Number(p_sgd);
    const charged = Number(e.card_charged ?? e.amount);
    if (sgd >= charged) {
      db.drop("expenses", e);
      db.insert("pending_reviews", { charge_id: p_refund_id, outcome: "removed", partner_id: p_charge_id, reviewed_by: who });
      return "removed";
    }
    const newAmount = Math.max(Math.round((Number(e.amount) * (charged - sgd) / charged) * 100) / 100, 0.01);
    let newCharged = e.card_charged == null ? null : Math.round((charged - sgd) * 100) / 100;
    if (newCharged === newAmount) newCharged = null;
    Object.assign(e, { amount: newAmount, card_charged: newCharged });
    db.insert("pending_reviews", { charge_id: p_refund_id, outcome: "reduced", expense_id: e.id, partner_id: p_charge_id, reviewed_by: who });
    return "reduced";
  },

  refund_as_money_in(db, a) {
    const f = find(db, "pending_charges", a.p_refund_id);
    if (!f || f.kind !== "refund") throw new Error(`alert ${a.p_refund_id} is not a refund`);
    if (reviewOf(db, f.id)) throw alreadyDealt();
    const i = db.insert("inflows", { amount: Number(a.p_amount), date: a.p_date, whose: a.p_whose, kind: "other", note: a.p_note });
    db.insert("pending_reviews", { charge_id: f.id, outcome: "money_in", inflow_id: i.id });
    return i.id;
  },
};

class DemoAuth {
  constructor() {
    this.listeners = new Set();
    // Every visit opens on the front page, where the video is. Only a
    // refresh, or the phone bringing back a tab it had dropped, carries
    // on inside the app: so the sign-in lives with the tab, and opening
    // the link again in that tab forgets it.
    // A refresh opens the phone frame anew, so ask the page around it too.
    const how = (page) => page.performance?.getEntriesByType?.("navigation")[0]?.type;
    let arrived = how(globalThis);
    if (arrived === "navigate") arrived = how(openedPage());
    if (arrived === "navigate") writeStore(SESSION_KEY, null, "sessionStorage");
    const saved = readStore(SESSION_KEY, "sessionStorage");
    this.user = DEMO_USERS.find((u) => u.id === saved?.userId) ?? null;
    // From its Home Screen icon it opens in the app, as an app does.
    if (fromHomeScreen()) this.user ??= DEMO_USERS[0];
  }
  uid() {
    return this.user?.id ?? null;
  }
  session() {
    return this.user ? { user: this.user, access_token: "demo" } : null;
  }
  emit(event) {
    const session = this.session();
    for (const cb of this.listeners) cb(event, session);
  }
  onAuthStateChange(cb) {
    this.listeners.add(cb);
    setTimeout(() => cb("INITIAL_SESSION", this.session()), 0);
    return { data: { subscription: { unsubscribe: () => this.listeners.delete(cb) } } };
  }
  async getSession() {
    return { data: { session: this.session() }, error: null };
  }
  async getUser() {
    return { data: { user: this.user }, error: null };
  }
  // Any password works; an unknown email signs in as the first person.
  async signInWithPassword({ email }) {
    this.user = DEMO_USERS.find((u) => u.email === email?.toLowerCase()) ?? DEMO_USERS[0];
    writeStore(SESSION_KEY, { userId: this.user.id }, "sessionStorage");
    this.emit("SIGNED_IN");
    return { data: { session: this.session(), user: this.user }, error: null };
  }
  async signOut() {
    this.user = null;
    writeStore(SESSION_KEY, null, "sessionStorage");
    this.emit("SIGNED_OUT");
    return { error: null };
  }
}

export function createDemoClient() {
  const auth = new DemoAuth();
  const db = new DemoDb(auth);
  // Another tab saved or reset: reload, so the tabs never overwrite each
  // other's copy.
  globalThis.addEventListener?.("storage", (e) => {
    if (e.key === DATA_KEY || e.key === null) location.reload();
  });
  return {
    auth,
    from: (table) => new Query(db, table),
    rpc: async (name, args) => db.rpc(name, args ?? {}),
    // no card images in the demo: the app's CSS mini-cards show instead
    storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }) }) },
  };
}
