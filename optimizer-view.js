/* Aarick's Coding Plan Value Index — Optimizer view (zero dependencies, file:// ready).
   Renders the budget optimizer from window.CPTOptimizer results. All copy comes from i18n/<lang>.js.
   The solver always maximizes expected solved FrontierCode tasks per week; the unit switch only
   changes how values are displayed (solved tasks or reference-model API dollars). */

(function () {
  "use strict";

  const I18N = window.CPTi18n;
  const { t, esc, num, int, usd, pct } = I18N;
  const O = window.CPTOptimizer;

  const BUDGET_CHIPS = [20, 50, 100, 200];
  const FLOORS = [0, 30, 40, 45];
  const API_COLOR = "chart-5";
  const API_SAMPLE_CENTS = 1000; // API rows show the value of $10 per month.

  let view = null; // { container, data, helpers, state }

  // ---------------------------------------------------------------------------
  // State: URL hash (#optimizer?b=50&…) plus defaults from the snapshot
  // ---------------------------------------------------------------------------

  function hashQuery() {
    const hash = window.location.hash || "";
    const i = hash.indexOf("?");
    return i >= 0 ? hash.slice(i + 1) : "";
  }

  function defaultState(data) {
    const opt = data.optimizer;
    const allowed = Object.fromEntries(opt.tiers.map((tier) => [tier.id, Math.min(tier.maxQty || 5, 5)]));
    const okOffers = opt.apiOffers.filter((offer) => offer.status === "ok").map((offer) => offer.id);
    const reference = O.defaultReference(data);
    return {
      budgetCents: 5000,
      billing: "monthly",
      cacheMode: "observed",
      unit: "tasks",
      reference: reference ? reference.id : "",
      goal: "max",
      need: 0,
      qualityFloorPct: 0,
      allowed,
      locks: {},
      api: okOffers,
    };
  }

  function readState(data) {
    const base = defaultState(data);
    const query = hashQuery();
    if (!query) return base;
    const decoded = O.decodeState(query);
    const params = new URLSearchParams(query);
    const known = new Set(data.optimizer.tiers.map((tier) => tier.id));
    const onlyKnown = (map) => Object.fromEntries(Object.entries(map).filter(([id]) => known.has(id)));
    const okIds = new Set(base.api);
    const api = params.has("api")
      ? (params.get("api") || "").split(",").filter((id) => okIds.has(id))
      : base.api;
    const refs = new Set(O.listReferences(data).map((ref) => ref.id));
    return {
      ...decoded,
      reference: refs.has(decoded.reference) ? decoded.reference : base.reference,
      allowed: params.has("allow") ? onlyKnown(decoded.allowed) : base.allowed,
      locks: onlyKnown(decoded.locks),
      api,
    };
  }

  function writeState(state) {
    const query = `${O.encodeState(state)}&api=${state.api.map(encodeURIComponent).join(",")}`;
    try {
      history.replaceState(null, "", `${window.location.pathname}${window.location.search}#optimizer?${query}`);
    } catch (e) {
      // file:// pages may refuse history updates; the view still works without a shareable hash.
    }
  }

  // ---------------------------------------------------------------------------
  // Formatting helpers
  // ---------------------------------------------------------------------------

  const cssVar = (v) => `var(--${String(v || API_COLOR).replace(/^--/, "")})`;
  const dot = (color) => `<span class="dot" aria-hidden="true" style="background:${cssVar(color)}"></span>`;
  const apiDot = () => `<span class="dot opt-api-dot" aria-hidden="true"></span>`;
  const dollars = (cents, digits) => usd(cents / 100, digits ?? (cents % 100 === 0 ? 0 : 2));
  const currencyAfter = () => usd(0, 0).trim().endsWith("$");
  const fmtMult = (v) => (Number.isInteger(v) ? int(v) : num(v, 1));

  function referenceOffer() {
    return O.listReferences(view.data).find((ref) => ref.id === view.state.reference) || null;
  }

  /** Value in the selected display unit; the solver result itself is always solved tasks per week. */
  function unitValue(solved) {
    if (view.state.unit === "api") return O.replacementValue(solved, referenceOffer());
    return solved;
  }

  function fmtUnit(solved, digits) {
    const value = unitValue(solved);
    if (view.state.unit === "api") return usd(value, digits ?? 0);
    return num(value, digits ?? (value >= 100 ? 0 : 1));
  }

  const unitSuffix = () => (view.state.unit === "api" ? t("opt.unit.apiWeek") : t("opt.unit.solvedWeek"));

  function tierById(id) {
    return view.data.optimizer.tiers.find((tier) => tier.id === id);
  }

  function offerById(id) {
    return view.data.optimizer.apiOffers.find((offer) => offer.id === id);
  }

  function tierName(tier) {
    return t("plan.text", { name: tier.product, tier: tier.tierLabel });
  }

  // ---------------------------------------------------------------------------
  // Solving
  // ---------------------------------------------------------------------------

  function solverInput(state) {
    const ref = referenceOffer();
    const need = O.needToSolvedPerWeek(state.need, state.unit, ref);
    return {
      latest: view.data,
      billing: state.billing,
      cacheMode: state.cacheMode,
      budgetCents: state.budgetCents,
      allowed: state.allowed,
      locks: state.locks,
      apiAllowed: state.api,
      qualityFloorPct: state.qualityFloorPct,
      goal: state.goal,
      needSolvedPerWeek: state.goal === "cover" ? need : undefined,
    };
  }

  // ---------------------------------------------------------------------------
  // Controls
  // ---------------------------------------------------------------------------

  function seg(key, options, label) {
    const id = `opt-${key}-label`;
    const buttons = options
      .map(
        ([value, text]) =>
          `<button type="button" class="seg-opt${view.state[key] === value ? " active" : ""}" data-opt-seg="${key}" data-value="${value}" aria-pressed="${view.state[key] === value}">${text}</button>`
      )
      .join("");
    return `
      <div class="control-group">
        <span id="${id}" class="control-label">${label}</span>
        <div class="seg-control" role="group" aria-labelledby="${id}">${buttons}</div>
      </div>`;
  }

  function budgetControl() {
    const suffix = currencyAfter();
    const sym = `<span class="opt-currency" aria-hidden="true">$</span>`;
    const input = `<input id="opt-budget" class="opt-input opt-budget-input" type="number" inputmode="decimal" min="0" max="${O.MAX_BUDGET_CENTS / 100}" step="1" value="${view.state.budgetCents / 100}" data-opt-field="budget" />`;
    const chips = BUDGET_CHIPS.map((v) => {
      const active = view.state.budgetCents === v * 100;
      return `<button type="button" class="seg-opt${active ? " active" : ""}" data-opt-budget="${v}" aria-pressed="${active}">${usd(v, 0)}</button>`;
    }).join("");
    return `
      <div class="control-group opt-budget-group">
        <label class="control-label" for="opt-budget">${t("opt.controls.budget")}</label>
        <div class="seg-control opt-budget-combo">
          <span class="opt-money${suffix ? " is-suffix" : ""}">${suffix ? input + sym : sym + input}</span>
          <span class="opt-budget-sep" aria-hidden="true"></span>
          <div class="opt-presets" role="group" aria-label="${esc(t("opt.controls.budgetPresets"))}">${chips}</div>
        </div>
      </div>`;
  }

  function needControl() {
    if (view.state.goal !== "cover") return "";
    return `
      <div class="control-group opt-need-group">
        <label class="control-label" for="opt-need">${t("opt.controls.need")}</label>
        <span class="opt-need-wrap">
          <input id="opt-need" class="opt-input" type="number" inputmode="decimal" min="0" step="1" value="${view.state.need}" data-opt-field="need" />
          <span class="opt-unit-tag">${unitSuffix()}</span>
        </span>
      </div>`;
  }

  function selectControl(id, field, label, options, current) {
    const opts = options
      .map(([value, text]) => `<option value="${esc(value)}"${String(current) === String(value) ? " selected" : ""}>${text}</option>`)
      .join("");
    return `
      <div class="control-group">
        <label class="control-label" for="${id}">${label}</label>
        <select id="${id}" class="opt-select" data-opt-field="${field}">${opts}</select>
      </div>`;
  }

  function controlsHtml() {
    const floors = FLOORS.map((f) => [f, f === 0 ? t("opt.controls.floorAny") : t("opt.controls.floorMin", { pct: pct(f, 0) })]);
    const refs = O.listReferences(view.data).map((ref) => [ref.id, esc(`${ref.displayName} (${ref.effort})`)]);
    return `
      <div class="opt-controls">
        <div class="controls-bar opt-controls-row">
          ${budgetControl()}
          ${seg("goal", [["max", t("opt.controls.goalMax")], ["cover", t("opt.controls.goalCover")]], t("opt.controls.goal"))}
          ${needControl()}
        </div>
        <div class="controls-bar opt-controls-row">
          ${seg("unit", [["tasks", t("opt.controls.unitTasks")], ["api", t("opt.controls.unitApi")]], t("opt.controls.unit"))}
          ${view.state.unit === "api" ? selectControl("opt-ref", "reference", t("opt.controls.reference"), refs, view.state.reference) : ""}
          ${seg("billing", [["monthly", t("controls.monthly")], ["annual", t("controls.annual")]], t("controls.billing"))}
          ${seg("cacheMode", [["observed", t("controls.observed1h")], ["5m", t("controls.matched5m")]], t("controls.claudeCache"))}
          ${selectControl("opt-floor", "floor", t("opt.controls.floor"), floors, view.state.qualityFloorPct)}
        </div>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Result card: best mix and alternatives on one shared scale
  // ---------------------------------------------------------------------------

  function mixText(result) {
    const parts = (result.items || [])
      .filter((item) => item.qty > 0)
      .map((item) => t("opt.mix.tier", { qty: int(item.qty), name: tierName(tierById(item.id)) }));
    if (result.api && result.api.costCents > 0) {
      const offer = offerById(result.api.id);
      parts.push(t("opt.mix.api", { amount: dollars(result.api.costCents), name: offer ? offer.displayName : result.api.id }));
    }
    return parts.length ? parts.join(" + ") : t("opt.mix.none");
  }

  function mixHtml(result) {
    const parts = (result.items || [])
      .filter((item) => item.qty > 0)
      .map((item) => {
        const tier = tierById(item.id);
        const text = t("opt.mix.tier", { qty: int(item.qty), name: tierName(tier) });
        return `<span class="opt-mix-part">${dot(tier.colorVar)}${esc(text)}</span>`;
      });
    if (result.api && result.api.costCents > 0) {
      const offer = offerById(result.api.id);
      const text = t("opt.mix.api", { amount: dollars(result.api.costCents), name: offer ? offer.displayName : result.api.id });
      parts.push(`<span class="opt-mix-part">${apiDot()}${esc(text)}</span>`);
    }
    return parts.length ? parts.join(' <span class="sr-only">+</span> ') : esc(t("opt.mix.none"));
  }

  function segLabelHtml(value) {
    const text = fmtUnit(value);
    return `<span class="seg-num" data-n="${text.length}">${esc(text)}</span>`;
  }

  function segments(result, scale) {
    const width = (v) => (scale > 0 ? ((v / scale) * 100).toFixed(2) : "0");
    const subs = (result.items || [])
      .filter((item) => item.qty > 0 && item.weeklySolved > 0)
      .map((item) => {
        const tier = tierById(item.id);
        const label = t("opt.mix.tier", { qty: int(item.qty), name: tierName(tier) });
        const title = `${label}: ${fmtUnit(item.weeklySolved)} ${unitSuffix()}`;
        return `<div class="stack-seg" style="width:${width(item.weeklySolved)}%;background:${cssVar(tier.colorVar)}" title="${esc(title)}">${segLabelHtml(item.weeklySolved)}</div>`;
      });
    if (result.api && result.api.weeklySolved > 0) {
      const offer = offerById(result.api.id);
      const label = t("opt.mix.api", { amount: dollars(result.api.costCents), name: offer ? offer.displayName : "" });
      const title = `${label}: ${fmtUnit(result.api.weeklySolved)} ${unitSuffix()}`;
      subs.push(
        `<div class="stack-seg opt-api-seg" style="width:${width(result.api.weeklySolved)}%" title="${esc(title)}">${segLabelHtml(result.api.weeklySolved)}</div>`
      );
    }
    return subs.join("");
  }

  function resultRow(label, result, scale, best, isBest) {
    const delta =
      !isBest && best.weeklySolved > 0
        ? `<span class="opt-delta">${t("opt.delta", { pct: pct(((result.weeklySolved - best.weeklySolved) / best.weeklySolved) * 100, 0) })}</span>`
        : "";
    return `
      <div class="breakdown-row opt-row${isBest ? " is-best" : ""}">
        <div class="roi-name">
          <strong>${label}</strong>
          <span class="opt-mix">${mixHtml(result)}</span>
        </div>
        <div class="stacked-track">${segments(result, scale)}</div>
        <div class="roi-val">
          <span class="opt-val-main"><strong>${fmtUnit(result.weeklySolved)}</strong> <span class="metric-unit">${unitSuffix()}</span></span>
          <span class="opt-sub">${t("opt.costOf", { cost: dollars(result.totalCostCents) })}${delta ? " · " : ""}${delta}</span>
        </div>
      </div>`;
  }

  /** How the recommendation holds up when derived quotas sit at the low or high end of their sourced range. */
  function stabilityNote(cmp) {
    const r = cmp.ranges && cmp.ranges.fixedMidWeeklySolved;
    if (!r) return "";
    const range =
      r.max - r.min > 1e-6 ? t("opt.range", { lo: fmtUnit(r.min), hi: fmtUnit(r.max), unit: unitSuffix() }) : "";
    if (cmp.stable) return [t("opt.stable"), range].filter(Boolean).join(" · ");
    const mid = mixText(cmp.best);
    const others = ["low", "high"]
      .map((name) => [name, cmp.scenarios && cmp.scenarios[name] && cmp.scenarios[name].optimized])
      .filter(([, res]) => res && mixText(res) !== mid)
      .map(([name, res]) => t(`opt.scenario.${name}`, { mix: mixText(res) }));
    return [range, ...others].filter(Boolean).join(" · ");
  }

  function errorNote(result) {
    if (!result.errors || !result.errors.length) return "";
    return `<p class="opt-warn">${t("opt.error.input")}</p>`;
  }

  function resultHtml(cmp) {
    const best = cmp.best;
    const alts = [
      [t("opt.alt.apiOnly"), cmp.apiOnly],
      [t("opt.alt.singleTier"), cmp.singleTier],
    ].filter(([, alt]) => alt && alt.available && !alt.duplicate && alt.result);
    const scale = Math.max(best.weeklySolved, ...alts.map(([, alt]) => alt.result.weeklySolved), 1e-9);
    const budget = dollars(view.state.budgetCents);
    const shortfall =
      view.state.goal === "cover" && best.shortfall > 0
        ? `<p class="opt-warn">${t("opt.shortfall", { gap: fmtUnit(best.shortfall), unit: unitSuffix(), budget })}</p>`
        : "";
    const lockedOver = (best.errors || []).some((code) => /lock/i.test(code) || /budget/i.test(code));
    return `
      <div class="surface-card breakdown-card opt-result" aria-live="polite">
        ${errorNote(best)}
        ${lockedOver ? "" : shortfall}
        ${resultRow(t("opt.best"), best, scale, best, true)}
        ${alts.map(([label, alt]) => resultRow(label, alt.result, scale, best, false)).join("")}
        <div class="chart-legend opt-legend">
          <span class="opt-budget-use">${t("opt.budgetUse", { cost: dollars(best.totalCostCents), budget })}</span>
          <span class="opt-stability">${stabilityNote(cmp)}</span>
        </div>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Option tables
  // ---------------------------------------------------------------------------

  function basisBadge(tier) {
    if (tier.basis === "measured") return `<span class="badge-soft">${t("opt.basis.measured")}</span>`;
    const m = tier.multiplier;
    const range = m.low === m.high ? `${fmtMult(m.mid)}×` : `${fmtMult(m.low)}–${fmtMult(m.high)}×`;
    const title = t("opt.basis.derivedTitle", { basis: t(`opt.basis.${tier.multiplierBasis}`), confidence: view.helpers.confidenceLabel(tier.confidence) });
    return `<span class="badge-soft opt-derived" title="${esc(title)}">${t("opt.basis.derived", { range })}</span>`;
  }

  function numberInput(field, id, value, max, label, extraClass) {
    return `<input class="opt-input opt-qty${extraClass ? ` ${extraClass}` : ""}" type="number" inputmode="numeric" min="0" max="${max}" step="1" value="${value}" data-opt-${field}="${esc(id)}" aria-label="${esc(label)}" />`;
  }

  function tierRow(tier, candidate) {
    const allowed = Object.prototype.hasOwnProperty.call(view.state.allowed, tier.id);
    const cap = allowed ? view.state.allowed[tier.id] : Math.min(tier.maxQty || 5, 5);
    const locked = view.state.locks[tier.id] || 0;
    const name = tierName(tier);
    const perCopy = candidate ? candidate.weeklySolved : 0;
    const perDollar = candidate && candidate.priceCents > 0 ? (perCopy / candidate.priceCents) * 10000 : 0;
    const price = candidate ? dollars(candidate.priceCents) : "—";
    const fallback = candidate && candidate.billingFallback ? `<span class="opt-mo-only">${t("opt.monthlyOnly")}</span>` : "";
    const model = tier.model ? `${esc(tier.model.displayName)} (${esc(tier.model.effort)})` : "";
    return `
      <tr class="${allowed ? "" : "is-off"}">
        <td class="opt-check-col"><label class="opt-check-hit"><input type="checkbox" class="opt-check" data-opt-allow="${esc(tier.id)}" ${allowed ? "checked" : ""} aria-label="${esc(t("opt.th.use"))}: ${esc(name)}" /></label></td>
        <td><span class="plan-inline">${dot(tier.colorVar)}<strong>${esc(tier.product)}</strong><span class="plan-tier">${esc(tier.tierLabel)}</span></span></td>
        <td><span class="model-tag">${model}</span></td>
        <td>${basisBadge(tier)}</td>
        <td class="num">${price}${fallback}</td>
        <td class="num">${fmtUnit(perCopy)}</td>
        <td class="num">${fmtUnit(perDollar, view.state.unit === "api" ? 0 : 1)}</td>
        <td class="num">${numberInput("cap", tier.id, cap, O.MAX_QTY, `${t("opt.th.max")}: ${name}`)}</td>
        <td class="num">${numberInput("lock", tier.id, locked, O.MAX_QTY, `${t("opt.th.have")}: ${name}`, locked > 0 ? "is-locked" : "")}</td>
      </tr>`;
  }

  function tiersTable(candidates) {
    const byId = new Map(candidates.subscriptions.map((c) => [c.id, c]));
    const tiers = [...view.data.optimizer.tiers].sort(
      (a, b) => a.vendor.localeCompare(b.vendor) || a.monthlyUsd - b.monthlyUsd || a.id.localeCompare(b.id)
    );
    return `
      <section class="chart-section">
        <div class="section-label">
          <h2>${t("opt.section.tiers")}</h2>
          <span class="section-sub">${t("opt.section.tiersSub")}</span>
        </div>
        <div class="surface-card">
          <div class="table-wrap opt-table-wrap">
            <table class="data-table opt-table">
              <thead><tr>
                <th class="opt-check-col"><span class="sr-only">${t("opt.th.use")}</span></th>
                <th>${t("opt.th.tier")}</th>
                <th>${t("api.th.model")}</th>
                <th>${t("opt.th.basis")}</th>
                <th class="num">${t("opt.th.price")}</th>
                <th class="num">${t("opt.th.perCopy", { unit: unitSuffix() })}</th>
                <th class="num">${t("opt.th.per100")}</th>
                <th class="num"><span class="opt-th-hint" title="${esc(t("opt.th.maxTitle"))}">${t("opt.th.max")}</span></th>
                <th class="num"><span class="opt-th-hint" title="${esc(t("opt.th.haveTitle"))}">${t("opt.th.have")}</span></th>
              </tr></thead>
              <tbody>${tiers.map((tier) => tierRow(tier, byId.get(tier.id))).join("")}</tbody>
            </table>
          </div>
        </div>
      </section>`;
  }

  function offerRow(offer, candidate) {
    const ok = offer.status === "ok";
    const on = ok && view.state.api.includes(offer.id);
    const p = offer.pricePerM || {};
    const rate = (v) => (v == null ? "—" : usd(v, v < 0.1 ? 3 : 2));
    const sample = candidate ? candidate.solvedPerMonthlyCent * API_SAMPLE_CENTS : 0;
    let note = "";
    if (!ok) note = I18N.has(`opt.offer.reason.${offer.reason}`) ? t(`opt.offer.reason.${offer.reason}`) : t("opt.offer.reason.other");
    else if (offer.deviationReview) note = t("opt.offer.reviewed", { dev: pct(offer.deviationPct, 0) });
    return `
      <tr class="${on ? "" : "is-off"}${ok ? "" : " is-disabled"}">
        <td class="opt-check-col"><label class="opt-check-hit"><input type="checkbox" class="opt-check" data-opt-api="${esc(offer.id)}" ${on ? "checked" : ""} ${ok ? "" : "disabled"} aria-label="${esc(t("opt.th.use"))}: ${esc(offer.displayName)}" /></label></td>
        <td><span class="plan-inline">${apiDot()}<strong>${esc(offer.displayName)}</strong><span class="plan-tier">${esc(offer.vendor)} · ${esc(offer.effort)}</span></span></td>
        <td class="num">${pct(offer.scorePct, 1)}</td>
        <td class="num">${rate(p.input)} · ${rate(p.cacheRead)} · ${rate(p.output)}</td>
        <td class="num">${offer.costPerTaskUsd != null ? usd(offer.costPerTaskUsd, 2) : "—"}</td>
        <td class="num">${ok ? fmtUnit(sample, view.state.unit === "api" ? 0 : 2) : "—"}</td>
        <td class="opt-note">${esc(note)}</td>
      </tr>`;
  }

  function offersTable(candidates) {
    const byId = new Map(candidates.apiOffers.map((c) => [c.id, c]));
    const offers = [...view.data.optimizer.apiOffers].sort(
      (a, b) => (a.status === "ok" ? 0 : 1) - (b.status === "ok" ? 0 : 1) || (a.costPerTaskUsd || 0) - (b.costPerTaskUsd || 0)
    );
    if (!offers.length) return `<p class="opt-warn">${t("opt.noPrices")}</p>`;
    return `
      <section class="chart-section">
        <div class="section-label">
          <h2>${t("opt.section.api")}</h2>
          <span class="section-sub">${t("opt.section.apiSub")}</span>
        </div>
        <div class="surface-card">
          <div class="table-wrap opt-table-wrap">
            <table class="data-table opt-table">
              <thead><tr>
                <th class="opt-check-col"><span class="sr-only">${t("opt.th.use")}</span></th>
                <th>${t("api.th.model")}</th>
                <th class="num">${t("opt.th.score")}</th>
                <th class="num">${t("opt.th.rates")}</th>
                <th class="num">${t("opt.th.costTask")}</th>
                <th class="num">${t("opt.th.per10", { unit: unitSuffix() })}</th>
                <th>${t("opt.th.note")}</th>
              </tr></thead>
              <tbody>${offers.map((offer) => offerRow(offer, byId.get(offer.id))).join("")}</tbody>
            </table>
          </div>
        </div>
      </section>`;
  }

  function sourcesHtml() {
    const opt = view.data.optimizer;
    const src = opt.priceSource || {};
    const derived = opt.tiers.filter((tier) => tier.basis === "derived");
    const links = derived
      .map((tier) => {
        const refs = (tier.sources || [])
          .map((s) => `<a href="${esc(s.url)}" rel="noopener" target="_blank">${esc(s.label)}</a>`)
          .join(" · ");
        return `<li><strong>${esc(tierName(tier))}</strong> — ${refs}</li>`;
      })
      .join("");
    const ref = referenceOffer();
    return `
      <section class="chart-section">
        <div class="section-label"><h2>${t("opt.section.method")}</h2></div>
        <div class="meth-card">
          <ul>
            <li>${t("opt.method.objective")}</li>
            <li>${t("opt.method.api", { source: src.name || "OpenRouter", date: src.fetchedAt ? I18N.date(src.fetchedAt) : "—" })}</li>
            <li>${ref ? t("opt.method.unit", { model: `${ref.displayName} (${ref.effort})`, cost: usd(ref.costPerTaskUsd, 2), score: pct(ref.scorePct, 1) }) : ""}</li>
            <li>${t("opt.method.derived")}</li>
            <li>${t("opt.method.limits")}</li>
          </ul>
          <details class="opt-sources"><summary>${t("opt.method.sources", { n: int(derived.length) })}</summary><ul>${links}</ul></details>
        </div>
      </section>`;
  }

  // ---------------------------------------------------------------------------
  // Render and events
  // ---------------------------------------------------------------------------

  function renderAll() {
    const { container, state } = view;
    const focusKey = document.activeElement && container.contains(document.activeElement)
      ? document.activeElement.id || focusSelector(document.activeElement)
      : null;
    const candidates = O.buildCandidates(view.data, { billing: state.billing, cacheMode: state.cacheMode, scenario: "mid" });
    const cmp = O.compare(solverInput(state));
    container.innerHTML = `
      <section class="chart-section">
        <div class="comparison-head">
          <div>
            <h2>${t("opt.title")}</h2>
            <p class="comparison-note">${t("opt.note")}</p>
          </div>
        </div>
        ${controlsHtml()}
        ${resultHtml(cmp)}
      </section>
      ${tiersTable(candidates)}
      ${offersTable(candidates)}
      ${sourcesHtml()}`;
    restoreFocus(container, focusKey);
    writeState(state);
  }

  function focusSelector(el) {
    for (const attr of ["data-opt-cap", "data-opt-lock", "data-opt-allow", "data-opt-api", "data-opt-budget"]) {
      if (el.hasAttribute(attr)) return `[${attr}="${CSS.escape(el.getAttribute(attr))}"]`;
    }
    if (el.dataset && el.dataset.optSeg) return `[data-opt-seg="${el.dataset.optSeg}"][data-value="${CSS.escape(el.dataset.value)}"]`;
    return null;
  }

  function restoreFocus(container, key) {
    if (!key) return;
    const el = key.startsWith("[") ? container.querySelector(key) : container.querySelector(`#${CSS.escape(key)}`);
    if (el) el.focus();
  }

  const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(Number(v) || 0)));

  function update(patch) {
    view.state = { ...view.state, ...patch };
    renderAll();
  }

  function withEntry(map, id, value) {
    const next = { ...map };
    if (value == null) delete next[id];
    else next[id] = value;
    return next;
  }

  function onClick(event) {
    const btn = event.target.closest("[data-opt-seg], [data-opt-budget]");
    if (!btn) return;
    if (btn.dataset.optBudget) update({ budgetCents: Number(btn.dataset.optBudget) * 100 });
    else update({ [btn.dataset.optSeg]: btn.dataset.value });
  }

  function onChange(event) {
    const el = event.target;
    const s = view.state;
    if (el.dataset.optField === "budget") return update({ budgetCents: clampInt(Number(el.value) * 100, 0, O.MAX_BUDGET_CENTS) });
    if (el.dataset.optField === "need") return update({ need: Math.max(0, Number(el.value) || 0) });
    if (el.dataset.optField === "floor") return update({ qualityFloorPct: Number(el.value) || 0 });
    if (el.dataset.optField === "reference") return update({ reference: el.value });
    if (el.dataset.optAllow) {
      const tier = tierById(el.dataset.optAllow);
      const cap = el.checked ? Math.min((tier && tier.maxQty) || 5, 5) : null;
      return update({ allowed: withEntry(s.allowed, el.dataset.optAllow, cap) });
    }
    if (el.dataset.optCap) {
      const cap = clampInt(el.value, 0, O.MAX_QTY);
      return update({ allowed: withEntry(s.allowed, el.dataset.optCap, cap > 0 ? cap : null) });
    }
    if (el.dataset.optLock) {
      const qty = clampInt(el.value, 0, O.MAX_QTY);
      return update({ locks: withEntry(s.locks, el.dataset.optLock, qty > 0 ? qty : null) });
    }
    if (el.dataset.optApi) {
      const id = el.dataset.optApi;
      const api = el.checked ? [...s.api.filter((x) => x !== id), id] : s.api.filter((x) => x !== id);
      return update({ api });
    }
    return undefined;
  }

  function render(container, ctx) {
    const sameContainer = view && view.container === container;
    view = { container, data: ctx.data, helpers: ctx.helpers, state: sameContainer && view.data === ctx.data ? view.state : readState(ctx.data) };
    if (!container.dataset.optBound) {
      container.addEventListener("click", onClick);
      container.addEventListener("change", onChange);
      container.dataset.optBound = "1";
    }
    renderAll();
  }

  /** Re-read the hash (shared links, back/forward) and render again. */
  function reload() {
    if (!view) return;
    view.state = readState(view.data);
    renderAll();
  }

  window.CPTOptimizerView = { render, reload };
})();
