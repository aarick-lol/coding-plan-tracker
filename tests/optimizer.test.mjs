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
  close(claude.weeklyAttempts, 259.5 / 12.6132);
  close(claude.weeklySolved, 259.5 / 12.6132 * 0.581586);
  assert.equal(claude.weeklySolved.toFixed(2), "11.97");
  assert.equal(claude.priceCents, 2500);
  assert.equal(claude.maxQty, 5);
  assert.equal(claude.model.slug, "claude-code/claude-opus-5-5/max");
  assert.equal(claude.colorVar, "--chart-3");
});

test("legacy cache options never alter subscription capacity or API rates", () => {
  for (const cacheMode of ["5m", "matched5m"]) {
    assert.deepEqual(buildCandidates(fixture, { cacheMode }), buildCandidates(fixture));
  }
  assert.equal(decodeState("#optimizer?cache=5m").cacheMode, undefined);
});

test("buildCandidates annual pricing falls back visibly when annualUsd is null", () => {
  const { subscriptions } = buildCandidates(fixture, { billing: "annual", scenario: "mid" });
  const claude = subscriptions.find((s) => s.id === "measured-claude");
  assert.equal(claude.priceCents, 2000);
  assert.equal(claude.billingFallback, undefined);
  const codex = subscriptions.find((s) => s.id === "measured-codex");
  assert.equal(codex.priceCents, 2000, "annual falls back to monthly price");
  assert.equal(codex.billingFallback, true);
  const pro = subscriptions.find((s) => s.id === "anthropic-claude-pro");
  assert.equal(pro.priceCents, 1700);
});

test("buildCandidates applies scenario multipliers to weekly attempts once", () => {
  for (const [scenario, factor] of [["low", 5], ["mid", 10], ["high", 10]]) {
    const { subscriptions } = buildCandidates(fixture, { scenario });
    const pro = subscriptions.find((s) => s.id === "openai-chatgpt-pro-100");
    close(pro.weeklyAttempts, 107.1 / 6.1972 * factor);
    close(pro.weeklySolved, 107.1 / 6.1972 * factor * 0.552876);
    assert.equal(pro.multiplier, factor);
  }
});

test("buildCandidates returns ok API offers with W-dependent rates", () => {
  const { apiOffers, weeksPerMonth } = buildCandidates(fixture, { scenario: "mid" });
  assert.equal(weeksPerMonth, fixture.weeksPerMonth);
  assert.ok(!ids(apiOffers).includes("unlisted"), "excluded offers are omitted");
  assert.deepEqual(ids(apiOffers), ids(fixture.optimizer.apiOffers.filter((o) => o.status === "ok")));
  const deepseek = apiOffers.find((o) => o.id === "deepseek-v4-1-flash-1214");
  const expected = (48.99 / 100) / (100 * 0.4342 * fixture.weeksPerMonth);
  close(deepseek.solvedPerMonthlyCent, expected);
  close(deepseek.attemptsPerMonthlyCent, 1 / (100 * 0.4342 * fixture.weeksPerMonth));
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
  close(replacementValue(10, ref), (10 * 6.1972) / 0.5529);
  close(replacementValue(0, ref), 0);
  assert.equal(replacementValue(10, null), 0);
  close(replacementValue(12, ref), (12 * 6.1972) / 0.5529);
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
    if (locks[id] > 0) continue;
    const sub = subById.get(id);
    if (!sub || sub.priceCents <= 0 || sub.scorePct < floor) continue;
    freeTiers.push({ id, cap: Math.min(allowed[id], sub.maxQty, MAX_QTY), sub });
  }
  freeTiers.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  const offer = offers
    .filter((o) => input.apiMix === true && (input.apiAllowed || []).includes(o.id) && o.scorePct >= floor && o.solvedPerMonthlyCent > 0)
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
    const apiCents = rate > 0 ? remaining : 0;
    const weeklySolved = lockSolved + solved + apiCents * rate;
    const total = lockCost + spend + apiCents;
    const candidate = {
      quantities: { ...quantities },
      apiCents,
      total,
      weeklySolved,
      objective: weeklySolved,
      capacity: lockSolved + solved + remaining * rate,
      signature: signatureOf(quantities, apiCents),
    };
    if (!best) {
      best = candidate;
      return;
    }
    const key = [candidate.objective, -candidate.total, candidate.capacity];
    const bestKey = [best.objective, -best.total, best.capacity];
    for (let i = 0; i < key.length; i++) {
      if (key[i] !== bestKey[i]) {
        if (key[i] > bestKey[i]) best = candidate;
        return;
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
    locks[sub.id] = rand(state, sub.maxQty + 1);
  }
  return {
    input: {
      candidates: { subscriptions, apiOffers },
      budgetCents: rand(state, 35),
      allowed,
      locks,
      apiAllowed: rand(state, 4) === 0 ? [] : ["api-a", "api-b"],
      apiMix: rand(state, 5) !== 0,
      qualityFloorPct: rand(state, 4) === 0 ? 50 : 0,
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
    close(actual.weeklySolved, expected.objective, 1e-8);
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
  });
  assert.deepEqual(result, {
    feasible: true,
    items: [],
    api: null,
    totalCostCents: 0,
    weeklySolved: 0,
    weeklyAttempts: 0,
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
  const result = solve({ candidates, budgetCents: 3998, allowed: { a: 2, b: 2 }, locks: {}, apiAllowed: [] });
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
    apiMix: true,
    qualityFloorPct: 0,
  });
  assert.equal(result.api, null);
  assert.equal(result.totalCostCents, 500);
  close(result.weeklySolved, 3);
});

test("legacy goal, need and cap inputs are ignored; solve always maximizes", () => {
  const candidates = {
    subscriptions: [{ id: "a", priceCents: 100, weeklyAttempts: 10, weeklySolved: 4, scorePct: 50, maxQty: 2 }],
    apiOffers: [{ id: "api", status: "ok", scorePct: 50, solvedPerMonthlyCent: 0.005, attemptsPerMonthlyCent: 0.2 }],
  };
  const base = {
    candidates,
    budgetCents: 1000,
    allowed: { a: 2 },
    locks: {},
    apiAllowed: ["api"],
    apiMix: true,
    qualityFloorPct: 0,
  };
  const expected = solve(base);
  assert.deepEqual(solve({ ...base, goal: "cover", needSolvedPerWeek: 100, capSolvedPerWeek: 5 }), expected);
  assert.equal(solve({ ...base, goal: "cover", needSolvedPerWeek: 100 }).feasible, true);
  assert.equal(Object.hasOwn(solve({ ...base, goal: "cover", needSolvedPerWeek: 100 }), "shortfall"), false);
  assert.equal(expected.totalCostCents, 1000);
  close(expected.weeklySolved, 12);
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

test("API fill spends the remaining budget and reports full weekly value", () => {
  const candidates = {
    subscriptions: [{ id: "a", priceCents: 100, weeklyAttempts: 10, weeklySolved: 4, scorePct: 50, maxQty: 2 }],
    apiOffers: [{ id: "api", status: "ok", scorePct: 50, solvedPerMonthlyCent: 0.005, attemptsPerMonthlyCent: 0.2 }],
  };
  const result = solve({
    candidates,
    budgetCents: 1000,
    allowed: { a: 2 },
    locks: {},
    apiAllowed: ["api"],
    apiMix: true,
    qualityFloorPct: 0,
  });
  assert.equal(result.totalCostCents, 1000);
  assert.equal(result.api.costCents, 800);
  close(result.weeklySolved, 12);
});

test("locks over budget and invalid inputs return error codes without throwing", () => {
  const candidates = {
    subscriptions: [{ id: "a", priceCents: 500, weeklyAttempts: 1, weeklySolved: 1, scorePct: 50, maxQty: 2 }],
    apiOffers: [],
  };
  const base = { candidates, budgetCents: 400, allowed: { a: 2 }, locks: { a: 1 }, apiAllowed: [] };
  assert.deepEqual(solve(base).errors, ["locks.overBudget"]);
  assert.ok(solve({ ...base, budgetCents: 1.5 }).errors.includes("budget.invalid"));
  assert.ok(solve({ ...base, budgetCents: MAX_BUDGET_CENTS + 1 }).errors.includes("budget.range"));
  assert.ok(solve({ ...base, locks: { nope: 1 } }).errors.includes("tier.unknown"));
  assert.ok(solve({ ...base, allowed: { a: 21 } }).errors.includes("qty.invalid"));
  assert.ok(solve({ ...base, apiAllowed: ["nope"] }).errors.includes("api.unknown"));
  assert.ok(solve({ ...base, qualityFloorPct: 101 }).errors.includes("floor.invalid"));
  assert.doesNotThrow(() => solve(null));
  assert.doesNotThrow(() => solve({ candidates: null, budgetCents: "x" }));
});

test("zero locks do not block purchases and over-budget costs remain visible", () => {
  const candidates = buildCandidates(fixture);
  const id = "measured-claude";
  const input = { candidates, budgetCents: 2500, allowed: { [id]: 5 } };
  assert.deepEqual(solve({ ...input, locks: { [id]: 0 } }), solve(input));
  const over = solve({ ...input, budgetCents: 2000, locks: { [id]: 1 } });
  assert.equal(over.feasible, false);
  assert.equal(over.totalCostCents, 2500);
  assert.deepEqual(solve({ ...input, locks: { [id]: 6 } }).errors, ["qty.invalid"]);
  assert.equal(decodeState("#optimizer?bill=annual").budgetCents, 5000);
});

// ---------------------------------------------------------------------------
// compare, scenarios, unit invariance
// ---------------------------------------------------------------------------
function scenarioLatest() {
  return {
    benchmark: { id: "aa-coding-agent-index" },
    weeksPerMonth: 4,
    plans: [
      { id: "p", benchmarkModel: { slug: "m", costPerTaskUsd: 2, score: 1 }, metrics: { observed: { weeklyApiUsd: 20 } } },
      { id: "q", benchmarkModel: { slug: "m", costPerTaskUsd: 2, score: 1 }, metrics: { observed: { weeklyApiUsd: 20 } } },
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
      apiMix: true,
    })
  );
  assert.equal(compared.apiOnly.available, true);
  assert.equal(compared.apiOnly.duplicate, true);
});

test("API-dollar unit conversion remains independent of solver objective", () => {
  const ref = { id: "ref", scorePct: 50, costPerTaskUsd: 2 };
  const solved = 37;
  const apiValue = replacementValue(solved, ref);
  assert.deepEqual(
    solve(scenarioInput({ budgetCents: 10000 })),
    solve(scenarioInput({ budgetCents: 10000 }))
  );
  close(replacementValue(solved, ref), (solved * ref.costPerTaskUsd) / (ref.scorePct / 100));
  assert.equal(apiValue > 0, true);
});

// ---------------------------------------------------------------------------
// Hash state
// ---------------------------------------------------------------------------
test("hash round-trips explicit settings including apiAllowed", () => {
  const state = {
    budgetCents: 12345,
    billing: "annual",
    cacheMode: "5m",
    unit: "api",
    reference: "gpt-6-3-astra",
    qualityFloorPct: 30,
    allowed: { "anthropic-claude-pro": 3, "measured-codex": 2 },
    locks: { "measured-claude": 1 },
    apiAllowed: ["gpt-6-3-astra", "deepseek-v4-1-flash-1214"],
    weeklyTasks: 999,
    observed: { secret: true },
  };
  const encoded = encodeState(state);
  assert.ok(!encoded.includes("weeklyTasks"));
  assert.ok(!encoded.includes("observed"));
  assert.ok(!encoded.includes("secret"));
  assert.ok(!encoded.includes("goal"));
  assert.ok(!encoded.includes("need"));
  const decoded = decodeState(`#optimizer?${encoded}`);
  assert.ok(!encoded.includes("cache"));
  assert.deepEqual(decoded, {
    budgetCents: 12345,
    billing: "annual",
    unit: "api",
    reference: "gpt-6-3-astra",
    qualityFloorPct: 30,
    allowed: { "anthropic-claude-pro": 3, "measured-codex": 2 },
    locks: { "measured-claude": 1 },
    apiAllowed: ["gpt-6-3-astra", "deepseek-v4-1-flash-1214"],
    apiMix: false,
    hasAllowed: true,
    hasApi: true,
  });
  assert.deepEqual(decodeState(encoded), decoded);
});

test("hash apiAllowed distinguishes absent, empty and filters unsafe ids", () => {
  const absent = decodeState("#optimizer?b=50");
  assert.equal(absent.apiAllowed, null);
  assert.equal(absent.hasAllowed, false);
  assert.equal(absent.hasApi, false);

  const present = decodeState("#optimizer?api=");
  assert.deepEqual(present.apiAllowed, []);
  assert.equal(present.hasApi, true);

  const encoded = encodeState({ apiAllowed: ["a", "a", "bad\tid", "", "__proto__", "b"] });
  assert.deepEqual(decodeState(encoded).apiAllowed, ["a", "b"]);

  const legacy = decodeState("#optimizer?api=x,,y,__proto__,x&goal=cover&need=42&allow=%5B%5B%22z%22%2C1%5D%5D");
  assert.deepEqual(legacy.apiAllowed, ["x", "y"]);
  assert.equal(legacy.hasAllowed, true);
  assert.equal(legacy.hasApi, true);
  assert.equal(Object.hasOwn(legacy, "goal"), false);
  assert.equal(Object.hasOwn(legacy, "need"), false);
});

test("hash decoding validates, clamps, and survives malformed input", () => {
  const decoded = decodeState(
    "#optimizer?b=999999&bill=annual&cache=5m&unit=api&goal=cover&need=-4&floor=130&ref=x&allow=%5B%5B%22a%22%2C99%5D%2C%5B%22b%22%2C-2%5D%5D&lock=%5B%5B%22c%22%2C2%5D%5D"
  );
  assert.equal(decoded.budgetCents, MAX_BUDGET_CENTS);
  assert.equal(decoded.qualityFloorPct, 100);
  assert.deepEqual(decoded.allowed, { a: MAX_QTY, b: 0 });
  assert.deepEqual(decoded.locks, { c: 2 });
  assert.equal(decoded.hasAllowed, true);
  assert.equal(decoded.hasApi, false);
  const malformed = decodeState("#optimizer?allow=%7Bnope&lock=%5B%5B%22__proto__%22%2C3%5D%5D");
  assert.deepEqual(malformed.allowed, {});
  assert.deepEqual(malformed.locks, {});
  assert.equal(decodeState("").budgetCents, 5000);
  assert.equal(decodeState("#optimizer?b=-3").budgetCents, 0);
  assert.equal(decodeState("#optimizer?b=12.345").budgetCents, 1235);
  const clamped = decodeState(encodeState({ allowed: { a: 99 }, locks: { b: -5 } }));
  assert.deepEqual(clamped.allowed, { a: MAX_QTY });
  assert.deepEqual(clamped.locks, { b: 0 });
  assert.equal(clamped.apiAllowed, null);
  assert.equal(clamped.hasApi, false);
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
    apiMix: true,
    qualityFloorPct: 20,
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

test("archived snapshots cannot provide task counts, even with usable dollar estimates", () => {
  const old = { ...fixture, benchmark: { id: "archived" } };
  const result = buildCandidates(old);
  assert.deepEqual(result.subscriptions, []);
  assert.deepEqual(result.apiOffers, []);
});

test("per-plan, per-model, API and history calculations use the same index", () => {
  const data = require("../data/latest.json");
  const history = require("../data/history.json");
  assert.equal(data.benchmark.id, "aa-coding-agent-index");
  const candidates = buildCandidates(data);
  for (const plan of data.plans) {
    const b = plan.benchmarkModel;
    const week = plan.metrics.observed.weeklyApiUsd;
    const attempts = week / b.costPerTaskUsd;
    for (const m of Object.values(plan.metrics).filter(Boolean)) {
      close(m.weeklyTasks, attempts, 0.051);
      close(m.expectedSolvedWeekly, attempts * b.score, 0.0051);
    }
    for (const model of plan.modelValue?.models || []) {
      if (!model.benchmark) {
        assert.equal(model.weeklyTasks, null);
        continue;
      }
      const bm = model.benchmark;
      assert.ok(bm.slug.includes("/"));
      if (model.id === plan.flagshipModel) {
        assert.equal(bm.slug, b.slug);
        assert.equal(bm.costPerTaskUsd, b.costPerTaskUsd);
        assert.equal(bm.score, b.score);
      }
      close(model.expectedSolvedWeekly, model.weeklyApiUsd / bm.costPerTaskUsd * bm.score, 0.0051);
    }
    for (const tier of data.optimizer.tiers.filter(t => t.basePlan === plan.id)) {
      const row = candidates.subscriptions.find(s => s.id === tier.id);
      close(row.weeklySolved, attempts * b.score * tier.multiplier.mid);
    }
    for (const snapshot of history) {
      assert.equal(snapshot.benchmarkId, data.benchmark.id);
      const h = snapshot.plans[plan.id];
      if (!h || h.flagshipModel !== plan.flagshipModel) continue;
      assert.equal(h.aaCostPerTaskUsd, b.costPerTaskUsd);
      close(h.expectedSolvedWeekly, h.weeklyApiUsd / b.costPerTaskUsd * b.score, 0.0051);
    }
  }
  for (const offer of data.optimizer.apiOffers.filter(o => o.status === "ok")) {
    const row = candidates.apiOffers.find(o => o.id === offer.id);
    close(row.solvedPerMonthlyCent, offer.score / (100 * data.weeksPerMonth * offer.costPerTaskUsd));
  }
});

// ---------------------------------------------------------------------------
// API mixing: mean score constraint and toggle semantics
// ---------------------------------------------------------------------------
const MIX_OFFERS = [
  { id: "cheap-low", status: "ok", scorePct: 20, costPerTaskUsd: 0.5, solvedPerMonthlyCent: 0.02, attemptsPerMonthlyCent: 0.1 },
  { id: "mid-45", status: "ok", scorePct: 45, costPerTaskUsd: 1, solvedPerMonthlyCent: 0.01, attemptsPerMonthlyCent: 0.04 },
  { id: "high-80", status: "ok", scorePct: 80, costPerTaskUsd: 2, solvedPerMonthlyCent: 0.004, attemptsPerMonthlyCent: 0.01 },
];
const mixInput = (extra = {}) => ({
  candidates: { subscriptions: [], apiOffers: MIX_OFFERS },
  budgetCents: 1000,
  allowed: {},
  locks: {},
  apiAllowed: ["cheap-low", "mid-45", "high-80"],
  qualityFloorPct: 0,
  ...extra,
});

test("API models stay out of the mix unless apiMix is on", () => {
  const off = solve(mixInput());
  assert.equal(off.api, null);
  assert.equal(off.totalCostCents, 0);
  assert.equal(off.weeklySolved, 0);
  assert.equal(compare(mixInput()).apiOnly.available, false);

  const on = solve(mixInput({ apiMix: true }));
  assert.equal(on.api.id, "cheap-low");
  assert.equal(on.apiItems, undefined);
  assert.equal(on.api.costCents, 1000);
  close(on.weeklySolved, 20);
  close(on.weeklyAttempts, 100);
  assert.ok(compare(mixInput({ apiMix: true })).apiOnly.available);
});

test("with API models on, the score floor screens weaker API models", () => {
  const result = solve(mixInput({ apiMix: true, qualityFloorPct: 40 }));
  assert.equal(result.api.id, "mid-45");
  assert.equal(result.apiItems, undefined);
  const none = solve(mixInput({ apiMix: true, qualityFloorPct: 90 }));
  assert.equal(none.api, null);
  assert.equal(none.totalCostCents, 0);
  assert.ok(solve(mixInput({ apiMix: "yes" })).errors.includes("apiMix.invalid"));
});

test("hash round-trips the API toggle; old links default to subscriptions only", () => {
  assert.equal(decodeState(encodeState({ apiMix: true, apiAllowed: ["a"] })).apiMix, true);
  assert.equal(decodeState(encodeState({ apiMix: false })).apiMix, false);
  const legacy = decodeState("#optimizer?b=50&mean=60");
  assert.equal(legacy.apiMix, false);
  assert.equal("meanScorePct" in legacy, false);
  assert.ok(!encodeState({ apiMix: true }).includes("mean="));
});
