// The demo's sample household: made-up people, cards, bills and
// spending, dated relative to the day the demo first opens so it always
// looks current. A fixed random seed gives every visitor the same data.
// Nothing here is real.

const DAY = 86400000;

function iso(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

// small deterministic generator (mulberry32)
function rng(seed) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CATEGORIES = [
  ["Groceries", "🛒"], ["Eating out", "🍜"], ["Transport", "🚌"], ["Home", "🏠"],
  ["Family", "👪"], ["Fun", "🎉"], ["Gifts", "🎁"], ["Wellness", "💆"], ["Learning", "📚"], ["Bills", "🧾"],
  ["Travel", "✈️", "lumpy"], ["Savings", "📈", "invest", true], ["Giving", "🤲", "give", true],
  ["Other", "📦"],
];

const CARDS = [
  { name: "PayNow / transfer" },
  { name: "Everyday Cashback", short_label: "Cashback", color: "#2f6f8f", cap: 1500,
    earn_types: ["groceries", "transport"], note: "Bonus cashback on groceries and transport, up to the cap each month." },
  { name: "Travel Miles Visa", short_label: "Miles", color: "#6b3a5b", cap: 1000,
    earn_types: ["dining", "online", "travel"], note: "Bonus miles on dining and online, up to the cap each month." },
  { name: "Tap Rewards", short_label: "Rewards", color: "#a8642a", cap: 500,
    earn_types: ["contactless"], note: "Bonus points on contactless payments." },
  { name: "Dining Plus", short_label: "Dining", color: "#9b3b3b", cap: 800,
    earn_types: ["dining"], note: "Bonus on restaurants and food delivery, up to the cap each month." },
  { name: "Online Rewards", short_label: "Online", color: "#2f4f7f", cap: 750,
    earn_types: ["online", "retail"], note: "Bonus points on online shopping." },
  { name: "Overseas Card", short_label: "Overseas", color: "#1f6f6a", cap: 1000,
    earn_types: ["overseas", "travel"], note: "Bonus miles on foreign-currency spend." },
  { name: "Flat Cashback", short_label: "Flat", color: "#5a6068",
    note: "A little cashback on everything, no cap. The fallback when the others are full." },
  { name: "Joint account (GIRO)", short_label: "GIRO", bills_only: true },
];

// [category, card, weekly frequency, min, max, notes]
const HABITS = [
  ["Groceries", "Everyday Cashback", 2.6, 22, 150, ["FairPrice", "Cold Storage", "Wet market", "Supermarket", null]],
  ["Eating out", "Dining Plus", 3, 10, 95, ["Hawker dinner", "Brunch", "Ramen", "Food delivery", null]],
  ["Eating out", "Travel Miles Visa", 2.5, 4, 40, ["Kopitiam", "Coffee", null, null]],
  ["Transport", "Everyday Cashback", 4.5, 2.5, 30, ["Grab", "MRT", "Bus", null]],
  ["Home", "Online Rewards", 0.6, 9, 120, ["Kitchen things", "Plants", "Storage boxes", null]],
  ["Fun", "Tap Rewards", 0.9, 12, 90, ["Movie", "Bowling", "Concert tickets", null]],
  ["Wellness", "Tap Rewards", 0.3, 20, 110, ["Pharmacy", "Massage", null]],
  ["Gifts", "Online Rewards", 0.2, 25, 120, ["Birthday gift", "Wedding gift"]],
  ["Learning", "Online Rewards", 0.15, 15, 60, ["Books", "Online course"]],
  ["Other", "Flat Cashback", 0.3, 5, 45, [null]],
];

// [name, amount, cadence, when, category, card, payer]. `when` is days
// from today to the next due date, or { day } for a bill on a fixed day
// of the month. {0} and {1} in a name stand for the two people.
// The big four (home loan, parents, insurance, town council) are what a
// typical household's month is mostly made of: with them, about 30% of
// what comes in is kept. Most of the large ones fall early in the month,
// as GIRO and allowances do after payday, so a mid-month look already
// carries them; one allowance is left waiting in Due now, for the tap.
const BILLS = [
  ["Home loan", 2000, "monthly", { day: 2 }, "Bills", "Joint account (GIRO)", 0],
  ["Allowance for {1}'s parents", 400, "monthly", { day: 1 }, "Family", "PayNow / transfer", 1],
  ["Allowance for {0}'s parents", 400, "monthly", -1, "Family", "PayNow / transfer", 0],
  ["Life & health insurance", 350, "monthly", { day: 5 }, "Bills", "Joint account (GIRO)", 1],
  ["Town council", 80, "monthly", 3, "Bills", "Joint account (GIRO)", 0],
  ["Phone plans", 36, "monthly", -2, "Bills", "Travel Miles Visa", 0],
  ["Streaming", 17.98, "monthly", 0, "Fun", "Travel Miles Visa", 1],
  ["Broadband", 44.9, "monthly", 5, "Bills", "Everyday Cashback", 1],
  ["Utilities", 132.4, "monthly", 9, "Home", "Joint account (GIRO)", 0],
  ["Gym", 79, "monthly", 13, "Wellness", "Tap Rewards", 1],
  ["Savings top-up", 600, "monthly", 6, "Savings", "PayNow / transfer", 0],
  ["Home insurance", 310, "yearly", 41, "Bills", "Joint account (GIRO)", 0],
];

// The same day `back` months earlier, held to that month's last day:
// 31 Dec back one is 30 Nov, never 1 Dec.
function monthsBefore(d, back) {
  const last = new Date(d.getFullYear(), d.getMonth() - back + 1, 0).getDate();
  return new Date(d.getFullYear(), d.getMonth() - back, Math.min(d.getDate(), last));
}

export function buildSeed(now, users) {
  const random = rng(20261219);
  const pick = (list) => list[Math.floor(random() * list.length)];
  const money = (min, max) => Math.round((min + random() * (max - min)) * 100) / 100;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const names = users.map((u) => u.user_metadata.display_name);
  const at = (d, h, m) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).toISOString();

  const seq = {};
  const next = (table) => (seq[table] = (seq[table] ?? 0) + 1);

  const categories = CATEGORIES.map(([name, icon, kind = "everyday", excluded = false], i) => ({
    id: next("categories"), name, icon, kind, excluded_from_totals: excluded, sort_order: i + 1,
  }));
  const cat = (name) => categories.find((c) => c.name === name).id;

  const cards = CARDS.map((c, i) => ({
    id: next("cards"), cap: null, note: null, earn_types: [], color: null, image: null,
    earn_review_date: null, retired: false, bills_only: false, short_label: null,
    sort_order: i + 1, ...c,
  }));
  const card = (name) => cards.find((c) => c.name === name).id;

  const expenses = [];
  const start = new Date(today.getFullYear(), today.getMonth() - 3, 1);
  const addExpense = (fields, who) => {
    const date = new Date(fields.date + "T12:00:00");
    expenses.push({
      id: next("expenses"), note: null, card_id: null, card_charged: null, recurring_id: null,
      paid_by: names[who], created_by: users[who].id,
      created_at: new Date(Math.min(date.getTime() + DAY / 3, now.getTime())).toISOString(), ...fields,
    });
  };

  // Everyday spending, day by day up to yesterday: today stays for the
  // visitor to log.
  for (let d = new Date(start); d < today; d = addDays(d, 1)) {
    for (const [category, cardName, perWeek, min, max, notes] of HABITS) {
      let chance = perWeek / 7;
      while (chance > 0) {
        if (random() < Math.min(chance, 1)) {
          addExpense({
            amount: money(min, max), category_id: cat(category), card_id: card(cardName),
            date: iso(d), note: pick(notes),
          }, random() < 0.5 ? 0 : 1);
        }
        chance -= 1;
      }
    }
  }

  // Two one-offs, so Overview has something to set aside.
  addExpense({ amount: 684, category_id: cat("Travel"), card_id: card("Travel Miles Visa"),
    date: iso(addDays(today, -52)), note: "Flights for the long weekend" }, 0);
  addExpense({ amount: 318.4, category_id: cat("Travel"), card_id: card("Overseas Card"),
    date: iso(addDays(today, -49)), note: "Hotel for the long weekend" }, 1);
  addExpense({ amount: 142.6, category_id: cat("Travel"), card_id: card("Overseas Card"),
    date: iso(addDays(today, -6)), note: "Hotel deposit for the next trip" }, 0);
  addExpense({ amount: 412.5, category_id: cat("Home"), card_id: card("Tap Rewards"),
    date: iso(addDays(today, -23)), note: "New washing machine" }, 1);
  addExpense({ amount: 150, category_id: cat("Giving"), card_id: card("PayNow / transfer"),
    date: iso(addDays(today, -15)), note: "Charity drive" }, 1);

  // Standing bills, with every past month since the start confirmed: a
  // bill due early next month reaches back four months to the first.
  const recurring = BILLS.map(([label, amount, cadence, when, category, cardName, who]) => {
    const name = label.replace(/\{(\d)\}/g, (_, i) => names[i]);
    // a fixed day still to come this month (or today) is due then;
    // one already past was logged, so it's next due next month
    const due = typeof when === "number" ? addDays(today, when)
      : when.day >= today.getDate() ? new Date(today.getFullYear(), today.getMonth(), when.day)
      : new Date(today.getFullYear(), today.getMonth() + 1, when.day);
    const step = cadence === "yearly" ? 12 : 1;
    const id = next("recurring");
    let last = null;
    for (let back = step; back <= 4; back += step) {
      const past = monthsBefore(due, back);
      if (past < start) break;
      last ??= iso(past);
      addExpense({ amount, category_id: cat(category), card_id: card(cardName), date: iso(past),
        note: name, recurring_id: id }, who);
    }
    return {
      id, name, amount, cadence, anchor_day: due.getDate(), next_due: iso(due), end_date: null,
      category_id: cat(category), card_id: card(cardName), paid_by: names[who], active: true,
      last_confirmed: last, created_by: users[who].id, created_at: start.toISOString(),
    };
  });

  // Pay sits a little over S$10,000 a month, below Singapore's median
  // household income, so the demo's money reads as typical, not as
  // anyone's. Sam's varies a little with allowances.
  const inflows = [];
  for (let back = 3; back >= 0; back--) {
    const payday = new Date(today.getFullYear(), today.getMonth() - back, 1);
    if (payday > today) continue;
    [5300, 4850 + Math.round(random() * 400)].forEach((amount, who) => inflows.push({
      id: next("inflows"), amount, date: iso(payday), whose: names[who], kind: "salary", note: null,
      created_by: users[who].id, created_at: payday.toISOString(),
    }));
  }
  inflows.push({ id: next("inflows"), amount: 120, date: iso(addDays(today, -9)), whose: names[1],
    kind: "other", note: "Sold the old bike", created_by: users[1].id, created_at: addDays(today, -9).toISOString() });

  const todo = (body, list, who, extra = {}) => ({
    id: next("todos"), body, list, author: names[who], due_date: null, urgent: false,
    done_at: null, done_by: null, created_by: users[who].id, created_at: addDays(today, -3).toISOString(), ...extra,
  });
  const todos = [
    todo("Book the aircon servicing", "todo", 0, { due_date: iso(addDays(today, 3)) }),
    todo("Renew passport", "todo", 1, { due_date: iso(addDays(today, 10)), urgent: true }),
    todo("Return the library books", "todo", 1, { done_at: addDays(today, -1).toISOString(), done_by: names[0] }),
    todo("Eggs", "shopping", 0), todo("Oat milk", "shopping", 1), todo("Dish soap", "shopping", 1),
    todo("Bananas", "shopping", 0),
    todo("Sunrise hike, then breakfast", "wish", 1), todo("Try the new omakase place", "wish", 0),
    todo("Weekend away by the sea", "wish", 1),
  ];

  const event = (title, days, time, who, note = null) => ({
    id: next("events"), title, date: iso(addDays(today, days)), at_time: time, note,
    author: names[who], created_by: users[who].id, created_at: addDays(today, -2).toISOString(),
  });
  const events = [
    event("Dinner with friends", 2, "19:30:00", 0),
    event(`Dentist (${names[1]})`, 6, "10:00:00", 1),
    event("Movie night", 12, null, 0, "Our turn to host"),
  ];

  // The bank-alert pile: three alerts waiting for a tick, from the last
  // day, as the bank-alerts function would have added them.
  const alertCards = [
    { bank: "DBS", card_last4: "0001", card_id: card("Everyday Cashback"), foreign_card_id: null, live_from: start.toISOString() },
    { bank: "Citi", card_last4: "0002", card_id: card("Travel Miles Visa"), foreign_card_id: null, live_from: start.toISOString() },
    { bank: "HSBC", card_last4: "0003", card_id: card("Tap Rewards"), foreign_card_id: card("Travel Miles Visa"), live_from: start.toISOString() },
  ];
  const alert = (bank, last4, currency, amount, merchant, hoursAgo) => {
    const when = new Date(now.getTime() - hoursAgo * 3600000);
    return {
      id: next("pending_charges"), gmail_id: `d0000000${seq.pending_charges}`, bank, kind: "charge",
      card_last4: last4, currency, amount, merchant, txn_date: iso(when), txn_time: null,
      bank_line: `A transaction of ${currency} ${amount.toFixed(2)} was made with your card ending ${last4} at ${merchant}.`,
      emailed_at: when.toISOString(), created_at: when.toISOString(),
    };
  };
  // Earlier alerts at the same shops, already approved: the pile learns
  // each shop's category from them, so the new ones arrive with a guess.
  const pendingCharges = [];
  const pendingReviews = [];
  const approvedBefore = (bank, last4, merchant, category, cardName, daysAgo, who) => {
    const day = addDays(today, -daysAgo);
    const amount = money(20, 70);
    addExpense({ amount, category_id: cat(category), card_id: card(cardName), date: iso(day), note: merchant }, who);
    const charge = alert(bank, last4, "SGD", amount, merchant, (now - day) / 3600000);
    pendingCharges.push(charge);
    pendingReviews.push({
      charge_id: charge.id, outcome: "approved", expense_id: expenses.at(-1).id, inflow_id: null,
      partner_id: null, recurring_id: null, reviewed_by: users[who].id, reviewed_at: at(day, 21, 5),
    });
  };
  approvedBefore("Citi", "0002", "SUSHI EXPRESS", "Eating out", "Travel Miles Visa", 16, 1);
  approvedBefore("DBS", "0001", "FAIRPRICE FINEST", "Groceries", "Everyday Cashback", 11, 0);

  // The three waiting for a tick, from the last day. The foreign one
  // needs its S$ amount typed: the bank bills it later at its own rate.
  // It is the oldest, so the bottom of the list: a first tap on the top
  // one should tick it.
  pendingCharges.push(
    alert("HSBC", "0003", "USD", 129, "BOOKING.COM", 23),
    alert("Citi", "0002", "SGD", 46.8, "SUSHI EXPRESS", 20),
    alert("DBS", "0001", "SGD", 63.15, "FAIRPRICE FINEST", 6),
  );

  return {
    seededAt: now.toISOString(),
    touched: false,
    seq,
    tables: {
      categories, cards, expenses, recurring, inflows, todos, events,
      pending_charges: pendingCharges, pending_reviews: pendingReviews, alert_cards: alertCards,
      alert_own_payees: [], ideas: [],
    },
  };
}
