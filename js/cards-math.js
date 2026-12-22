// Pure card/cap math (v1.4), Node-tested. The miles question is
// "how much has this card absorbed this month, and how much cap is
// left?" — so sums deliberately include EVERY entry on the card,
// even excluded-from-totals categories (Giving spend still earns
// miles; the exclusion flag is about household totals, not card caps).

// todayIso is optional: callers that don't care about rule staleness
// (tests of pure cap math, older call sites) get stale:false rather
// than a crash.
export function staleRule(card, todayIso) {
  return Boolean(card.earn_review_date && todayIso && card.earn_review_date < todayIso);
}

export function cardSummary(expenses, cards, monthDate, todayIso = null) {
  const mk = `${monthDate.getFullYear()}-${String(monthDate.getMonth() + 1).padStart(2, "0")}`;
  const centsByCard = new Map();
  for (const e of expenses) {
    if (e.card_id == null || !e.date.startsWith(mk)) continue;
    // v1.8: caps count what the CARD absorbed — on a group bill that's
    // the full charge (card_charged), not the household's share (amount)
    const charged = e.card_charged ?? e.amount;
    centsByCard.set(e.card_id, (centsByCard.get(e.card_id) ?? 0) + Math.round(charged * 100));
  }
  return cards.map((c) => {
    const spentCents = centsByCard.get(c.id) ?? 0;
    const capCents = c.cap == null ? null : Math.round(c.cap * 100);
    return {
      ...c,
      spentCents,
      capCents,
      remainingCents: capCents == null ? null : Math.max(0, capCents - spentCents),
      overCap: capCents != null && spentCents >= capCents,
      // v1.17: the rule this card's advice rests on has aged out. Only
      // ever a flag — the app keeps ranking the card, because "it
      // probably still earns here, but check" beats hiding a card the
      // household may well want. Silence is the failure mode being
      // fixed; replacing it with absence would just be a quieter one.
      stale: staleRule(c, todayIso),
    };
  });
}

// The picker tile's colour, from one cardSummary row. Red ("full")
// means maxed, and a few dollars of room counts as maxed: anything
// under $4.99 left. Orange ("near") is 90% of the cap and over.
// Display only: overCap, which the advice above and below rests on,
// is unchanged.
export function pickerCapTier(c) {
  if (c.capCents == null) return null;
  if (c.remainingCents < 499) return "full";
  if (c.spentCents * 10 >= c.capCents * 9) return "near";
  return null;
}

// What a screen reader says for a capped card's picker tile.
// Follows the tier, so it agrees with the look, but a card with a few
// dollars left says so — "cap reached" wouldn't be true yet. `money`
// turns dollars into text; main.js passes its own formatter.
export function pickerCapLabel(c, money) {
  if (c.overCap) return `${c.name} — bonus cap reached (${money(c.capCents / 100)})`;
  const left = money(c.remainingCents / 100);
  if (pickerCapTier(c) === "full") return `${c.name} — ${left} left, counted as maxed`;
  return `${c.name} — ${left} of cap left`;
}

// v1.18: a retired card takes no part in the advice. v1.26: nor does a
// bills-only card, which is never picked by hand, so recommending it
// answers a question nobody is asking. Both keep their spend in
// cardSummary; history is not advice.
function advised(card) {
  return !card.retired && !card.bills_only;
}

// The generic "which card should I use?" answer: the capped card with
// the most headroom left. Uncapped cards don't compete (they have no
// bonus ceiling to maximize). Null when no capped card has room.
// v1.17: a card whose rule has expired sinks below every card with a
// current one. It can still be the answer when nothing else is — a
// stale rule is usually still roughly right — but it never beats a
// card the household has actually confirmed.
// v1.18: a retired card is never the answer, whatever its numbers say.
// v1.26: nor is a bills-only one.
export function bestNextCard(summary) {
  return (
    summary
      .filter((c) => advised(c) && c.capCents != null && !c.overCap)
      .sort(
        (a, b) =>
          Number(Boolean(a.stale)) - Number(Boolean(b.stale)) ||
          b.remainingCents - a.remainingCents,
      )[0] ?? null
  );
}

// ── earn tags (v1.5): the situation-specific answer ──────────────────
// Tags are the household's own vocabulary ("dining", "contactless",
// "retail"…), typed per card — deliberately not a fixed menu, so the
// model can't be wrong about how a specific card earns; the app only
// contributes ranking and cap math.

export function normalizeTags(text) {
  const seen = new Set();
  for (const raw of (text ?? "").split(",")) {
    const tag = raw.trim().toLowerCase();
    if (tag) seen.add(tag);
  }
  return [...seen];
}

export function allTags(cards) {
  const seen = new Set();
  for (const c of cards) {
    if (!advised(c)) continue; // a retired or bills-only card adds no chips
    for (const t of c.earn_types ?? []) seen.add(t);
  }
  return [...seen].sort();
}

// Cards that earn on `tag`, ranked: open-cap matches by headroom first
// (uncapped matches after — they earn, but there's no ceiling to
// protect), cap-hit matches last (flagged, not hidden: "it earns here
// but it's full" is the warning that saves the wasted spend).
export function cardsForTag(summary, tag) {
  const matches = summary.filter((c) => advised(c) && (c.earn_types ?? []).includes(tag));
  const open = matches
    .filter((c) => !c.overCap && c.capCents != null)
    .sort(
      (a, b) =>
        Number(Boolean(a.stale)) - Number(Boolean(b.stale)) ||
        b.remainingCents - a.remainingCents,
    );
  const uncapped = matches.filter((c) => c.capCents == null);
  const full = matches.filter((c) => c.overCap);
  return { ranked: [...open, ...uncapped, ...full], best: open[0] ?? uncapped[0] ?? null };
}
