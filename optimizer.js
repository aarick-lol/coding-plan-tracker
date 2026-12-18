/* Aarick's Coding Plan Optimizer — pure, dependency-free solver.
   Browser: window.CPTOptimizer. Node: module.exports via the UMD guard.
   No DOM, no mutation of inputs, no network. Monthly cents / weekly solves. */
(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module !== "undefined") module.exports = api;
  if (root) root.CPTOptimizer = api;
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";

  const MAX_BUDGET_CENTS = 500000;
  const MAX_QTY = 20;
  const DEFAULT_BUDGET_CENTS = 5000;
  const DEFAULT_MAX_QTY = 5;
  const SCENARIOS = ["low", "mid", "high"];

  const isFiniteNumber = (v) => typeof v === "number" && Number.isFinite(v);
  const isReservedId = (id) => id === "__proto__" || id === "prototype" || id === "constructor";
  const safeApiId = (v) => {
    const id = safeId(v);
    return id && !id.includes(",") ? id : "";
  };
  const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const clampInt = (v, lo, hi, fallback) => {
    const n = isFiniteNumber(v) ? Math.round(v) : fallback;
    return clamp(n, lo, hi);
  };
  const safeId = (v) =>
    typeof v === "string" && v.length > 0 && v.length <= 128 && !/[\u0000-\u001f]/.test(v) ? v : "";
  const pushError = (errors, code) => {
    if (!errors.includes(code)) errors.push(code);
  };
  const sortedKeys = (obj) => Object.keys(obj).sort(byId);
  // -------------------------------------------------------------------------
  // Task capacity always uses the observed, reset-free week. The API tab's
  // hypothetical cache tariff does not change subscription quotas.
  // -------------------------------------------------------------------------
  function priceFor(tier, billing) {
    const monthly = isFiniteNumber(tier.monthlyUsd) ? tier.monthlyUsd : 0;
    if (billing !== "annual") return { cents: Math.round(monthly * 100), fallback: false };
    if (tier.annualUsd == null) return { cents: Math.round(monthly * 100), fallback: true };
    if (!isFiniteNumber(tier.annualUsd)) return { cents: Math.round(monthly * 100), fallback: true };
    return { cents: Math.round(tier.annualUsd * 100), fallback: false };
  }

  function buildTier(tier, plans, billing, scenario) {
    if (!tier || !safeId(tier.id)) return null;
    const plan = plans.get(tier.basePlan);
    const metrics = plan?.metrics?.observed;
    if (!metrics) return null;
    const model = tier.model || {};
    const score = plan.benchmarkModel?.scorePct ?? model.scorePct;
    const mult = tier.multiplier && isFiniteNumber(tier.multiplier[scenario]) ? tier.multiplier[scenario] : 1;
    const benchmark = plan.benchmarkModel;
    if (!benchmark || benchmark.slug !== model.slug || !(benchmark.costPerTaskUsd > 0) ||
        !isFiniteNumber(benchmark.score) || !isFiniteNumber(metrics.weeklyApiUsd)) return null;
    const baseTasks = metrics.weeklyApiUsd / benchmark.costPerTaskUsd;
    const weight = benchmark.score;
    const attempts = baseTasks * mult;
    const price = priceFor(tier, billing);
    const item = {
      id: tier.id,
      tierLabel: tier.tierLabel || tier.id,
      vendor: tier.vendor || "",
      product: tier.product || "",
      basis: tier.basis || "measured",
      priceCents: price.cents,
      weeklyAttempts: attempts,
      weeklySolved: attempts * weight,
      scorePct: score,
      maxQty: clampInt(tier.maxQty, 0, MAX_QTY, DEFAULT_MAX_QTY),
      model,
      colorVar: tier.colorVar || "chart-1",
      multiplier: mult,
      scenario,
    };
    if (price.fallback) item.billingFallback = true;
    return item;
  }

  function buildOffer(offer, weeksPerMonth) {
    if (!offer || !safeId(offer.id)) return null;
    const cost = Number(offer.costPerTaskUsd);
    const score = Number(offer.scorePct);
    if (!isFiniteNumber(cost) || cost <= 0 || !isFiniteNumber(score)) return null;
    const denom = 100 * cost * weeksPerMonth;
    const rate = weeksPerMonth > 0 ? (offer.score ?? score / 100) / denom : 0;
    return {
      id: offer.id,
      displayName: offer.displayName || offer.id,
      vendor: offer.vendor || "",
      effort: offer.effort || "",
      scorePct: score,
      costPerTaskUsd: cost,
      pricePerM: offer.pricePerM || null,
      status: "ok",
      solvedPerMonthlyCent: rate,
      attemptsPerMonthlyCent: weeksPerMonth > 0 ? 1 / denom : 0,
      agent: offer.agent || "",
      openrouterEstimateUsd: isFiniteNumber(offer.openrouterEstimateUsd) ? Number(offer.openrouterEstimateUsd) : null,
      notes: Array.isArray(offer.notes) ? offer.notes.slice() : [],
    };
  }

  function buildCandidates(latest, options) {
    const opts = options || {};
    const billing = opts.billing === "annual" ? "annual" : "monthly";
    const scenario = SCENARIOS.includes(opts.scenario) ? opts.scenario : "mid";
    const data = latest || {};
    const optimizer = data.benchmark?.id === "aa-coding-agent-index" ? data.optimizer || {} : {};
    const plans = new Map(
      (Array.isArray(data.plans) ? data.plans : []).filter((p) => p && p.id).map((p) => [p.id, p])
    );
    const W = isFiniteNumber(data.weeksPerMonth) && data.weeksPerMonth > 0 ? data.weeksPerMonth : 0;
    const tiers = Array.isArray(optimizer.tiers) ? optimizer.tiers : [];
    const offers = Array.isArray(optimizer.apiOffers) ? optimizer.apiOffers : [];
    const subscriptions = tiers
      .map((tier) => buildTier(tier, plans, billing, scenario))
      .filter(Boolean);
    const apiOffers = offers
      .filter((offer) => offer && offer.status === "ok")
      .map((offer) => buildOffer(offer, W))
      .filter(Boolean);
    return { subscriptions, apiOffers, weeksPerMonth: W, scenario };
  }
  // -------------------------------------------------------------------------
  // Reference valuation (display unit only; solver always uses solved/week)
  // -------------------------------------------------------------------------
  function listReferences(latest) {
    const optimizer = (latest && latest.optimizer) || {};
    const offers = Array.isArray(optimizer.apiOffers) ? optimizer.apiOffers : [];
    return offers
      .filter((offer) => offer && offer.status === "ok")
      .map((offer) => ({
        id: offer.id,
        displayName: offer.displayName || offer.id,
        vendor: offer.vendor || "",
        effort: offer.effort || "",
        scorePct: offer.scorePct,
        score: offer.score,
        costPerTaskUsd: offer.costPerTaskUsd,
      }));
  }

  function defaultReference(latest) {
    const refs = listReferences(latest);
    const wanted = latest && latest.optimizer && latest.optimizer.defaultReference;
    return refs.find((ref) => ref.id === wanted) || refs[0] || null;
  }

  function replacementValue(solvedPerWeek, referenceOffer) {
    const solved = Number(solvedPerWeek);
    const cost = referenceOffer && Number(referenceOffer.costPerTaskUsd);
    const score = referenceOffer && Number(referenceOffer.scorePct);
    if (!isFiniteNumber(solved) || !isFiniteNumber(cost) || !isFiniteNumber(score) || cost < 0 || score <= 0) return 0;
    return (solved * cost) / (referenceOffer.score ?? score / 100);
  }
  // -------------------------------------------------------------------------
  // Input normalization / validation
  // -------------------------------------------------------------------------
  function normalizeSub(raw) {
    if (!raw || !safeId(raw.id)) return null;
    const price = Math.round(Number(raw.priceCents));
    const attempts = Number(raw.weeklyAttempts);
    const solved = Number(raw.weeklySolved);
    const score = Number(raw.scorePct);
    return {
      id: raw.id,
      priceCents: isFiniteNumber(price) && price >= 0 ? price : 0,
      weeklyAttempts: isFiniteNumber(attempts) ? attempts : 0,
      weeklySolved: isFiniteNumber(solved) ? solved : 0,
      scorePct: isFiniteNumber(score) ? score : 0,
      maxQty: clampInt(raw.maxQty, 0, MAX_QTY, DEFAULT_MAX_QTY),
      model: raw.model || null,
      colorVar: raw.colorVar || "chart-1",
    };
  }

  function normalizeOffer(raw) {
    if (!raw || !safeId(raw.id) || (raw.status && raw.status !== "ok")) return null;
    const rate = Number(raw.solvedPerMonthlyCent);
    const attempts = Number(raw.attemptsPerMonthlyCent);
    const score = Number(raw.scorePct);
    const cost = Number(raw.costPerTaskUsd);
    return {
      id: raw.id,
      displayName: raw.displayName || raw.id,
      scorePct: isFiniteNumber(score) ? score : 0,
      costPerTaskUsd: isFiniteNumber(cost) ? cost : 0,
      solvedPerMonthlyCent: isFiniteNumber(rate) && rate >= 0 ? rate : 0,
      attemptsPerMonthlyCent: isFiniteNumber(attempts) && attempts >= 0 ? attempts : 0,
      status: "ok",
    };
  }

  function normalizeCandidates(candidates) {
    const source = candidates && typeof candidates === "object" ? candidates : {};
    const subsRaw = Array.isArray(source)
      ? source
      : Array.isArray(source.subscriptions)
        ? source.subscriptions
        : Array.isArray(source.items)
          ? source.items
          : [];
    const offersRaw = !Array.isArray(source)
      ? Array.isArray(source.apiOffers)
        ? source.apiOffers
        : Array.isArray(source.api)
          ? source.api
          : []
      : [];
    const subs = [];
    const offers = [];
    for (const raw of subsRaw) {
      const sub = normalizeSub(raw);
      if (sub) subs.push(sub);
    }
    for (const raw of offersRaw) {
      const offer = normalizeOffer(raw);
      if (offer) offers.push(offer);
    }
    return { subs, offers };
  }

  function readBudget(value, errors) {
    if (value == null) return 0;
    if (!Number.isInteger(value)) {
      pushError(errors, "budget.invalid");
      return 0;
    }
    if (value < 0 || value > MAX_BUDGET_CENTS) {
      pushError(errors, "budget.range");
      return clamp(value, 0, MAX_BUDGET_CENTS);
    }
    return value;
  }

  function readQtyMap(value, known, code, errors) {
    if (value == null) return {};
    if (typeof value !== "object" || Array.isArray(value)) {
      pushError(errors, code);
      return {};
    }
    const out = {};
    for (const id of Object.keys(value)) {
      if (isReservedId(id)) continue;
      if (!known.has(id)) {
        pushError(errors, "tier.unknown");
        continue;
      }
      const qty = value[id];
      if (!Number.isInteger(qty) || qty < 0 || qty > MAX_QTY) {
        pushError(errors, "qty.invalid");
        continue;
      }
      out[id] = qty;
    }
    return out;
  }

  function readApiAllowed(value, known, errors) {
    if (value == null) return [];
    if (!Array.isArray(value)) {
      pushError(errors, "api.invalid");
      return [];
    }
    const out = [];
    for (const id of value) {
      if (!known.has(id)) {
        pushError(errors, "api.unknown");
        continue;
      }
      if (!out.includes(id)) out.push(id);
    }
    return out;
  }

  function readFloor(value, errors) {
    if (value == null) return 0;
    if (!isFiniteNumber(value) || value < 0 || value > 100) {
      pushError(errors, "floor.invalid");
      return 0;
    }
    return value;
  }

  function readApiMix(value, errors) {
    if (value == null) return false;
    if (typeof value !== "boolean") {
      pushError(errors, "apiMix.invalid");
      return false;
    }
    return value;
  }

  function readSolveOptions(input, subById, offerById) {
    const errors = [];
    const budget = readBudget(input.budgetCents, errors);
    const allowed = readQtyMap(input.allowed, subById, "allowed.invalid", errors);
    const locks = readQtyMap(input.locks, subById, "locks.invalid", errors);
    for (const [id, qty] of Object.entries(locks)) {
      if (qty > subById.get(id).maxQty) pushError(errors, "qty.invalid");
    }
    const apiAllowed = readApiAllowed(input.apiAllowed, offerById, errors);
    const floor = readFloor(input.qualityFloorPct, errors);
    const apiMix = readApiMix(input.apiMix, errors);
    return { errors, budget, allowed, locks, apiAllowed, floor, apiMix };
  }
  // -------------------------------------------------------------------------
  // Locks, eligible tiers, bounded exact-spend DP
  // -------------------------------------------------------------------------
  function lockDetails(locks, subById, floor) {
    let cost = 0;
    let solved = 0;
    let attempts = 0;
    const items = [];
    for (const id of sortedKeys(locks)) {
      const qty = locks[id];
      const sub = subById.get(id);
      if (!sub || qty <= 0) continue;
      const qualifying = sub.scorePct >= floor;
      const weeklySolved = qualifying ? sub.weeklySolved * qty : 0;
      const weeklyAttempts = sub.weeklyAttempts * qty;
      const costCents = sub.priceCents * qty;
      cost += costCents;
      solved += weeklySolved;
      attempts += weeklyAttempts;
      items.push({ id, qty, costCents, weeklySolved, weeklyAttempts });
    }
    return { cost, solved, attempts, items };
  }

  function eligibleChoices(allowed, locks, subById, floor) {
    const choices = [];
    for (const id of Object.keys(allowed)) {
      if (locks[id] > 0) continue;
      const sub = subById.get(id);
      if (!sub) continue;
      const qty = Math.min(allowed[id], sub.maxQty, MAX_QTY);
      if (qty <= 0 || sub.priceCents <= 0 || sub.scorePct < floor) continue;
      if (sub.weeklySolved < 0 || sub.weeklyAttempts < 0) continue;
      choices.push({
        id,
        cost: sub.priceCents,
        qty,
        value: sub.weeklySolved,
        attempts: sub.weeklyAttempts,
      });
    }
    return choices.sort((a, b) => byId(b.id, a.id));
  }

  function bestApiOffer(offers, apiAllowed, floor) {
    const allowed = new Set(apiAllowed);
    let best = null;
    for (const offer of offers) {
      if (!allowed.has(offer.id) || offer.scorePct < floor) continue;
      if (!(offer.solvedPerMonthlyCent > 0)) continue;
      if (
        !best ||
        offer.solvedPerMonthlyCent > best.solvedPerMonthlyCent ||
        (offer.solvedPerMonthlyCent === best.solvedPerMonthlyCent && byId(offer.id, best.id) < 0)
      ) {
        best = offer;
      }
    }
    return best;
  }

  // -------------------------------------------------------------------------
  // API allocation. API models join the mix only when apiMix is on; the
  // leftover budget then goes to the single best eligible model.
  // -------------------------------------------------------------------------
  function apiPlanFor(offers, apiAllowed, floor, apiMix) {
    if (!apiMix) return null;
    const allowed = new Set(apiAllowed);
    const eligible = offers.filter(
      (offer) => allowed.has(offer.id) && offer.scorePct >= floor && offer.solvedPerMonthlyCent > 0
    );
    if (!eligible.length) return null;
    const best = eligible.sort((a, b) => b.solvedPerMonthlyCent - a.solvedPerMonthlyCent || byId(a.id, b.id))[0];
    return { items: [{ offer: best, share: 1 }], rate: best.solvedPerMonthlyCent };
  }

  function apiForCents(plan, cents) {
    if (!plan || !(cents > 0) || !plan.items.length) return null;
    let allocations;
    if (plan.items.length === 1) {
      allocations = [{ offer: plan.items[0].offer, costCents: cents }];
    } else {
      const raw = plan.items.map((item) => cents * item.share);
      const split = raw.map((value) => Math.floor(value));
      let rest = cents - split.reduce((sum, value) => sum + value, 0);
      const order = plan.items
        .map((item, index) => ({ index, fraction: raw[index] - split[index], id: item.offer.id }))
        .sort((a, b) => b.fraction - a.fraction || byId(a.id, b.id));
      for (let i = 0; rest > 0; i = (i + 1) % order.length) {
        split[order[i].index]++;
        rest--;
      }
      allocations = plan.items.map((item, index) => ({ offer: item.offer, costCents: split[index] }));
    }
    const items = allocations
      .filter((item) => item.costCents > 0)
      .map(({ offer, costCents }) => ({
        id: offer.id,
        costCents,
        weeklySolved: costCents * offer.solvedPerMonthlyCent,
        weeklyAttempts: costCents * offer.attemptsPerMonthlyCent,
      }));
    return {
      items,
      costCents: items.reduce((sum, item) => sum + item.costCents, 0),
      weeklySolved: items.reduce((sum, item) => sum + item.weeklySolved, 0),
      weeklyAttempts: items.reduce((sum, item) => sum + item.weeklyAttempts, 0),
    };
  }
  function boundedLayer(prev, limit, cost, value, qty, take) {
    const next = new Float64Array(limit + 1);
    next.fill(-Infinity);
    if (cost > limit) {
      next.set(prev);
      return next;
    }
    const deque = new Int32Array(limit + 1);
    for (let r = 0; r < cost; r++) {
      let head = 0;
      let tail = 0;
      for (let s = r, j = 0; s <= limit; s += cost, j++) {
        const base = prev[s];
        if (base !== -Infinity) {
          const score = base - j * value;
          while (tail > head) {
            const prevJ = deque[tail - 1];
            const prevScore = prev[r + prevJ * cost] - prevJ * value;
            if (prevScore >= score) break;
            tail--;
          }
          deque[tail++] = j;
        }
        const minJ = j - qty;
        while (head < tail && deque[head] < minJ) head++;
        if (head < tail) {
          const bestJ = deque[head];
          next[s] = prev[r + bestJ * cost] + (j - bestJ) * value;
          take[s] = j - bestJ;
        }
      }
    }
    return next;
  }

  function runDp(choices, limit, baseSolved) {
    let prev = new Float64Array(limit + 1);
    prev.fill(-Infinity);
    prev[0] = baseSolved;
    const takes = [];
    for (const choice of choices) {
      const take = new Uint8Array(limit + 1);
      prev = boundedLayer(prev, limit, choice.cost, choice.value, choice.qty, take);
      takes.push(take);
    }
    return { dp: prev, takes, order: choices };
  }

  function reconstruct(order, takes, spend) {
    const quantities = {};
    let s = spend;
    for (let i = order.length - 1; i >= 0; i--) {
      const qty = takes[i][s] || 0;
      if (qty > 0) quantities[order[i].id] = qty;
      s -= qty * order[i].cost;
    }
    return quantities;
  }
  // -------------------------------------------------------------------------
  // Spend evaluation and deterministic tie-breaks
  // -------------------------------------------------------------------------
  function evaluateSpend(spend, dpValue, ctx) {
    const remaining = ctx.remainingBudget - spend;
    const allocation = ctx.apiPlan ? apiForCents(ctx.apiPlan, remaining) : null;
    const apiCents = allocation ? allocation.costCents : 0;
    const weeklySolved = dpValue + (allocation ? allocation.weeklySolved : 0);
    return { spend, dpValue, apiCents, total: spend + apiCents, weeklySolved, objective: weeklySolved };
  }

  function selectionSignature(chosen, ctx) {
    if (chosen.signature) return chosen.signature;
    const quantities = reconstruct(ctx.dpData.order, ctx.dpData.takes, chosen.spend);
    for (const id of Object.keys(ctx.locks)) {
      if (ctx.locks[id] > 0) quantities[id] = (quantities[id] || 0) + ctx.locks[id];
    }
    const parts = Object.keys(quantities)
      .filter((id) => quantities[id] > 0)
      .sort(byId)
      .map((id) => `${id}=${String(quantities[id]).padStart(2, "0")}`);
    let apiId = "";
    if (chosen.apiCents > 0 && ctx.apiPlan && ctx.apiPlan.items.length) {
      apiId = ctx.apiPlan.items.length === 1
        ? ctx.apiPlan.items[0].offer.id
        : `mix:${ctx.apiPlan.items.map((item) => `${item.offer.id}=${item.share.toFixed(6)}`).sort(byId).join("+")}`;
    }
    chosen.signature = `${parts.join("|")}#${apiId}`;
    return chosen.signature;
  }

  function capacityKey(candidate, ctx) {
    const rate = ctx.apiPlan && ctx.apiPlan.rate > 0 ? ctx.apiPlan.rate : 0;
    return candidate.dpValue + (ctx.budget - candidate.spend) * rate;
  }

  function betterMax(a, b, ctx) {
    if (!b) return true;
    if (a.objective !== b.objective) return a.objective > b.objective;
    if (a.total !== b.total) return a.total < b.total;
    const capA = capacityKey(a, ctx);
    const capB = capacityKey(b, ctx);
    if (capA !== capB) return capA > capB;
    return byId(selectionSignature(a, ctx), selectionSignature(b, ctx)) < 0;
  }

  function chooseBest(dpData, ctx) {
    let best = null;
    for (let spend = 0; spend < dpData.dp.length; spend++) {
      const dpValue = dpData.dp[spend];
      if (dpValue === -Infinity) continue;
      const candidate = evaluateSpend(spend, dpValue, ctx);
      if (betterMax(candidate, best, ctx)) best = candidate;
    }
    return best || {
      spend: 0,
      dpValue: ctx.lockSolved,
      apiCents: 0,
      total: ctx.lockCost,
      weeklySolved: ctx.lockSolved,
      objective: ctx.lockSolved,
    };
  }

  function buildResult(chosen, ctx) {
    const quantities = reconstruct(ctx.dpData.order, ctx.dpData.takes, chosen.spend);
    const selected = [];
    let selectedSolved = 0;
    let selectedAttempts = 0;
    for (const id of sortedKeys(quantities)) {
      const qty = quantities[id];
      const sub = ctx.subById.get(id);
      if (!sub || qty <= 0) continue;
      const weeklySolved = sub.weeklySolved * qty;
      const weeklyAttempts = sub.weeklyAttempts * qty;
      selected.push({ id, qty, costCents: sub.priceCents * qty, weeklySolved, weeklyAttempts });
      selectedSolved += weeklySolved;
      selectedAttempts += weeklyAttempts;
    }
    const items = ctx.lockItems.concat(selected).sort((a, b) => byId(a.id, b.id));
    const allocation = chosen.apiCents > 0 && ctx.apiPlan ? apiForCents(ctx.apiPlan, chosen.apiCents) : null;
    const apiItems = allocation ? allocation.items : [];
    const apiSolved = apiItems.reduce((sum, item) => sum + item.weeklySolved, 0);
    const apiAttempts = apiItems.reduce((sum, item) => sum + item.weeklyAttempts, 0);
    const apiCostCents = apiItems.reduce((sum, item) => sum + item.costCents, 0);
    let api = null;
    if (apiItems.length === 1) api = apiItems[0];
    else if (apiItems.length > 1) {
      api = { id: "mixed", costCents: apiCostCents, weeklySolved: apiSolved, weeklyAttempts: apiAttempts };
    }
    const totalCostCents = ctx.lockCost + chosen.spend + apiCostCents;
    const result = {
      feasible: true,
      items,
      api,
      totalCostCents,
      weeklySolved: ctx.lockSolved + selectedSolved + apiSolved,
      weeklyAttempts: ctx.lockAttempts + selectedAttempts + apiAttempts,
      errors: [],
    };
    // Keep the single-API result shape stable; the view and comparisons use
    // apiItems only when a mixed allocation actually occurred.
    if (apiItems.length > 1) result.apiItems = apiItems;
    return result;
  }

  function errorResult(errors, locks) {
    return {
      feasible: false,
      items: locks?.items || [],
      api: null,
      totalCostCents: locks?.cost || 0,
      weeklySolved: 0,
      weeklyAttempts: 0,
      errors: errors.slice(),
    };
  }

  function solveInner(input) {
    const { subs, offers } = normalizeCandidates(input.candidates);
    const subById = new Map(subs.map((sub) => [sub.id, sub]));
    const offerById = new Map(offers.map((offer) => [offer.id, offer]));
    const opts = readSolveOptions(input, subById, offerById);
    if (opts.errors.length) return errorResult(opts.errors);
    const locks = lockDetails(opts.locks, subById, opts.floor);
    if (locks.cost > opts.budget) return errorResult(["locks.overBudget"], locks);
    const remaining = opts.budget - locks.cost;
    const apiPlan = apiPlanFor(offers, opts.apiAllowed, opts.floor, opts.apiMix);
    const choices = eligibleChoices(opts.allowed, opts.locks, subById, opts.floor);
    const available = choices.reduce((sum, choice) => sum + choice.cost * choice.qty, 0);
    const limit = Math.max(0, Math.min(remaining, available));
    const dpData = runDp(choices, limit, locks.solved);
    const ctx = {
      ...opts,
      lockCost: locks.cost,
      lockSolved: locks.solved,
      lockAttempts: locks.attempts,
      lockItems: locks.items,
      remainingBudget: remaining,
      apiPlan,
      subById,
      dpData,
    };
    return buildResult(chooseBest(dpData, ctx), ctx);
  }

  function solve(input) {
    try {
      return solveInner(input && typeof input === "object" ? input : {});
    } catch (error) {
      return errorResult(["internal.error"]);
    }
  }
  // -------------------------------------------------------------------------
  // Compare: alternatives, scenario re-optimization, fixed mid purchase
  // -------------------------------------------------------------------------
  function solveInputFor(input, candidates) {
    return {
      candidates,
      budgetCents: input.budgetCents,
      allowed: input.allowed,
      locks: input.locks,
      apiAllowed: input.apiAllowed,
      qualityFloorPct: input.qualityFloorPct,
      apiMix: input.apiMix === true,
    };
  }

  function candidatesForScenario(input, scenario) {
    if (input.scenarioCandidates && input.scenarioCandidates[scenario]) {
      return input.scenarioCandidates[scenario];
    }
    if (input.latest) {
      return buildCandidates(input.latest, {
        billing: input.billing,
        scenario,
      });
    }
    return input.candidates || { subscriptions: [], apiOffers: [] };
  }

  function apiResultSignature(result) {
    if (Array.isArray(result.apiItems) && result.apiItems.length) {
      return `mix:${result.apiItems.map((item) => `${item.id}=${item.costCents}`).join("+")}`;
    }
    return result.api ? result.api.id : "";
  }

  function resultSignature(result) {
    const parts = (result.items || [])
      .filter((item) => item.qty > 0)
      .map((item) => `${item.id}=${String(item.qty).padStart(2, "0")}`)
      .sort(byId);
    return `${parts.join("|")}#${apiResultSignature(result)}`;
  }

  function sameSelection(a, b) {
    if (!a || !b) return false;
    const apiA = a.api ? a.api.costCents : 0;
    const apiB = b.api ? b.api.costCents : 0;
    return resultSignature(a) === resultSignature(b) && a.totalCostCents === b.totalCostCents && apiA === apiB;
  }

  function betterResult(a, b) {
    if (!b) return true;
    if (a.weeklySolved !== b.weeklySolved) return a.weeklySolved > b.weeklySolved;
    if (a.totalCostCents !== b.totalCostCents) return a.totalCostCents < b.totalCostCents;
    return byId(resultSignature(a), resultSignature(b)) < 0;
  }

  function apiOnlyAlternative(input, candidates, best, floor) {
    const { offers } = normalizeCandidates(candidates);
    const apiAllowed = Array.isArray(input.apiAllowed) ? input.apiAllowed : [];
    const plan = apiPlanFor(offers, apiAllowed, floor, input.apiMix === true);
    const available = best.feasible && !!plan;
    if (!available) {
      return { id: "api-only", label: "API-only", available: false, duplicate: false, result: null };
    }
    const altInput = solveInputFor(input, candidates);
    altInput.allowed = {};
    const result = solve(altInput);
    return { id: "api-only", label: "API-only", available: true, duplicate: sameSelection(result, best), result };
  }

  function singleTierAlternative(input, candidates, best, floor) {
    const { subs } = normalizeCandidates(candidates);
    const subById = new Map(subs.map((sub) => [sub.id, sub]));
    const allowed = input.allowed && typeof input.allowed === "object" ? input.allowed : {};
    const locks = input.locks && typeof input.locks === "object" ? input.locks : {};
    let winner = null;
    for (const id of best.feasible ? sortedKeys(allowed) : []) {
      if (locks[id] > 0) continue;
      const sub = subById.get(id);
      if (!sub || sub.scorePct < floor || sub.priceCents <= 0) continue;
      const cap = Math.min(allowed[id], sub.maxQty, MAX_QTY);
      if (!(cap > 0)) continue;
      const altInput = solveInputFor(input, candidates);
      altInput.allowed = { [id]: cap };
      altInput.apiAllowed = [];
      const result = solve(altInput);
      if (!result.items.some((item) => item.id === id && item.qty > 0)) continue;
      if (betterResult(result, winner)) winner = result;
    }
    if (!winner) {
      return { id: "single-tier", label: "Best single-tier", available: false, duplicate: false, result: null };
    }
    return { id: "single-tier", label: "Best single-tier", available: true, duplicate: sameSelection(winner, best), result: winner };
  }

  function evaluateFixed(mid, candidates, input) {
    if (!mid.feasible) return mid;
    const { subs, offers } = normalizeCandidates(candidates);
    const subById = new Map(subs.map((sub) => [sub.id, sub]));
    const offerById = new Map(offers.map((offer) => [offer.id, offer]));
    const floor = isFiniteNumber(input.qualityFloorPct) ? input.qualityFloorPct : 0;
    const items = [];
    let cost = 0;
    let solved = 0;
    let attempts = 0;
    for (const item of mid.items || []) {
      const sub = subById.get(item.id);
      if (!sub) continue;
      const weeklySolved = (sub.scorePct >= floor ? sub.weeklySolved : 0) * item.qty;
      const weeklyAttempts = sub.weeklyAttempts * item.qty;
      const costCents = sub.priceCents * item.qty;
      items.push({ id: item.id, qty: item.qty, costCents, weeklySolved, weeklyAttempts });
      cost += costCents;
      solved += weeklySolved;
      attempts += weeklyAttempts;
    }
    const midApi = Array.isArray(mid.apiItems) && mid.apiItems.length
      ? mid.apiItems
      : mid.api && mid.api.costCents > 0
        ? [mid.api]
        : [];
    const apiItems = [];
    for (const item of midApi) {
      const offer = offerById.get(item.id);
      if (!offer || offer.scorePct < floor) continue;
      const costCents = item.costCents;
      apiItems.push({
        id: offer.id,
        costCents,
        weeklySolved: costCents * offer.solvedPerMonthlyCent,
        weeklyAttempts: costCents * offer.attemptsPerMonthlyCent,
      });
      cost += costCents;
      solved += costCents * offer.solvedPerMonthlyCent;
      attempts += costCents * offer.attemptsPerMonthlyCent;
    }
    let api = null;
    if (apiItems.length === 1) api = apiItems[0];
    else if (apiItems.length > 1) {
      const apiSolved = apiItems.reduce((sum, item) => sum + item.weeklySolved, 0);
      const apiAttempts = apiItems.reduce((sum, item) => sum + item.weeklyAttempts, 0);
      api = {
        id: "mixed",
        costCents: apiItems.reduce((sum, item) => sum + item.costCents, 0),
        weeklySolved: apiSolved,
        weeklyAttempts: apiAttempts,
      };
    }
    const result = {
      feasible: true,
      items,
      api,
      totalCostCents: cost,
      weeklySolved: solved,
      weeklyAttempts: attempts,
      errors: [],
    };
    if (apiItems.length > 1) result.apiItems = apiItems;
    return result;
  }

  function span(values) {
    return { min: Math.min(...values), max: Math.max(...values) };
  }

  function scenarioRanges(scenarios) {
    const names = ["low", "mid", "high"];
    const optimized = names.map((name) => scenarios[name].optimized);
    const fixed = names.map((name) => scenarios[name].fixedMid);
    return {
      optimizedWeeklySolved: span(optimized.map((r) => r.weeklySolved)),
      fixedMidWeeklySolved: span(fixed.map((r) => r.weeklySolved)),
      optimizedCostCents: span(optimized.map((r) => r.totalCostCents)),
      fixedMidCostCents: span(fixed.map((r) => r.totalCostCents)),
    };
  }

  function compareInner(input) {
    const scenarios = {};
    for (const name of SCENARIOS) {
      const candidates = candidatesForScenario(input, name);
      scenarios[name] = { candidates, optimized: solve(solveInputFor(input, candidates)) };
    }
    for (const name of SCENARIOS) {
      scenarios[name].fixedMid = evaluateFixed(scenarios.mid.optimized, scenarios[name].candidates, input);
    }
    const bestName = SCENARIOS.includes(input.scenario) ? input.scenario : "mid";
    const best = scenarios[bestName].optimized;
    const floor = isFiniteNumber(input.qualityFloorPct) ? input.qualityFloorPct : 0;
    const apiOnly = apiOnlyAlternative(input, scenarios[bestName].candidates, best, floor);
    const singleTier = singleTierAlternative(input, scenarios[bestName].candidates, best, floor);
    const stable = best.feasible &&
      sameSelection(scenarios.low.optimized, scenarios.mid.optimized) &&
      sameSelection(scenarios.mid.optimized, scenarios.high.optimized);
    const ranges = scenarioRanges(scenarios);
    return {
      best,
      alternatives: [apiOnly, singleTier],
      apiOnly,
      singleTier,
      scenarios,
      stable,
      ranges,
      scenarioRanges: ranges,
    };
  }

  function compare(input) {
    try {
      return compareInner(input && typeof input === "object" ? input : {});
    } catch (error) {
      const empty = errorResult(["internal.error"]);
      return {
        best: empty,
        alternatives: [],
        apiOnly: null,
        singleTier: null,
        scenarios: {},
        stable: false,
        ranges: {},
        scenarioRanges: {},
        errors: ["internal.error"],
      };
    }
  }
  // -------------------------------------------------------------------------
  // URL hash state: explicit allowlist only, never usage data
  // -------------------------------------------------------------------------
  function encodePairs(map, limit) {
    const out = [];
    for (const id of sortedKeys(map || {})) {
      const safe = safeId(id);
      if (!safe || isReservedId(id)) continue;
      const qty = clampInt(map[id], 0, limit, 0);
      out.push([safe, qty]);
    }
    return JSON.stringify(out);
  }

  function encodeState(obj) {
    const state = obj && typeof obj === "object" ? obj : {};
    const params = new URLSearchParams();
    const budget = clampInt(state.budgetCents, 0, MAX_BUDGET_CENTS, DEFAULT_BUDGET_CENTS);
    params.set("b", String(budget / 100));
    params.set("bill", state.billing === "annual" ? "annual" : "monthly");
    params.set("unit", state.unit === "api" ? "api" : "tasks");
    const reference = safeId(state.reference);
    if (reference) params.set("ref", reference);
    const floor = isFiniteNumber(state.qualityFloorPct) ? clamp(state.qualityFloorPct, 0, 100) : 0;
    params.set("floor", String(floor));
    params.set("allow", encodePairs(state.allowed, MAX_QTY));
    params.set("lock", encodePairs(state.locks, MAX_QTY));
    const api = encodeApiAllowed(state.apiAllowed);
    if (api !== null) params.set("api", api);
    const apiMix = state.apiMix === true || state.apiMix === "on";
    params.set("mix", apiMix ? "1" : "0");
    return params.toString();
  }

  function encodeApiAllowed(value) {
    if (!Array.isArray(value)) return null;
    const out = [];
    for (const id of value) {
      const safe = safeApiId(id);
      if (safe && !isReservedId(safe) && !out.includes(safe)) out.push(safe);
    }
    return out.join(",");
  }

  function decodePairs(raw, limit) {
    const out = {};
    if (!raw) return out;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      return out;
    }
    if (!Array.isArray(parsed)) return out;
    for (const entry of parsed) {
      if (!Array.isArray(entry) || entry.length !== 2) continue;
      const id = safeId(entry[0]);
      if (!id || isReservedId(id)) continue;
      out[id] = clampInt(Number(entry[1]), 0, limit, 0);
    }
    return out;
  }

  function decodeApiAllowed(raw) {
    if (raw == null) return null;
    const out = [];
    for (const id of raw.split(",")) {
      const safe = safeApiId(id);
      if (safe && !isReservedId(safe) && !out.includes(safe)) out.push(safe);
    }
    return out;
  }

  function decodeState(hashQuery) {
    let query = typeof hashQuery === "string" ? hashQuery : "";
    query = query.replace(/^#/, "").replace(/^optimizer\?/, "").replace(/^\?/, "");
    const params = new URLSearchParams(query);
    const rawBudget = params.get("b");
    const parsedBudget = rawBudget == null ? NaN : Number(rawBudget);
    const budgetCents = Number.isFinite(parsedBudget)
      ? clamp(Math.round(parsedBudget * 100), 0, MAX_BUDGET_CENTS)
      : DEFAULT_BUDGET_CENTS;
    const billing = params.get("bill") === "annual" || params.get("billing") === "annual" ? "annual" : "monthly";
    const unit = params.get("unit") === "api" ? "api" : "tasks";
    const floorRaw = Number(params.get("floor"));
    return {
      budgetCents,
      billing,
      unit,
      reference: safeId(params.get("ref") || params.get("reference")),
      qualityFloorPct: params.get("floor") == null || !Number.isFinite(floorRaw) ? 0 : clamp(floorRaw, 0, 100),
      allowed: decodePairs(params.get("allow"), MAX_QTY),
      locks: decodePairs(params.get("lock"), MAX_QTY),
      apiAllowed: decodeApiAllowed(params.get("api")),
      apiMix: ["1", "true", "on"].includes(params.get("mix")),
      hasAllowed: params.has("allow"),
      hasApi: params.has("api"),
    };
  }

  return {
    buildCandidates,
    replacementValue,
    listReferences,
    defaultReference,
    solve,
    compare,
    encodeState,
    decodeState,
    MAX_BUDGET_CENTS,
    DEFAULT_BUDGET_CENTS,
    MAX_QTY,
  };
});
