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
  const DEFAULT_BUDGET_CENTS = 10000;
  const DEFAULT_MAX_QTY = 5;
  const SCENARIOS = ["low", "mid", "high"];

  const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
  const isFiniteNumber = (v) => typeof v === "number" && Number.isFinite(v);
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
  // Candidates: reset-free observed metrics (or matched5m when requested)
  // -------------------------------------------------------------------------
  function metricsFor(plan, cacheMode) {
    const metrics = plan && plan.metrics;
    if (!metrics) return null;
    if (cacheMode === "5m" && metrics.matched5m) return metrics.matched5m;
    return metrics.observed || null;
  }

  function priceFor(tier, billing) {
    const monthly = isFiniteNumber(tier.monthlyUsd) ? tier.monthlyUsd : 0;
    if (billing !== "annual") return { cents: Math.round(monthly * 100), fallback: false };
    if (tier.annualUsd == null) return { cents: Math.round(monthly * 100), fallback: true };
    if (!isFiniteNumber(tier.annualUsd)) return { cents: Math.round(monthly * 100), fallback: true };
    return { cents: Math.round(tier.annualUsd * 100), fallback: false };
  }

  function buildTier(tier, plans, billing, cacheMode, scenario) {
    if (!tier || !safeId(tier.id)) return null;
    const metrics = metricsFor(plans.get(tier.basePlan), cacheMode);
    if (!metrics) return null;
    const model = tier.model || {};
    const score = isFiniteNumber(model.scorePct) ? model.scorePct : 0;
    const mult = tier.multiplier && isFiniteNumber(tier.multiplier[scenario]) ? tier.multiplier[scenario] : 1;
    const baseTasks = isFiniteNumber(metrics.weeklyTasks) ? metrics.weeklyTasks : 0;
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
      weeklySolved: (attempts * score) / 100,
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
    const rate = weeksPerMonth > 0 ? score / 100 / denom : 0;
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
      assumptions: Array.isArray(offer.assumptions) ? offer.assumptions.slice() : [],
      deviationReview: offer.deviationReview || null,
    };
  }

  function buildCandidates(latest, options) {
    const opts = options || {};
    const billing = opts.billing === "annual" ? "annual" : "monthly";
    const cacheMode = opts.cacheMode === "5m" || opts.cacheMode === "matched5m" ? "5m" : "observed";
    const scenario = SCENARIOS.includes(opts.scenario) ? opts.scenario : "mid";
    const data = latest || {};
    const optimizer = data.optimizer || {};
    const plans = new Map(
      (Array.isArray(data.plans) ? data.plans : []).filter((p) => p && p.id).map((p) => [p.id, p])
    );
    const W = isFiniteNumber(data.weeksPerMonth) && data.weeksPerMonth > 0 ? data.weeksPerMonth : 0;
    const tiers = Array.isArray(optimizer.tiers) ? optimizer.tiers : [];
    const offers = Array.isArray(optimizer.apiOffers) ? optimizer.apiOffers : [];
    const subscriptions = tiers
      .map((tier) => buildTier(tier, plans, billing, cacheMode, scenario))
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
    if (!isFiniteNumber(solved) || !isFiniteNumber(cost) || !isFiniteNumber(score)) return 0;
    if (cost < 0 || score <= 0) return 0;
    return (solved * cost) / (score / 100);
  }

  function needToSolvedPerWeek(value, unit, referenceOffer) {
    const amount = Number(value);
    if (!isFiniteNumber(amount)) return 0;
    if (unit !== "api") return amount;
    const perSolved = replacementValue(1, referenceOffer);
    return perSolved > 0 ? amount / perSolved : 0;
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
      if (["__proto__", "prototype", "constructor"].includes(id)) continue;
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

  function readCap(value, errors) {
    if (value == null) return null;
    if (!isFiniteNumber(value) || value < 0) {
      pushError(errors, "cap.invalid");
      return null;
    }
    return value;
  }

  function readNeed(value, goal, errors) {
    if (value == null) {
      if (goal === "cover") pushError(errors, "need.required");
      return null;
    }
    if (!isFiniteNumber(value) || value < 0) {
      pushError(errors, "need.invalid");
      return null;
    }
    return value;
  }

  function readSolveOptions(input, subById, offerById) {
    const errors = [];
    const budget = readBudget(input.budgetCents, errors);
    const allowed = readQtyMap(input.allowed, subById, "allowed.invalid", errors);
    const locks = readQtyMap(input.locks, subById, "locks.invalid", errors);
    const apiAllowed = readApiAllowed(input.apiAllowed, offerById, errors);
    const floor = readFloor(input.qualityFloorPct, errors);
    const goal = input.goal == null ? "max" : input.goal;
    if (goal !== "max" && goal !== "cover") pushError(errors, "goal.invalid");
    const cap = readCap(input.capSolvedPerWeek, errors);
    const need = readNeed(input.needSolvedPerWeek, goal, errors);
    return { errors, budget, allowed, locks, apiAllowed, floor, goal, cap, need };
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
      if (hasOwn(locks, id)) continue;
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
  function centsToReach(gap, rate) {
    if (!(gap > 0) || !(rate > 0)) return 0;
    const estimate = gap / rate;
    if (!Number.isFinite(estimate)) return MAX_BUDGET_CENTS * 2 + 1;
    let cents = Math.max(1, Math.ceil(estimate));
    for (let i = 0; i < 4 && cents > 1 && (cents - 1) * rate >= gap; i++) cents--;
    for (let i = 0; i < 4 && cents * rate < gap; i++) cents++;
    return cents;
  }

  function evaluateSpend(spend, dpValue, ctx) {
    const remaining = ctx.remainingBudget - spend;
    const rate = ctx.api ? ctx.api.solvedPerMonthlyCent : 0;
    let apiCents = 0;
    let feasible = true;
    if (ctx.goal === "cover") {
      const gap = ctx.need - dpValue;
      if (gap > 0) {
        if (!(rate > 0)) {
          feasible = false;
        } else {
          apiCents = centsToReach(gap, rate);
          if (apiCents > remaining) {
            apiCents = remaining;
            feasible = false;
          }
        }
      }
    } else if (rate > 0) {
      if (ctx.cap != null && dpValue >= ctx.cap) {
        apiCents = 0;
      } else if (ctx.cap != null && dpValue + remaining * rate >= ctx.cap) {
        apiCents = Math.min(remaining, centsToReach(ctx.cap - dpValue, rate));
      } else {
        apiCents = remaining;
      }
    }
    const weeklySolved = dpValue + apiCents * rate;
    const objective = ctx.goal === "max" && ctx.cap != null ? Math.min(ctx.cap, weeklySolved) : weeklySolved;
    return { spend, dpValue, apiCents, total: spend + apiCents, weeklySolved, objective, feasible };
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
    const apiId = chosen.apiCents > 0 && ctx.api ? ctx.api.id : "";
    chosen.signature = `${parts.join("|")}#${apiId}`;
    return chosen.signature;
  }

  function capacityKey(candidate, ctx) {
    return candidate.dpValue + (ctx.api ? (ctx.budget - candidate.spend) * ctx.api.solvedPerMonthlyCent : 0);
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

  function betterCover(a, b, ctx) {
    if (!b) return true;
    if (a.feasible !== b.feasible) return a.feasible;
    if (a.feasible) {
      if (a.total !== b.total) return a.total < b.total;
      if (a.weeklySolved !== b.weeklySolved) return a.weeklySolved > b.weeklySolved;
    } else {
      const shortA = ctx.need - a.weeklySolved;
      const shortB = ctx.need - b.weeklySolved;
      if (shortA !== shortB) return shortA < shortB;
      if (a.weeklySolved !== b.weeklySolved) return a.weeklySolved > b.weeklySolved;
      if (a.total !== b.total) return a.total < b.total;
    }
    return byId(selectionSignature(a, ctx), selectionSignature(b, ctx)) < 0;
  }

  function chooseBest(dpData, ctx) {
    let best = null;
    for (let spend = 0; spend < dpData.dp.length; spend++) {
      const dpValue = dpData.dp[spend];
      if (dpValue === -Infinity) continue;
      const candidate = evaluateSpend(spend, dpValue, ctx);
      const better = ctx.goal === "cover" ? betterCover(candidate, best, ctx) : betterMax(candidate, best, ctx);
      if (better) best = candidate;
    }
    return best || { spend: 0, dpValue: ctx.lockSolved, apiCents: 0, total: ctx.lockCost, weeklySolved: ctx.lockSolved, objective: ctx.lockSolved, feasible: false };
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
    let api = null;
    if (chosen.apiCents > 0 && ctx.api) {
      api = {
        id: ctx.api.id,
        costCents: chosen.apiCents,
        weeklySolved: chosen.apiCents * ctx.api.solvedPerMonthlyCent,
        weeklyAttempts: chosen.apiCents * ctx.api.attemptsPerMonthlyCent,
      };
    }
    const apiSolved = api ? api.weeklySolved : 0;
    const apiAttempts = api ? api.weeklyAttempts : 0;
    const totalCostCents = ctx.lockCost + chosen.spend + (api ? api.costCents : 0);
    const feasible = ctx.goal === "cover" ? chosen.feasible : true;
    return {
      feasible,
      items,
      api,
      totalCostCents,
      weeklySolved: ctx.lockSolved + selectedSolved + apiSolved,
      weeklyAttempts: ctx.lockAttempts + selectedAttempts + apiAttempts,
      shortfall: ctx.goal === "cover" && !feasible ? Math.max(0, ctx.need - chosen.weeklySolved) : 0,
      errors: [],
    };
  }

  function errorResult(errors) {
    return {
      feasible: false,
      items: [],
      api: null,
      totalCostCents: 0,
      weeklySolved: 0,
      weeklyAttempts: 0,
      shortfall: 0,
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
    if (locks.cost > opts.budget) return errorResult(["locks.overBudget"]);
    const remaining = opts.budget - locks.cost;
    const api = bestApiOffer(offers, opts.apiAllowed, opts.floor);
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
      api,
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
      goal: input.goal,
      needSolvedPerWeek: input.needSolvedPerWeek,
      capSolvedPerWeek: input.capSolvedPerWeek,
    };
  }

  function candidatesForScenario(input, scenario) {
    if (input.scenarioCandidates && input.scenarioCandidates[scenario]) {
      return input.scenarioCandidates[scenario];
    }
    if (input.latest) {
      return buildCandidates(input.latest, {
        billing: input.billing,
        cacheMode: input.cacheMode,
        scenario,
      });
    }
    return input.candidates || { subscriptions: [], apiOffers: [] };
  }

  function resultSignature(result) {
    const parts = (result.items || [])
      .filter((item) => item.qty > 0)
      .map((item) => `${item.id}=${String(item.qty).padStart(2, "0")}`)
      .sort(byId);
    return `${parts.join("|")}#${result.api ? result.api.id : ""}`;
  }

  function sameSelection(a, b) {
    if (!a || !b) return false;
    const apiA = a.api ? a.api.costCents : 0;
    const apiB = b.api ? b.api.costCents : 0;
    return (
      resultSignature(a) === resultSignature(b) &&
      a.totalCostCents === b.totalCostCents &&
      apiA === apiB
    );
  }

  function betterResult(a, b, goal, need) {
    if (!b) return true;
    if (goal === "cover") {
      if (a.feasible !== b.feasible) return a.feasible;
      if (!a.feasible) {
        const shortA = need - a.weeklySolved;
        const shortB = need - b.weeklySolved;
        if (shortA !== shortB) return shortA < shortB;
      }
      if (a.totalCostCents !== b.totalCostCents) return a.totalCostCents < b.totalCostCents;
      if (a.weeklySolved !== b.weeklySolved) return a.weeklySolved > b.weeklySolved;
    } else {
      if (a.weeklySolved !== b.weeklySolved) return a.weeklySolved > b.weeklySolved;
      if (a.totalCostCents !== b.totalCostCents) return a.totalCostCents < b.totalCostCents;
    }
    return byId(resultSignature(a), resultSignature(b)) < 0;
  }

  function apiOnlyAlternative(input, candidates, best, floor) {
    const { offers } = normalizeCandidates(candidates);
    const apiAllowed = Array.isArray(input.apiAllowed) ? input.apiAllowed : [];
    const available = !!bestApiOffer(offers, apiAllowed, floor);
    if (!available) {
      return { id: "api-only", label: "API-only", available: false, duplicate: false, result: null };
    }
    const altInput = solveInputFor(input, candidates);
    altInput.allowed = {};
    const result = solve(altInput);
    return {
      id: "api-only",
      label: "API-only",
      available: true,
      duplicate: sameSelection(result, best),
      result,
    };
  }

  function singleTierAlternative(input, candidates, best, floor) {
    const { subs } = normalizeCandidates(candidates);
    const subById = new Map(subs.map((sub) => [sub.id, sub]));
    const allowed = input.allowed && typeof input.allowed === "object" ? input.allowed : {};
    const locks = input.locks && typeof input.locks === "object" ? input.locks : {};
    const goal = input.goal === "cover" ? "cover" : "max";
    const need = isFiniteNumber(input.needSolvedPerWeek) ? input.needSolvedPerWeek : 0;
    let winner = null;
    for (const id of sortedKeys(allowed)) {
      if (hasOwn(locks, id)) continue;
      const sub = subById.get(id);
      if (!sub || sub.scorePct < floor || sub.priceCents <= 0) continue;
      const cap = Math.min(allowed[id], sub.maxQty, MAX_QTY);
      if (!(cap > 0)) continue;
      const altInput = solveInputFor(input, candidates);
      altInput.allowed = { [id]: cap };
      const result = solve(altInput);
      if (!result.items.some((item) => item.id === id && item.qty > 0)) continue;
      if (betterResult(result, winner, goal, need)) winner = result;
    }
    if (!winner) {
      return { id: "single-tier", label: "Best single-tier", available: false, duplicate: false, result: null };
    }
    return {
      id: "single-tier",
      label: "Best single-tier",
      available: true,
      duplicate: sameSelection(winner, best),
      result: winner,
    };
  }

  function evaluateFixed(mid, candidates, input) {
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
    let api = null;
    if (mid.api && mid.api.costCents > 0) {
      const offer = offerById.get(mid.api.id);
      if (offer && offer.scorePct >= floor) {
        api = {
          id: offer.id,
          costCents: mid.api.costCents,
          weeklySolved: mid.api.costCents * offer.solvedPerMonthlyCent,
          weeklyAttempts: mid.api.costCents * offer.attemptsPerMonthlyCent,
        };
        cost += api.costCents;
        solved += api.weeklySolved;
        attempts += api.weeklyAttempts;
      }
    }
    const need = isFiniteNumber(input.needSolvedPerWeek) ? input.needSolvedPerWeek : null;
    return {
      feasible: need == null ? true : solved >= need,
      items,
      api,
      totalCostCents: cost,
      weeklySolved: solved,
      weeklyAttempts: attempts,
      shortfall: need == null ? 0 : Math.max(0, need - solved),
      errors: [],
    };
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
      fixedMidShortfall: span(fixed.map((r) => r.shortfall)),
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
    const stable =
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
      if (!safe || ["__proto__", "prototype", "constructor"].includes(id)) continue;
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
    params.set("cache", state.cacheMode === "5m" || state.cacheMode === "matched5m" ? "5m" : "observed");
    params.set("unit", state.unit === "api" ? "api" : "tasks");
    const reference = safeId(state.reference);
    if (reference) params.set("ref", reference);
    params.set("goal", state.goal === "cover" ? "cover" : "max");
    const need = isFiniteNumber(state.need) && state.need >= 0 ? Math.min(state.need, 1e6) : 0;
    params.set("need", String(need));
    const floor = isFiniteNumber(state.qualityFloorPct) ? clamp(state.qualityFloorPct, 0, 100) : 0;
    params.set("floor", String(floor));
    params.set("allow", encodePairs(state.allowed, MAX_QTY));
    params.set("lock", encodePairs(state.locks, MAX_QTY));
    return params.toString();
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
      if (!id || ["__proto__", "prototype", "constructor"].includes(id)) continue;
      out[id] = clampInt(Number(entry[1]), 0, limit, 0);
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
    const cacheRaw = params.get("cache") || params.get("cacheMode");
    const cacheMode = cacheRaw === "5m" || cacheRaw === "matched5m" ? "5m" : "observed";
    const unit = params.get("unit") === "api" ? "api" : "tasks";
    const goal = params.get("goal") === "cover" ? "cover" : "max";
    const needRaw = Number(params.get("need"));
    const floorRaw = Number(params.get("floor"));
    return {
      budgetCents,
      billing,
      cacheMode,
      unit,
      reference: safeId(params.get("ref") || params.get("reference")),
      goal,
      need: params.get("need") == null || !Number.isFinite(needRaw) ? 0 : clamp(needRaw, 0, 1e6),
      qualityFloorPct: params.get("floor") == null || !Number.isFinite(floorRaw) ? 0 : clamp(floorRaw, 0, 100),
      allowed: decodePairs(params.get("allow"), MAX_QTY),
      locks: decodePairs(params.get("lock"), MAX_QTY),
    };
  }

  return {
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
  };
});