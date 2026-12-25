// The demo's tour: five steps, under a minute, only when a visitor asks
// for it ("Show me around" on the landing page or in the footer). A
// spotlight rings one part of the screen and a bubble says what it is.
// Two steps ask the visitor to do the thing (approve an alert, save a
// coffee); the rest only point. The tour never writes data itself: the
// coffee is typed into the form, and only the visitor's Save logs it.
//
// On a PC the app is a centred column, so the bubble takes that
// column's width, and everything is placed again on scroll and resize.
// The styles live in css/styles.css: the page's CSP blocks injected ones.

import { fetchCards, fetchExpenses } from "../data.js";
import { cardSummary, cardsForTag } from "../cards-math.js";

const GAP = 14; // between the spotlight and the bubble
const PAD = 6; // spotlight beyond its target
const EDGE = 8; // nearest the bubble comes to the screen's edges

const $ = (id) => document.getElementById(id);
const visible = (el) => el && el.getClientRects().length > 0;

// The box around the visible ones among `els`, in viewport pixels.
function unionRect(els) {
  const rects = els.filter(visible).map((el) => el.getBoundingClientRect());
  if (rects.length === 0) return null;
  const top = Math.min(...rects.map((r) => r.top));
  const left = Math.min(...rects.map((r) => r.left));
  const bottom = Math.max(...rects.map((r) => r.bottom));
  const right = Math.max(...rects.map((r) => r.right));
  return { top, left, bottom, right, width: right - left, height: bottom - top };
}

// Where the bubble goes, given the spotlight and the free band of screen
// between `minTop` and `maxBottom`: below if it fits, else above, else
// over the spotlight. Over, it centres on `cover` when the step names a
// part the visitor doesn't need (a short phone, the coffee step: over
// the card picker, so the amount, Paid by and Save stay in sight), and
// otherwise sits at the top, since a card's buttons are at its foot.
// Pure, Node-tested.
export function placeBubble(spot, height, minTop, maxBottom, cover = null) {
  if (spot.bottom + GAP + height <= maxBottom) return { top: spot.bottom + GAP, side: "below" };
  if (spot.top - GAP - height >= minTop) return { top: spot.top - GAP - height, side: "above" };
  const top = cover ? cover.top + (cover.height - height) / 2 : minTop;
  return { top: Math.max(minTop, Math.min(top, maxBottom - height)), side: "over" };
}

// How far to scroll so the step reads at once: the spotlight near the
// top with room for the bubble under it, or, when the two can't both
// fit, the spotlight's end (where its button is) just clear of the tab
// bar. Pure, Node-tested.
export function scrollTarget(spot, bubbleHeight, viewTop, viewBottom, scrollY) {
  const fits = spot.height + GAP + bubbleHeight <= viewBottom - viewTop;
  const y = fits ? spot.top - viewTop : spot.bottom - viewBottom;
  return Math.max(0, Math.round(scrollY + y));
}

const pileRows = () => $("pile-list")?.querySelectorAll(".due-row").length ?? 0;
const pileTickable = () =>
  [...($("pile-list")?.querySelectorAll(".pile-tick input") ?? [])].some((box) => !box.disabled);

const COFFEE = { amount: "5.80", note: "Coffee" };

// The card for the coffee: of the ones that earn on dining, the one with
// the most of this month's cap left, as the Cards section would answer.
// Pure, Node-tested.
export function coffeeCard(expenses, cards, today) {
  return cardsForTag(cardSummary(expenses, cards, today), "dining").best;
}

function pickCard(form, value) {
  form.card_id.value = value;
  form.card_id.dispatchEvent(new Event("change", { bubbles: true }));
}

const STEPS = [
  {
    // 1: the bank's alerts. Most card spending arrives here, typed.
    title: "Most days, you don't type at all",
    enter(state) {
      $("tab-btn-money").click(); // the footer's replay can start from any tab
      state.pileStart = pileRows();
      state.canAct = pileTickable();
      if ($("pile-toggle")?.getAttribute("aria-expanded") === "false") $("pile-toggle").click();
      // only Approve counts: Delete also takes a row off the pile
      state.onApprove = () => (state.approved = true);
      $("pile-approve").addEventListener("click", state.onApprove);
    },
    target: () => (visible($("pile-card")) ? [$("pile-card")] : [document.querySelector(".form-card")]),
    body: (state) =>
      state.canAct
        ? "Your bank's alert emails land here with the amount, shop, card and category already filled in. Tick one, then Approve to log it."
        : "Your bank's alert emails land here with the amount, shop, card and category already filled in, waiting for a tick. You've cleared them all: Reset the demo in the footer brings them back.",
    // read again while waiting: with nothing left to tick, Next shows
    wait: (state) => (state.canAct && pileTickable() ? "Tick ✓, then Approve" : null),
    done: (state) => state.approved && pileRows() < state.pileStart,
    leave(state) {
      $("pile-approve").removeEventListener("click", state.onApprove);
    },
  },
  {
    // 2: typing one, for cash and anything without an alert
    title: "No alert? Typing takes seconds",
    enter(state) {
      if (!$("exp-cancel").hidden) $("exp-cancel").click(); // leave an edit or review first
      const form = $("expense-form");
      const eating = [...form.category_id.options].find((o) => o.textContent.includes("Eating out"));
      // whatever the visitor had typed, put back if they skip
      state.before = { amount: form.amount.value, category: form.category_id.value, note: form.note.value, date: form.date.value, card: form.card_id.value };
      const now = new Date();
      form.date.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
      form.amount.value = COFFEE.amount;
      form.amount.dispatchEvent(new Event("input", { bubbles: true }));
      if (eating) {
        form.category_id.value = eating.value;
        form.category_id.dispatchEvent(new Event("change", { bubbles: true }));
      }
      form.note.value = COFFEE.note;
      form.note.dispatchEvent(new Event("input", { bubbles: true }));
      state.typed = true;
      // read afresh: the alert just approved took some of a card's cap
      Promise.all([fetchExpenses(), fetchCards()]).then(([expenses, cards]) => {
        const best = coffeeCard(expenses, cards, now);
        if (best && !state.left) pickCard(form, String(best.id));
      }).catch(() => {}); // the usual card stays picked
    },
    // the amount to Save: the rest of the card is the title and messages
    target: () => [document.querySelector("label[for=exp-amount]"), $("exp-submit")],
    cover: () => $("card-picker"),
    body: () => "We've typed a $5.80 coffee. Check who paid, then Save. Sums work too: 12.5+8 = 20.50.",
    wait: () => "Save to go on",
    // Save clears the form, so an old "Saved ✓" can't count
    done: () => !$("form-saved").hidden && $("expense-form").amount.value === "",
    leave(state, finished) {
      state.left = true;
      // skipped before saving: put the form back as the visitor had it
      const form = $("expense-form");
      if (!finished && state.typed && form.amount.value === COFFEE.amount && form.note.value === COFFEE.note) {
        const { amount, category, note, date, card } = state.before;
        form.amount.value = amount;
        form.category_id.value = category;
        form.note.value = note;
        form.date.value = date;
        pickCard(form, card);
        form.amount.dispatchEvent(new Event("input", { bubbles: true }));
        form.category_id.dispatchEvent(new Event("change", { bubbles: true }));
        form.note.dispatchEvent(new Event("input", { bubbles: true }));
      }
    },
  },
  {
    // 3: which card earns most, by the caps
    title: "Which card should I use?",
    target: () => [document.querySelector(".cards-card .card-head"), $("cards-tags"), $("cards-best")],
    body: () =>
      "Every card's monthly bonus cap is counted as you log. Tap a tag like dining, and the green line names the card with the most room left.",
  },
  {
    // 4: Overview
    title: "Where the money really goes",
    enter() {
      $("tab-btn-rec").click();
    },
    target: () => [document.querySelector("#tab-rec > section")],
    body: () =>
      "A typical month, the months side by side, and big one-offs set aside so a holiday doesn't skew it. A group dinner counts at your share, never the full card charge.",
  },
  {
    // 5: the rest, and the way back
    title: "That's the tour",
    enter() {
      $("tab-btn-money").click();
    },
    fixed: true, // the tab bar doesn't scroll
    target: () => [$("tab-btn-soon"), $("tab-btn-todos"), $("tab-btn-buy")],
    body: () =>
      "Bills that repeat wait in Due now, at the top of Money, for one tap. Coming up, To-dos and To-buy are still being built 🚧. The footer replays this tour or resets the demo.",
    last: true,
  },
];

let active = null; // the running tour, so a second start can't stack

export async function startTour() {
  if (active) return;
  active = { stopped: false };
  const tour = active;
  // From the landing page the app is still loading: wait for the
  // screen the tour points at, then a moment for the alerts to arrive.
  const started = Date.now();
  let shownAt = null;
  while (!tour.stopped && Date.now() - started < 6000) {
    if (!$("app-view").hidden) {
      shownAt ??= Date.now();
      // the cards are the last to fill; a visitor may have none left
      if (document.querySelector("#cards-list > li") || Date.now() - shownAt > 1500) break;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (tour.stopped) return;
  // a visitor who went straight for the video, or for the footer's steps
  // to add the demo to their phone, sees them out first
  do {
    await new Promise((r) => setTimeout(r, 300));
  } while (document.querySelector("dialog[open]"));
  if ($("app-view").hidden) {
    active = null;
    return;
  }
  run(tour);
}

function run(tour) {
  const ring = Object.assign(document.createElement("div"), { className: "tour-ring" });
  const arrow = Object.assign(document.createElement("div"), { className: "tour-arrow" });
  const blocks = [0, 1, 2, 3].map(() => Object.assign(document.createElement("div"), { className: "tour-block" }));
  const bubble = document.createElement("div");
  bubble.className = "tour-bubble";
  bubble.setAttribute("role", "dialog");
  bubble.setAttribute("aria-live", "polite");
  bubble.setAttribute("aria-labelledby", "tour-title");
  const title = Object.assign(document.createElement("h2"), { id: "tour-title", className: "tour-title" });
  const body = Object.assign(document.createElement("p"), { className: "tour-body" });
  const row = Object.assign(document.createElement("div"), { className: "tour-row" });
  const dots = Object.assign(document.createElement("span"), { className: "tour-dots" });
  const buttons = Object.assign(document.createElement("span"), { className: "tour-btns" });
  const skip = Object.assign(document.createElement("button"), { type: "button", className: "tour-skip", textContent: "Skip" });
  const next = Object.assign(document.createElement("button"), { type: "button", className: "tour-next" });
  const wait = Object.assign(document.createElement("span"), { className: "tour-wait" });
  buttons.append(skip, wait, next);
  row.append(dots, buttons);
  bubble.append(title, body, row);
  document.body.append(ring, ...blocks, arrow, bubble);

  let index = -1;
  let state = {};
  let finishedStep = false;
  let frame = 0;

  function place() {
    frame = 0;
    if (tour.stopped) return;
    const step = STEPS[index];
    const vh = window.innerHeight;
    // scrolled right off the screen counts as nothing to point at
    const seen = unionRect(step.target().filter(Boolean));
    const r = seen && seen.bottom > 0 && seen.top < vh ? seen : null;
    const app = $("app-view");
    const pad = parseFloat(getComputedStyle(app).paddingLeft) || 16;
    const col = app.getBoundingClientRect();
    const left = Math.max(EDGE, col.left + pad);
    const width = Math.min(window.innerWidth - 2 * EDGE, col.width - 2 * pad);
    bubble.style.left = `${left}px`;
    bubble.style.width = `${width}px`;

    const bar = document.querySelector(".tab-bar").getBoundingClientRect();
    if (!r) {
      // nothing to point at (it scrolled off the screen): the bubble
      // alone over a dimmed screen that still catches taps
      ring.hidden = arrow.hidden = true;
      blocks.forEach((b, i) => (b.hidden = i > 0));
      blocks[0].classList.add("tour-dim");
      Object.assign(blocks[0].style, { left: "0px", top: "0px", width: "100%", height: "100%" });
      bubble.style.top = `${Math.max(EDGE, bar.top - EDGE - bubble.offsetHeight)}px`;
      return;
    }
    // held inside the screen, so the ring's outline always shows
    const spot = {
      top: Math.max(r.top - PAD, 4), left: Math.max(r.left - PAD, 4),
      bottom: Math.min(r.bottom + PAD, vh - 4), right: Math.min(r.right + PAD, window.innerWidth - 4),
    };
    spot.width = spot.right - spot.left;
    spot.height = spot.bottom - spot.top;
    ring.hidden = false;
    Object.assign(ring.style, {
      top: `${spot.top}px`, left: `${spot.left}px`, width: `${spot.width}px`, height: `${spot.height}px`,
    });
    // four panes around the ring catch taps outside it
    const vw = window.innerWidth;
    const panes = [
      [0, 0, vw, Math.max(0, spot.top)],
      [0, spot.bottom, vw, Math.max(0, vh - spot.bottom)],
      [0, spot.top, Math.max(0, spot.left), spot.height],
      [spot.right, spot.top, Math.max(0, vw - spot.right), spot.height],
    ];
    blocks[0].classList.remove("tour-dim");
    panes.forEach(([x, y, w, h], i) => {
      blocks[i].hidden = false;
      Object.assign(blocks[i].style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
    });

    const maxBottom = step.fixed ? vh - EDGE : bar.top - EDGE;
    const cover = step.cover?.();
    const at = placeBubble(spot, bubble.offsetHeight, EDGE, maxBottom, visible(cover) ? cover.getBoundingClientRect() : null);
    bubble.style.top = `${at.top}px`;
    arrow.hidden = at.side === "over";
    if (!arrow.hidden) {
      const x = Math.min(Math.max(spot.left + Math.min(60, spot.width / 2), left + 18), left + width - 32);
      arrow.style.left = `${x}px`;
      arrow.style.top = at.side === "below" ? `${at.top - 7}px` : `${at.top + bubble.offsetHeight - 7}px`;
    }
  }

  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(place);
  };

  // an act step shows what to do in place of Next, until it can't be
  // done; while it waits, Skip passes over just that step, and a step
  // that only points offers End tour instead
  function setWait(step) {
    const waiting = step.wait?.(state) ?? null;
    if (wait.textContent === (waiting ?? "") && wait.hidden === !waiting) return;
    wait.hidden = !waiting;
    wait.textContent = waiting ?? "";
    next.hidden = Boolean(waiting);
    skip.textContent = waiting ? "Skip" : "End tour";
  }

  function show(i) {
    if (index >= 0) STEPS[index].leave?.(state, finishedStep);
    index = i;
    state = {};
    finishedStep = false;
    const step = STEPS[i];
    step.enter?.(state);
    title.textContent = step.title;
    body.textContent = step.body(state);
    dots.replaceChildren(
      ...STEPS.map((_, n) => Object.assign(document.createElement("i"), { className: n <= i ? "on" : "" })),
      ` ${i + 1} of ${STEPS.length}`,
    );
    setWait(step);
    next.textContent = step.last ? "Done" : "Next";
    skip.hidden = Boolean(step.last);
    // after enter() has changed the page: scroll the step into view,
    // then keep placing as the scroll settles
    requestAnimationFrame(() => {
      if (tour.stopped) return;
      place();
      const r = unionRect(step.target().filter(Boolean));
      if (r && !step.fixed) {
        const bar = document.querySelector(".tab-bar").getBoundingClientRect();
        const spot = { top: r.top - PAD, bottom: r.bottom + PAD, height: r.height + 2 * PAD };
        const y = scrollTarget(spot, bubble.offsetHeight, EDGE, bar.top - EDGE, window.scrollY);
        window.scrollTo({ top: y, behavior: "smooth" });
      }
      if (!next.hidden) next.focus({ preventScroll: true });
    });
  }

  function stop() {
    if (tour.stopped) return;
    STEPS[index]?.leave?.(state, finishedStep);
    tour.stopped = true;
    active = null;
    clearInterval(poll);
    if (frame) cancelAnimationFrame(frame);
    window.removeEventListener("scroll", schedule);
    window.removeEventListener("resize", schedule);
    document.removeEventListener("keydown", onKey);
    for (const el of [ring, arrow, bubble, ...blocks]) el.remove();
  }

  function onKey(event) {
    // Escape on the video closes only the video
    if (event.key === "Escape" && !$("video-dialog").open) stop();
  }

  next.addEventListener("click", () => {
    if (STEPS[index].last) {
      stop();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else show(index + 1);
  });
  skip.addEventListener("click", () => (next.hidden && index < STEPS.length - 1 ? show(index + 1) : stop()));
  window.addEventListener("scroll", schedule, { passive: true });
  window.addEventListener("resize", schedule);
  document.addEventListener("keydown", onKey);
  // the page changes under the tour (the pile opens, a save re-renders
  // the ledger) without a scroll, and the act steps wait on the visitor
  const poll = setInterval(() => {
    const step = STEPS[index];
    if (step.done && !finishedStep && step.done(state)) {
      finishedStep = true;
      // a Skip in the pause has already moved on
      const at = index;
      setTimeout(() => !tour.stopped && index === at && show(at + 1), 600);
    } else if (!finishedStep) setWait(step);
    schedule();
  }, 250);

  show(0);
}
