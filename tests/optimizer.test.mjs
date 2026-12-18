import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";

const require = createRequire(import.meta.url);
const optimizer = require("../optimizer.js");
const fixture = require("./fixtures/latest-optimizer.json");

const {
  buildCandidates,
  replacementValue,
  listReferences,
  defaultReference,
  needToSolvedPerWeek,
  solve,
  compare,
  encodeState,
  decodeState,
  MAX_BUDGET_CENTS,
  MAX_QTY,
} = optimizer;

const ids = (list) => list.map((item) => item.id).sort();
const qtyOf = (result, id) => (result.items.find((item) => item.id === id) || { qty: 0 }).qty;
const signature = (result) => {
  const parts = result.items
    .filter((item) => item.qty > 0)
    .map((item) => `${item.id}=${String(item.qty).padStart(2, "0")}`)
    .sort();
  return `${parts.join("|")}#${result.api ? result.api.id : ""}`;
};

function close(actual, expected, epsilon = 1e-9) {
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);
}

// ---------------------------------------------------------------------------
// buildCandidates: reset-free metrics, annual fallback, scenarios, API rates
// ---------------------------------------------------------------------------
test("buildCandidates uses observed reset-free metrics and applies score once", () => {
  const before = JSON.stringify(fixture);
  const { subscriptions } = buildCandidates(fixture, {
    billing: "monthly",
    cacheMode: "observed",
    scenario: "mid",
  });
  assert.equal(JSON.stringify(fixture), before, "input must not be mutated");
  const claude = subscriptions.find((s) => s.id === "measured-claude");
  assert.equal(claude.weeklyAttempts, 19.3);
  close(claude.weeklySolved, (19.3 * 46.9) / 100);
  assert.notEqual(claude.weeklySolved, fixture.plans.find((p) => p.id === "claude").metrics.observed.expectedSolvedWeekly);
  assert.equal(claude.priceCents, 2500);
  assert.equal(claude.maxQty, 5);
  assert.equal(claude.model.slug, "claude-opus-5-5");
  assert.equal(claude.colorVar, "chart-3");
});

test("buildCandidates uses matched5m only when mode is 5m and falls back when null", () => {
  const observed = buildCandidates(fixture, { cacheMode: "observed", scenario: "mid" });
  const five = buildCandidates(fixture, { cacheMode: "5m", scenario: "mid" });
  const claude = five.subscriptions.find((s) => s.id === "measured-claude");
  close(claude.weeklyAttempts, 17);
  close(claude.weeklySolved, (17 * 46.9) / 100);
  const codex = five.subscriptions.find((s) => s.id === "measured-codex");
  assert.equal(codex.weeklyAttempts, 13.8, "null matched5m falls back to observed");
  close(codex.weeklySolved, observed.subscriptions.find((s) => s.id === "measured-codex").weeklySolved);
  assert.equal(buildCandidates(fixture, { cacheMode: "matched5m" }).subscriptions.find((s) => s.id === "measured-claude").weeklyAttempts, 17);
});

test("buildCandidates annual pricing falls back visibly when annualUsd is null", () => {
  const { subscriptions } = buildCandidates(fixture, { billing: "annual", scenario: "mid" });
  const claude = subscriptions.find((s) => s.id === "measured-claude");
  assert.equal(claude.priceCents, 2000);
  assert.equal(claude.billingFallback, undefined);
  const codex = subscriptions.find((s) => s.id === "measured-codex");
  assert.equal(codex.priceCents, 2000, "annual falls back to monthly price");
  assert.equal(codex.billingFallback, true);
  const pro = subscriptions.find((s) => s.id === "claude-pro");
  assert.equal(pro.priceCents, 1700);
});

test("buildCandidates applies scenario multipliers to weekly attempts once", () => {
  for (const [scenario, factor] of [["low", 5], ["mid", 10], ["high", 10]]) {
    const { subscriptions } = buildCandidates(fixture, { scenario });
    const pro = subscriptions.find((s) => s.id === "chatgpt-pro-100");
    close(pro.weeklyAttempts, 13.8 * factor);
    close(pro.weeklySolved, (13.8 * factor * 48.36) / 100);
    assert.equal(pro.multiplier, factor);
  }
});

test("buildCandidates returns ok API offers with W-dependent rates", () => {
  const { apiOffers, weeksPerMonth } = buildCandidates(fixture, { scenario: "mid" });
  assert.equal(weeksPerMonth, fixture.weeksPerMonth);
  assert.ok(!ids(apiOffers).includes("kimi-k3-1-pro"), "excluded offers are omitted");
  assert.deepEqual(ids(apiOffers), ids(fixture.optimizer.apiOffers.filter((o) => o.status === "ok")));
  const deepseek = apiOffers.find((o) => o.id === "deepseek-v4-1-flash-1214");
  const expected = (28.4 / 100) / (100 * 0.363 * fixture.weeksPerMonth);
  close(deepseek.solvedPerMonthlyCent, expected);
  close(deepseek.attemptsPerMonthlyCent, 1 / (100 * 0.363 * fixture.weeksPerMonth));
  close(deepseek.solvedPerMonthlyCent, (deepseek.scorePct / 100) * deepseek.attemptsPerMonthlyCent);
  assert.equal(deepseek.status, "ok");
});

test("W conversion: doubling weeksPerMonth halves API weekly rate per cent", () => {
  const double = { ...fixture, weeksPerMonth: fixture.weeksPerMonth * 2 };
  const one = buildCandidates(fixture, {}).apiOffers.find((o) => o.id === "gpt-6-3-astra");
  const two = buildCandidates(double, {}).apiOffers.find((o) => o.id === "gpt-6-3-astra");
  close(two.solvedPerMonthlyCent, one.solvedPerMonthlyCent / 2);
  close(two.attemptsPerMonthlyCent, one.attemptsPerMonthlyCent / 2);
});

test("listReferences returns ok offers and defaultReference honours contract", () => {
  const refs = listReferences(fixture);
  assert.deepEqual(ids(refs), ids(fixture.optimizer.apiOffers.filter((o) => o.status === "ok")));
  assert.equal(defaultReference(fixture).id, "gpt-6-3-astra");
  const fallback = { optimizer: { ...fixture.optimizer, defaultReference: "missing" } };
  assert.equal(defaultReference(fallback).id, refs[0].id);
});

test("replacementValue converts solved/week to reference API $/week", () => {
  const ref = listReferences(fixture).find((r) => r.id === "gpt-6-3-astra");
  close(replacementValue(10, ref), (10 * 7.7813) / 0.4836);
  close(replacementValue(0, ref), 0);
  assert.equal(replacementValue(10, null), 0);
  close(needToSolvedPerWeek(replacementValue(12, ref), "api", ref), 12);
});

// ---------------------------------------------------------------------------
// Brute-force oracle (independent of solver internals)
// ---------------------------------------------------------------------------
function oracle(input) {
  const subs = (input.candidates.subscriptions || []).map((s) => ({ ...s }));
  const offers = (input.candidates.apiOffers || []).filter((o) => o.status === "ok");
  const subById = new Map(subs.map((s) => [s.id, s]));
  const floor = input.qualityFloorPct || 0;
  const locks = input.locks || {};
  const allowed = input.allowed || {};
  let lockCost = 0;
  let lockSolved = 0;
  for (const id of Object.keys(locks)) {
    const sub = subById.get(id);
    if (!sub) continue;
    lockCost += locks[id] * sub.priceCents;
    lockSolved += sub.scorePct >= floor ? locks[id] * sub.weeklySolved : 0;
  }
  if (lockCost > input.budgetCents) return null;
  const freeTiers = [];
  for (const id of Object.keys(allowed)) {
    if (Object.hasOwn(locks, id)) continue;
    const sub = subById.get(id);
    if (!sub || sub.priceCents <= 0 || sub.scorePct < floor) continue;
    freeTiers.push({ id, cap: Math.min(allowed[id], sub.maxQty, MAX_QTY), sub });
  }
  freeTiers.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  const offer = offers
    .filter((o) => (input.apiAllowed || []).includes(o.id) && o.scorePct >= floor && o.solvedPerMonthlyCent > 0)
    .sort((a, b) => b.solvedPerMonthlyCent - a.solvedPerMonthlyCent || (a.id < b.id ? -1 : 1))[0];
  const rate = offer ? offer.solvedPerMonthlyCent : 0;
  const allIds = [...new Set([...Object.keys(locks), ...freeTiers.map((t) => t.id)])].sort();

  const lockQuantities = Object.fromEntries(Object.entries(locks).filter(([, qty]) => qty > 0));

  function signatureOf(quantities, apiCents) {
    const merged = { ...lockQuantities, ...quantities };
    const parts = allIds
      .filter((id) => (merged[id] || 0) > 0)
      .map((id) => `${id}=${String(merged[id]).padStart(2, "0")}`);
    return `${parts.join("|")}#${apiCents > 0 && offer ? offer.id : ""}`;
  }

  let best = null;
  const quantities = {};
  function consider(index, spend, solved) {
    if (index < freeTiers.length) {
      const tier = freeTiers[index];
      for (let q = 0; q <= tier.cap; q++) {
        if (q) quantities[tier.id] = q;
        else delete quantities[tier.id];
        consider(index + 1, spend + q * tier.sub.priceCents, solved + q * tier.sub.weeklySolved);
      }
      return;
    }
    if (spend > input.budgetCents - lockCost) return;
    const remaining = input.budgetCents - lockCost - spend;
    let apiCents = 0;
    let feasible = true;
    if (input.goal === "cover") {
      const gap = input.needSolvedPerWeek - (lockSolved + solved);
      if (gap > 0) {
        if (!(rate > 0)) feasible = false;
        else {
          const needed = Math.max(1, Math.ceil(gap / rate));
          apiCents = Math.min(needed, remaining);
          if (needed > remaining) feasible = false;
        }
      }
    } else if (rate > 0) {
      if (input.capSolvedPerWeek != null) {
        const gap = input.capSolvedPerWeek - (lockSolved + solved);
        if (gap > 0) apiCents = Math.min(remaining, Math.max(1, Math.ceil(gap / rate)));
      } else apiCents = remaining;
    }
    const weeklySolved = lockSolved + solved + apiCents * rate;
    const objective = input.goal === "max" && input.capSolvedPerWeek != null
      ? Math.min(input.capSolvedPerWeek, weeklySolved)
      : weeklySolved;
    const total = lockCost + spend + apiCents;
    const candidate = {
      quantities: { ...quantities },
      apiCents,
      total,
      weeklySolved,
      objective,
      capacity: lockSolved + solved + remaining * rate,
      feasible,
      signature: signatureOf(quantities, apiCents),
    };
    if (!best) {
      best = candidate;
      return;
    }
    if (input.goal === "max") {
      const key = [candidate.objective, -candidate.total, candidate.capacity];
      const bestKey = [best.objective, -best.total, best.capacity];
      for (let i = 0; i < key.length; i++) {
        if (key[i] !== bestKey[i]) {
          if (key[i] > bestKey[i]) best = candidate;
          return;
        }
      }
    } else {
      if (candidate.feasible !== best.feasible) {
        if (candidate.feasible) best = candidate;
        return;
      }
      if (candidate.feasible) {
        if (candidate.total !== best.total) {
          if (candidate.total < best.total) best = candidate;
          return;
        }
        if (candidate.weeklySolved !== best.weeklySolved) {
          if (candidate.weeklySolved > best.weeklySolved) best = candidate;
          return;
        }
      } else {
        const short = input.needSolvedPerWeek - candidate.weeklySolved;
        const bestShort = input.needSolvedPerWeek - best.weeklySolved;
        if (short !== bestShort) {
          if (short < bestShort) best = candidate;
          return;
        }
        if (candidate.weeklySolved !== best.weeklySolved) {
          if (candidate.weeklySolved > best.weeklySolved) best = candidate;
          return;
        }
        if (candidate.total !== best.total) {
          if (candidate.total < best.total) best = candidate;
          return;
        }
      }
    }
    if (candidate.signature < best.signature) best = candidate;
  }
  consider(0, 0, 0);
  return best;
}

function rand(state, max) {
  state.x = (state.x * 1664525 + 1013904223) >>> 0;
  return state.x % max;
}

function randomCase(seed) {
  const state = { x: seed >>> 0 };
  const count = 1 + rand(state, 4);
  const subscriptions = [];
  for (let i = 0; i < count; i++) {
    subscriptions.push({
      id: `tier-${String.fromCharCode(97 + i)}`,
      priceCents: 1 + rand(state, 12),
      weeklyAttempts: rand(state, 20),
      weeklySolved: rand(state, 20),
      scorePct: rand(state, 101),
      maxQty: 1 + rand(state, 3),
    });
  }
  const apiOffers = [
    {
      id: "api-a",
      status: "ok",
      scorePct: rand(state, 101),
      costPerTaskUsd: 1,
      solvedPerMonthlyCent: rand(state, 4) / 10,
      attemptsPerMonthlyCent: 0.1,
    },
    {
      id: "api-b",
      status: "ok",
      scorePct: rand(state, 101),
      costPerTaskUsd: 1,
      solvedPerMonthlyCent: rand(state, 4) / 10,
      attemptsPerMonthlyCent: 0.1,
    },
  ];
  const allowed = {};
  for (const sub of subscriptions) allowed[sub.id] = rand(state, 4);
  const locks = {};
  if (rand(state, 3) === 0) {
    const sub = subscriptions[rand(state, subscriptions.length)];
    locks[sub.id] = rand(state, 3);
  }
  const goal = rand(state, 2) === 0 ? "max" : "cover";
  return {
    input: {
      candidates: { subscriptions, apiOffers },
      budgetCents: rand(state, 35),
      allowed,
      locks,
      apiAllowed: rand(state, 4) === 0 ? [] : ["api-a", "api-b"],
      qualityFloorPct: rand(state, 4) === 0 ? 50 : 0,
      goal,
      needSolvedPerWeek: rand(state, 30),
      capSolvedPerWeek: rand(state, 3) === 0 ? rand(state, 30) : undefined,
    },
    seed,
  };
}

test("solve matches exhaustive enumeration on 300 seeded randomized portfolios", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const { input } = randomCase(seed);
    const expected = oracle(input);
    if (!expected) continue;
    const actual = solve(input);
    assert.deepEqual(actual.errors, [], `seed ${seed}: ${actual.errors}`);
    if (input.goal === "max") {
      const capped = input.capSolvedPerWeek != null ? Math.min(input.capSolvedPerWeek, expected.weeklySolved) : expected.weeklySolved;
      const actualObjective = input.capSolvedPerWeek != null ? Math.min(input.capSolvedPerWeek, actual.weeklySolved) : actual.weeklySolved;
      close(actualObjective, capped, 1e-8);
    } else {
      assert.equal(actual.feasible, expected.feasible, `seed ${seed} feasible`);
      if (expected.feasible) close(actual.totalCostCents, expected.total, 1e-8);
      else close(actual.shortfall, Math.max(0, input.needSolvedPerWeek - expected.weeklySolved), 1e-8);
    }
    assert.equal(actual.totalCostCents, expected.total, `seed ${seed} cost`);
    close(actual.weeklySolved, expected.weeklySolved, 1e-8);
    assert.equal(signature(actual), expected.signature, `seed ${seed} selection`);
    for (const sub of input.candidates.subscriptions) {
      const expectedFree = expected.quantities[sub.id] || 0;
      const actualFree = qtyOf(actual, sub.id) - (input.locks[sub.id] || 0);
      assert.equal(actualFree, expectedFree, `seed ${seed} ${sub.id}`);
    }
    assert.equal(actual.api ? actual.api.costCents : 0, expected.apiCents, `seed ${seed} api cents`);
  }
});

// ---------------------------------------------------------------------------
// Boundary and semantic cases
// ---------------------------------------------------------------------------
test("budget 0 and empty selection return empty feasible result", () => {
  const result = solve({
    candidates: buildCandidates(fixture, { scenario: "mid" }),
    budgetCents: 0,
    allowed: {},
    locks: {},
    apiAllowed: [],
    qualityFloorPct: 0,
    goal: "max",
  });
  assert.deepEqual(result, {
    feasible: true,
    items: [],
    api: null,
    totalCostCents: 0,
    weeklySolved: 0,
    weeklyAttempts: 0,
    shortfall: 0,
    errors: [],
  });
});

test("cent rounding uses exact costs and annual fallback", () => {
  const candidates = {
    subscriptions: [
      { id: "a", priceCents: 1999, weeklyAttempts: 3, weeklySolved: 2, scorePct: 50, maxQty: 2 },
      { id: "b", priceCents: 2000, weeklyAttempts: 2, weeklySolved: 1.5, scorePct: 50, maxQty: 2 },
    ],
    apiOffers: [],
  };
  const result = solve({ candidates, budgetCents: 3998, allowed: { a: 2, b: 2 }, locks: {}, apiAllowed: [], goal: "max" });
  assert.equal(result.totalCostCents, 3998);
  assert.equal(qtyOf(result, "a"), 2);
  assert.equal(qtyOf(result, "b"), 0);
  close(result.weeklySolved, 4);
});

test("no API means rate 0 and unspent budget is not charged", () => {
  const candidates = {
    subscriptions: [{ id: "a", priceCents: 500, weeklyAttempts: 4, weeklySolved: 3, scorePct: 50, maxQty: 1 }],
    apiOffers: [{ id: "api", status: "ok", scorePct: 100, solvedPerMonthlyCent: 0, attemptsPerMonthlyCent: 1 }],
  };
  const result = solve({
    candidates,
    budgetCents: 2000,
    allowed: { a: 1 },
    locks: {},
    apiAllowed: ["api"],
    qualityFloorPct: 0,
    goal: "max",
  });
  assert.equal(result.api, null);
  assert.equal(result.totalCostCents, 500);
  close(result.weeklySolved, 3);
});

test("infeasible cover need reports shortfall and never throws", () => {
  const candidates = {
    subscriptions: [{ id: "a", priceCents: 100, weeklyAttempts: 1, weeklySolved: 1, scorePct: 50, maxQty: 1 }],
    apiOffers: [],
  };
  const result = solve({
    candidates,
    budgetCents: 100,
    allowed: { a: 1 },
    locks: {},
    apiAllowed: [],
    qualityFloorPct: 0,
    goal: "cover",
    needSolvedPerWeek: 5,
  });
  assert.equal(result.feasible, false);
  close(result.shortfall, 4);
  assert.deepEqual(result.errors, []);
});

test("below-floor locks are charged but contribute zero qualifying work", () => {
  const candidates = {
    subscriptions: [
      { id: "locked", priceCents: 700, weeklyAttempts: 10, weeklySolved: 9, scorePct: 30, maxQty: 2 },
      { id: "ok", priceCents: 300, weeklyAttempts: 5, weeklySolved: 4, scorePct: 60, maxQty: 2 },
    ],
    apiOffers: [],
  };
  const result = solve({
    candidates,
    budgetCents: 1000,
    allowed: { locked: 2, ok: 2 },
    locks: { locked: 1 },
    apiAllowed: [],
    qualityFloorPct: 50,
    goal: "max",
  });
  const lock = result.items.find((i) => i.id === "locked");
  assert.equal(lock.qty, 1);
  assert.equal(lock.costCents, 700);
  assert.equal(lock.weeklySolved, 0);
  assert.equal(lock.weeklyAttempts, 10);
  assert.equal(result.totalCostCents, 1000);
  assert.equal(qtyOf(result, "ok"), 1);
  close(result.weeklySolved, 4);
});

test("cover buys only the cents needed and respects the budget", () => {
  const candidates = {
    subscriptions: [{ id: "a", priceCents: 333, weeklyAttempts: 10, weeklySolved: 4, scorePct: 50, maxQty: 1 }],
    apiOffers: [{ id: "api", status: "ok", scorePct: 50, solvedPerMonthlyCent: 0.3, attemptsPerMonthlyCent: 0.2 }],
  };
  const result = solve({
    candidates,
    budgetCents: 1000,
    allowed: { a: 1 },
    locks: {},
    apiAllowed: ["api"],
    qualityFloorPct: 0,
    goal: "cover",
    needSolvedPerWeek: 6,
  });
  assert.equal(result.feasible, true);
  assert.equal(result.api.costCents, 20);
  assert.equal(result.totalCostCents, 20);
  close(result.weeklySolved, 6);
});

test("cap limits useful output and can leave budget unspent", () => {
  const candidates = {
    subscriptions: [{ id: "a", priceCents: 100, weeklyAttempts: 10, weeklySolved: 4, scorePct: 50, maxQty: 2 }],
    apiOffers: [{ id: "api", status: "ok", scorePct: 50, solvedPerMonthlyCent: 0.5, attemptsPerMonthlyCent: 0.2 }],
  };
  const result = solve({
    candidates,
    budgetCents: 1000,
    allowed: { a: 2 },
    locks: {},
    apiAllowed: ["api"],
    qualityFloorPct: 0,
    goal: "max",
    capSolvedPerWeek: 5,
  });
  assert.equal(result.totalCostCents, 10);
  close(result.weeklySolved, 5);
  assert.equal(result.api.costCents, 10);
});

test("locks over budget and invalid inputs return error codes without throwing", () => {
  const candidates = {
    subscriptions: [{ id: "a", priceCents: 500, weeklyAttempts: 1, weeklySolved: 1, scorePct: 50, maxQty: 2 }],
    apiOffers: [],
  };
  const base = { candidates, budgetCents: 400, allowed: { a: 2 }, locks: { a: 1 }, apiAllowed: [], goal: "max" };
  assert.deepEqual(solve(base).errors, ["locks.overBudget"]);
  assert.ok(solve({ ...base, budgetCents: 1.5 }).errors.includes("budget.invalid"));
  assert.ok(solve({ ...base, budgetCents: MAX_BUDGET_CENTS + 1 }).errors.includes("budget.range"));
  assert.ok(solve({ ...base, locks: { nope: 1 } }).errors.includes("tier.unknown"));
  assert.ok(solve({ ...base, allowed: { a: 21 } }).errors.includes("qty.invalid"));
  assert.ok(solve({ ...base, apiAllowed: ["nope"] }).errors.includes("api.unknown"));
  assert.ok(solve({ ...base, qualityFloorPct: 101 }).errors.includes("floor.invalid"));
  assert.ok(solve({ ...base, goal: "nope" }).errors.includes("goal.invalid"));
  assert.ok(solve({ ...base, goal: "cover" }).errors.includes("need.required"));
  assert.doesNotThrow(() => solve(null));
  assert.doesNotThrow(() => solve({ candidates: null, budgetCents: "x" }));
});

// ---------------------------------------------------------------------------
// compare, scenarios, unit invariance
// ---------------------------------------------------------------------------
function scenarioLatest() {
  return {
    weeksPerMonth: 4,
    plans: [
      { id: "p", metrics: { observed: { weeklyTasks: 10 }, matched5m: null } },
      { id: "q", metrics: { observed: { weeklyTasks: 10 }, matched5m: null } },
    ],
    optimizer: {
      defaultReference: "api",
      tiers: [
        {
          id: "a", basePlan: "p", monthlyUsd: 10, annualUsd: null, maxQty: 3,
          multiplier: { low: 1, mid: 10, high: 10 },
          model: { slug: "m", scorePct: 100 }, colorVar: "chart-1",
        },
        {
          id: "b", basePlan: "q", monthlyUsd: 10, annualUsd: null, maxQty: 3,
          multiplier: { low: 9, mid: 9, high: 9 },
          model: { slug: "m", scorePct: 100 }, colorVar: "chart-2",
        },
      ],
      apiOffers: [],
    },
  };
}

function scenarioInput(extra = {}) {
  return {
    latest: scenarioLatest(),
    billing: "monthly",
    cacheMode: "observed",
    scenario: "mid",
    budgetCents: 1000,
    allowed: { a: 3, b: 3 },
    locks: {},
    apiAllowed: [],
    qualityFloorPct: 0,
    goal: "max",
    ...extra,
  };
}

test("compare re-optimizes scenarios, evaluates fixed mid, and stable requires identity", () => {
  const compared = compare(scenarioInput());
  assert.equal(compared.best.items[0].id, "a");
  assert.equal(compared.scenarios.low.optimized.items[0].id, "b");
  assert.equal(compared.scenarios.mid.optimized.items[0].id, "a");
  assert.equal(compared.scenarios.high.optimized.items[0].id, "a");
  assert.equal(compared.stable, false);
  const fixedLow = compared.scenarios.low.fixedMid;
  assert.equal(fixedLow.items[0].id, "a");
  close(fixedLow.weeklySolved, 10);
  close(compared.scenarios.mid.fixedMid.weeklySolved, 100);
  assert.deepEqual(compared.scenarioRanges.fixedMidWeeklySolved, { min: 10, max: 100 });
  assert.deepEqual(compared.ranges.fixedMidWeeklySolved, { min: 10, max: 100 });
  assert.equal(compared.alternatives.length, 2);
  assert.equal(compared.apiOnly.available, false);
  assert.equal(compared.singleTier.available, true);
});

test("compare stable is true when quantities, API id and spend are identical", () => {
  const latest = scenarioLatest();
  latest.optimizer.tiers[0].multiplier = { low: 2, mid: 2, high: 2 };
  latest.optimizer.tiers[1].multiplier = { low: 1, mid: 1, high: 1 };
  const compared = compare(scenarioInput({ latest }));
  assert.equal(compared.stable, true);
  assert.equal(compared.scenarios.low.optimized.totalCostCents, compared.scenarios.high.optimized.totalCostCents);
});

test("compare marks duplicate alternatives under identical locks", () => {
  const latest = scenarioLatest();
  latest.optimizer.apiOffers = [
    {
      id: "api",
      status: "ok",
      scorePct: 100,
      costPerTaskUsd: 1,
      solvedPerMonthlyCent: 0.01,
      attemptsPerMonthlyCent: 0.01,
    },
  ];
  const compared = compare(
    scenarioInput({
      latest,
      budgetCents: 0,
      allowed: {},
      apiAllowed: ["api"],
    })
  );
  assert.equal(compared.apiOnly.available, true);
  assert.equal(compared.apiOnly.duplicate, true);
});

test("unit invariance: API-dollar need converts to same winning purchase", () => {
  const latest = scenarioLatest();
  const ref = { id: "ref", scorePct: 50, costPerTaskUsd: 2 };
  const tasksNeed = 37;
  const apiNeed = replacementValue(tasksNeed, ref);
  const base = scenarioInput({
    latest,
    goal: "cover",
    needSolvedPerWeek: tasksNeed,
    budgetCents: 10000,
  });
  const fromApi = solve({ ...base, needSolvedPerWeek: needToSolvedPerWeek(apiNeed, "api", ref) });
  const fromTasks = solve(base);
  assert.deepEqual(fromApi, fromTasks);
  assert.equal(qtyOf(fromApi, "a"), qtyOf(fromTasks, "a"));
});

// ---------------------------------------------------------------------------
// Hash state
// ---------------------------------------------------------------------------
test("hash round-trips explicit settings and never includes usage data", () => {
  const state = {
    budgetCents: 12345,
    billing: "annual",
    cacheMode: "5m",
    unit: "api",
    reference: "gpt-6-3-astra",
    goal: "cover",
    need: 42.5,
    qualityFloorPct: 30,
    allowed: { "claude-pro": 3, "measured-codex": 2 },
    locks: { "measured-claude": 1 },
    weeklyTasks: 999,
    observed: { secret: true },
  };
  const encoded = encodeState(state);
  assert.ok(!encoded.includes("weeklyTasks"));
  assert.ok(!encoded.includes("observed"));
  assert.ok(!encoded.includes("secret"));
  const decoded = decodeState(`#optimizer?${encoded}`);
  assert.deepEqual(decoded, {
    budgetCents: 12345,
    billing: "annual",
    cacheMode: "5m",
    unit: "api",
    reference: "gpt-6-3-astra",
    goal: "cover",
    need: 42.5,
    qualityFloorPct: 30,
    allowed: { "claude-pro": 3, "measured-codex": 2 },
    locks: { "measured-claude": 1 },
  });
  assert.deepEqual(decodeState(encoded), decoded);
});

test("hash decoding validates, clamps, and survives malformed input", () => {
  const decoded = decodeState(
    "#optimizer?b=999999&bill=annual&cache=5m&unit=api&goal=cover&need=-4&floor=130&ref=x&allow=%5B%5B%22a%22%2C99%5D%2C%5B%22b%22%2C-2%5D%5D&lock=%5B%5B%22c%22%2C2%5D%5D"
  );
  assert.equal(decoded.budgetCents, MAX_BUDGET_CENTS);
  assert.equal(decoded.need, 0);
  assert.equal(decoded.qualityFloorPct, 100);
  assert.deepEqual(decoded.allowed, { a: MAX_QTY, b: 0 });
  assert.deepEqual(decoded.locks, { c: 2 });
  const malformed = decodeState("#optimizer?allow=%7Bnope&lock=%5B%5B%22__proto__%22%2C3%5D%5D");
  assert.deepEqual(malformed.allowed, {});
  assert.deepEqual(malformed.locks, {});
  assert.equal(decodeState("").budgetCents, 10000);
  assert.equal(decodeState("#optimizer?b=-3").budgetCents, 0);
  assert.equal(decodeState("#optimizer?b=12.345").budgetCents, 1235);
  const clamped = decodeState(encodeState({ allowed: { a: 99 }, locks: { b: -5 } }));
  assert.deepEqual(clamped.allowed, { a: MAX_QTY });
  assert.deepEqual(clamped.locks, { b: 0 });
});

// ---------------------------------------------------------------------------
// Performance
// ---------------------------------------------------------------------------
test("worst supported input solves under 300ms", () => {
  const subscriptions = [];
  for (let i = 0; i < 12; i++) {
    subscriptions.push({
      id: `tier-${String(i).padStart(2, "0")}`,
      priceCents: 5000 + i * 1777,
      weeklyAttempts: 100 + i,
      weeklySolved: 50 + i * 3.25,
      scorePct: 10 + i,
      maxQty: 20,
    });
  }
  const allowed = {};
  for (const sub of subscriptions) allowed[sub.id] = 20;
  const input = {
    candidates: {
      subscriptions,
      apiOffers: [
        { id: "api-a", status: "ok", scorePct: 90, solvedPerMonthlyCent: 0.002, attemptsPerMonthlyCent: 0.01 },
        { id: "api-b", status: "ok", scorePct: 80, solvedPerMonthlyCent: 0.001, attemptsPerMonthlyCent: 0.01 },
      ],
    },
    budgetCents: 500000,
    allowed,
    locks: { "tier-03": 2 },
    apiAllowed: ["api-a", "api-b"],
    qualityFloorPct: 20,
    goal: "max",
  };
  const start = performance.now();
  const result = solve(input);
  const elapsed = performance.now() - start;
  assert.deepEqual(result.errors, []);
  assert.equal(result.totalCostCents, 500000);
  assert.ok(result.weeklySolved > 0);
  assert.ok(elapsed < 300, `elapsed ${elapsed.toFixed(1)}ms`);
  console.log(`    perf: ${elapsed.toFixed(1)}ms for 12 tiers x cap 20 at 500000 cents`);
});