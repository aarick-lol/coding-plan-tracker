/* Coding Plan Value Comparison — Optimizer view (zero dependencies, file:// ready).
   Renders the budget optimizer from window.CPTOptimizer results. All copy comes from i18n/<lang>.js.
   The solver maximizes score-weighted Coding Agent Index tasks per week within the monthly budget;
   the unit switch only changes how values are displayed (weighted tasks or reference-model API dollars).

   The panel is split into regions. Dragging the budget slider re-renders only the result region, so
   the slider keeps its pointer capture; every other change re-renders all regions and restores focus. */

(function () {
  "use strict";

  const I18N = window.CPTi18n;
  const { t, esc, num, int, usd, pct } = I18N;
  const O = window.CPTOptimizer;

  const SLIDER_MAX = 500; // dollars; the number field accepts up to O.MAX_BUDGET_CENTS
  const SLIDER_STEP = 5;
  const FLOORS = [0, 30, 40, 45, 50, 55];
  const DEFAULT_FLOOR = 40;
  const API_COLOR = "chart-5";
  const VENDOR_ORDER = ["Anthropic", "OpenAI", "Google"];

  let view = null; // { container, data, helpers, state, picker: { open, query } }
  let frame = 0;

  // ---------------------------------------------------------------------------
  // State: URL hash (#optimizer?b=50&…) plus defaults from the snapshot
  // ---------------------------------------------------------------------------

  function hashQuery() {
    const hash = window.location.hash || "";
    const i = hash.indexOf("?");
    return i >= 0 ? hash.slice(i + 1) : "";
  }

  const tierCap = (tier) => Math.min(tier.maxQty || 5, O.MAX_QTY);
  const okOfferIds = (data) => data.optimizer.apiOffers.filter((o) => o.status === "ok").map((o) => o.id);

  function defaultState(data) {
    const reference = O.defaultReference(data);
    return {
      budgetCents: O.DEFAULT_BUDGET_CENTS,
      billing: "monthly",
      unit: "tasks",
      reference: reference ? reference.id : "",
      qualityFloorPct: DEFAULT_FLOOR,
      apiMix: false,
      allowed: Object.fromEntries(data.optimizer.tiers.map((tier) => [tier.id, tierCap(tier)])),
      locks: {},
      api: okOfferIds(data),
    };
  }

  function readState(data) {
    const base = defaultState(data);
    const query = hashQuery();
    if (!query) return base;
    const decoded = O.decodeState(query);
    const params = new URLSearchParams(query);
    const known = new Set(data.optimizer.tiers.map((tier) => tier.id));
    const onlyKnown = (map) => Object.fromEntries(Object.entries(map || {})
      .filter(([id, qty]) => known.has(id) && qty > 0)
      .map(([id, qty]) => [id, Math.min(qty, base.allowed[id])]));
    const okIds = new Set(base.api);
    const rawApi = Array.isArray(decoded.apiAllowed) ? decoded.apiAllowed : (params.get("api") || "").split(",");
    const refs = new Set(O.listReferences(data).map((ref) => ref.id));
    return {
      budgetCents: decoded.budgetCents,
      billing: decoded.billing,
      unit: decoded.unit,
      qualityFloorPct: params.has("floor") ? decoded.qualityFloorPct : base.qualityFloorPct,
      apiMix: decoded.apiMix === true,
      reference: refs.has(decoded.reference) ? decoded.reference : base.reference,
      allowed: params.has("allow") ? onlyKnown(decoded.allowed) : base.allowed,
      locks: onlyKnown(decoded.locks),
      api: params.has("api") ? rawApi.filter((id) => okIds.has(id)) : base.api,
    };
  }

  function writeState(state) {
    const query = O.encodeState({ ...state, apiAllowed: state.api });
    const withApi = query.includes("api=") ? query : `${query}&api=${state.api.map(encodeURIComponent).join(",")}`;
    try {
      history.replaceState(null, "", `${window.location.pathname}${window.location.search}#optimizer?${withApi}`);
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
  const has = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

  function referenceOffer() {
    return O.listReferences(view.data).find((ref) => ref.id === view.state.reference) || null;
  }

  function fmtUnit(solved, digits) {
    if (view.state.unit === "api") return usd(O.replacementValue(solved, referenceOffer()), digits ?? 0);
    return num(solved, digits ?? (solved >= 100 ? 0 : 1));
  }

  const unitSuffix = () => (view.state.unit === "api" ? t("opt.unit.apiWeek") : t("opt.unit.solvedWeek"));
  const tierById = (id) => view.data.optimizer.tiers.find((tier) => tier.id === id);
  const offerById = (id) => view.data.optimizer.apiOffers.find((offer) => offer.id === id);
  const tierName = (tier) => t("plan.text", { name: tier.product, tier: tier.tierLabel });
  const audienceOf = (tier) => (tier.seatBased ? "business" : "personal");

  function vendorLabel(vendor) {
    const key = `opt.vendor.${vendor}`;
    return I18N.has(key) ? t(key) : esc(vendor);
  }

  function sortedTiers() {
    const rank = (v) => (VENDOR_ORDER.indexOf(v) + 1 || VENDOR_ORDER.length + 1);
    return [...view.data.optimizer.tiers].sort(
      (a, b) => rank(a.vendor) - rank(b.vendor) || a.monthlyUsd - b.monthlyUsd || a.id.localeCompare(b.id)
    );
  }

  function priceCents(tier) {
    const annual = view.state.billing === "annual" && tier.annualUsd != null;
    return Math.round((annual ? tier.annualUsd : tier.monthlyUsd) * 100);
  }

  // ---------------------------------------------------------------------------
  // Controls: budget slider + number field, display unit, billing, floor
  // ---------------------------------------------------------------------------

  function seg(key, options, label) {
    const id = `opt-${key}-label`;
    const buttons = options
      .map(([value, text]) => {
        const on = view.state[key] === value;
        return `<button type="button" class="seg-opt${on ? " active" : ""}" data-opt-seg="${key}" data-value="${value}" aria-pressed="${on}">${text}</button>`;
      })
      .join("");
    return `
      <div class="control-group">
        <span id="${id}" class="control-label">${label}</span>
        <div class="seg-control" role="group" aria-labelledby="${id}">${buttons}</div>
      </div>`;
  }

  function selectControl(id, field, label, options, current, disabled = false) {
    const opts = options
      .map(([value, text]) => `<option value="${esc(value)}"${String(current) === String(value) ? " selected" : ""}>${text}</option>`)
      .join("");
    return `
      <div class="control-group">
        <label class="control-label" for="${id}">${label}</label>
        <select id="${id}" class="opt-select" data-opt-field="${field}"${disabled ? " disabled" : ""}>${opts}</select>
      </div>`;
  }

  function toggle(key, on, label) {
    return `
      <div class="control-group">
        <span id="opt-${key}-label" class="control-label">${label}</span>
        <div class="seg-control" role="group" aria-labelledby="opt-${key}-label">
          <button type="button" class="seg-opt${on ? "" : " active"}" data-opt-seg="${key}" data-value="off" aria-pressed="${!on}">${t("opt.controls.off")}</button>
          <button type="button" class="seg-opt${on ? " active" : ""}" data-opt-seg="${key}" data-value="on" aria-pressed="${on}">${t("opt.controls.on")}</button>
        </div>
      </div>`;
  }

  function sliderFill(dollarsValue) {
    return `${Math.min(100, (dollarsValue / SLIDER_MAX) * 100).toFixed(2)}%`;
  }

  function budgetControl() {
    const value = view.state.budgetCents / 100;
    const sym = `<span class="opt-currency" aria-hidden="true">$</span>`;
    const input = `<input id="opt-budget" class="opt-budget-input" type="number" inputmode="decimal" min="0" max="${O.MAX_BUDGET_CENTS / 100}" step="0.01" value="${value}" data-opt-field="budget" aria-label="${esc(t("opt.controls.budget"))}" />`;
    return `
      <div class="opt-budget">
        <div class="opt-budget-head">
          <label class="control-label" for="opt-budget-range">${t("opt.controls.budget")}</label>
          <span class="opt-money${currencyAfter() ? " is-suffix" : ""}">${currencyAfter() ? input + sym : sym + input}</span>
        </div>
        <input id="opt-budget-range" class="opt-range" type="range" min="0" max="${SLIDER_MAX}" step="${SLIDER_STEP}" value="${Math.min(value, SLIDER_MAX)}" style="--fill:${sliderFill(value)}" data-opt-field="budgetRange" aria-valuetext="${esc(t("opt.costOf", { cost: dollars(view.state.budgetCents) }))}" />
        <div class="opt-range-scale" aria-hidden="true"><span>${usd(0, 0)}</span><span>${usd(SLIDER_MAX / 2, 0)}</span><span>${usd(SLIDER_MAX, 0)}+</span></div>
      </div>`;
  }

  function controlsHtml() {
    const floors = [...new Set([...FLOORS, view.state.qualityFloorPct])]
      .sort((a, b) => a - b)
      .map((f) => [f, f === 0 ? t("opt.controls.floorAny") : t("opt.controls.floorMin", { pct: pct(f, Number.isInteger(f) ? 0 : 2) })]);
    const refs = O.listReferences(view.data).map((ref) => [ref.id, esc(`${ref.displayName} (${ref.effort})`)]);
    return `
      ${budgetControl()}
      <div class="controls-bar opt-controls-row">
        ${seg("unit", [["tasks", t("opt.controls.unitTasks")], ["api", t("opt.controls.unitApi")]], t("opt.controls.unit"))}
        ${view.state.unit === "api" ? selectControl("opt-ref", "reference", t("opt.controls.reference"), refs, view.state.reference) : ""}
        ${seg("billing", [["monthly", t("controls.monthly")], ["annual", t("controls.annual")]], t("controls.billing"))}
        ${toggle("apiMix", view.state.apiMix, t("opt.controls.apiMix"))}
        ${selectControl("opt-floor", "floor", t("opt.controls.floor"), floors, view.state.qualityFloorPct, !view.state.apiMix)}
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Owned subscriptions: tags with quantity steppers and a grouped, searchable picker
  // ---------------------------------------------------------------------------

  function ownedTag(tier, qty) {
    const name = tierName(tier);
    return `
      <span class="opt-tag" data-opt-tag="${esc(tier.id)}">
        ${dot(tier.colorVar)}<span class="opt-tag-name">${esc(tier.tierLabel)}</span>
        <span class="opt-stepper" role="group" aria-label="${esc(t("opt.owned.qty", { name }))}">
          <button type="button" class="opt-step" data-opt-own-step="${esc(tier.id)}" data-delta="-1" aria-label="${esc(t("opt.owned.less", { name }))}">−</button>
          <span class="opt-step-n" aria-live="polite">${int(qty)}</span>
          <button type="button" class="opt-step" data-opt-own-step="${esc(tier.id)}" data-delta="1" aria-label="${esc(t("opt.owned.more", { name }))}" ${qty >= tierCap(tier) ? "disabled" : ""}>+</button>
        </span>
        <button type="button" class="opt-tag-x" data-opt-own-remove="${esc(tier.id)}" aria-label="${esc(t("opt.owned.remove", { name }))}">×</button>
      </span>`;
  }

  function pickerHtml() {
    const groups = VENDOR_ORDER.map((vendor) => {
      const tiers = sortedTiers().filter((tier) => tier.vendor === vendor);
      if (!tiers.length) return "";
      const items = tiers
        .map((tier) => {
          const owned = view.state.locks[tier.id] || 0;
          const search = `${tier.product} ${tier.tierLabel} ${vendor}`.toLowerCase();
          return `
            <li><button type="button" class="opt-pick${owned ? " is-owned" : ""}" data-opt-own-toggle="${esc(tier.id)}" data-search="${esc(search)}" aria-pressed="${owned > 0}">
              <span class="opt-pick-check" aria-hidden="true">${owned ? "✓" : ""}</span>
              ${dot(tier.colorVar)}<span class="opt-pick-name">${esc(tier.tierLabel)}</span>
              <span class="opt-pick-price">${dollars(priceCents(tier))}</span>
            </button></li>`;
        })
        .join("");
      return `<li class="opt-pick-group"><span class="opt-pick-head">${vendorLabel(vendor)}</span><ul>${items}</ul></li>`;
    }).join("");
    return `
      <div class="opt-picker" id="opt-picker" role="dialog" aria-label="${esc(t("opt.owned.add"))}">
        <input id="opt-pick-search" class="opt-input opt-pick-search" type="search" placeholder="${esc(t("opt.owned.search"))}" value="${esc(view.picker.query)}" autocomplete="off" />
        <ul class="opt-pick-list">${groups}</ul>
      </div>`;
  }

  function ownedHtml() {
    const owned = sortedTiers().filter((tier) => (view.state.locks[tier.id] || 0) > 0);
    const cost = owned.reduce((sum, tier) => sum + priceCents(tier) * view.state.locks[tier.id], 0);
    const tags = owned.map((tier) => ownedTag(tier, view.state.locks[tier.id])).join("");
    const summary = owned.length
      ? t("opt.owned.cost", { cost: dollars(cost) })
      : t("opt.owned.empty");
    return `
      <div class="opt-owned">
        <span class="control-label">${t("opt.owned.label")}</span>
        <div class="opt-tags">
          ${tags}
          <span class="opt-add">
            <button type="button" class="opt-add-btn" data-opt-picker aria-expanded="${view.picker.open}" aria-controls="opt-picker">+ ${t("opt.owned.add")}</button>
            ${view.picker.open ? pickerHtml() : ""}
          </span>
        </div>
        <span class="opt-owned-sum">${summary}</span>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Result card: best mix and alternatives on one shared scale
  // ---------------------------------------------------------------------------

  function mixParts(result) {
    const parts = (result.items || [])
      .filter((item) => item.qty > 0)
      .map((item) => {
        const tier = tierById(item.id);
        const owned = view.state.locks[item.id] || 0;
        const text = t("opt.mix.tier", { qty: int(item.qty), name: tierName(tier) });
        return { color: tier.colorVar, text: owned ? `${text} · ${t("opt.mix.owned")}` : text };
      });
    const apiItems = Array.isArray(result.apiItems) && result.apiItems.length
      ? result.apiItems
      : result.api && result.api.costCents > 0
        ? [result.api]
        : [];
    for (const item of apiItems) {
      const offer = offerById(item.id);
      parts.push({ api: true, text: t("opt.mix.api", { amount: dollars(item.costCents), name: offer ? offer.displayName : item.id }) });
    }
    return parts;
  }

  const mixText = (result) => mixParts(result).map((p) => p.text).join(" + ") || t("opt.mix.none");

  function mixHtml(result) {
    const parts = mixParts(result).map(
      (p) => `<span class="opt-mix-part">${p.api ? apiDot() : dot(p.color)}${esc(p.text)}</span>`
    );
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
        const title = `${t("opt.mix.tier", { qty: int(item.qty), name: tierName(tier) })}: ${fmtUnit(item.weeklySolved)} ${unitSuffix()}`;
        return `<div class="stack-seg" style="width:${width(item.weeklySolved)}%;background:${cssVar(tier.colorVar)}" title="${esc(title)}">${segLabelHtml(item.weeklySolved)}</div>`;
      });
    const apiItems = Array.isArray(result.apiItems) && result.apiItems.length
      ? result.apiItems
      : result.api && result.api.weeklySolved > 0
        ? [result.api]
        : [];
    for (const item of apiItems) {
      const title = `${mixParts({ apiItems: [item] }).map((p) => p.text).join("")}: ${fmtUnit(item.weeklySolved)} ${unitSuffix()}`;
      subs.push(`<div class="stack-seg opt-api-seg" style="width:${width(item.weeklySolved)}%" title="${esc(title)}">${segLabelHtml(item.weeklySolved)}</div>`);
    }
    return subs.join("");
  }

  function resultRow(label, result, scale, best, isBest) {
    const diff = best.weeklySolved > 0 ? ((result.weeklySolved - best.weeklySolved) / best.weeklySolved) * 100 : 0;
    const deltaText = Math.abs(diff) < 0.5 ? t("opt.tie") : t("opt.delta", { pct: pct(diff, 0) });
    const delta = !isBest && best.weeklySolved > 0 ? `<span class="opt-delta">${deltaText}</span>` : "";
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
    const range = r.max - r.min > 1e-6 ? t("opt.range", { lo: fmtUnit(r.min), hi: fmtUnit(r.max), unit: unitSuffix() }) : "";
    if (cmp.stable) return [t("opt.stable"), range].filter(Boolean).join(" · ");
    const mid = mixText(cmp.best);
    const others = ["low", "high"]
      .map((name) => [name, cmp.scenarios && cmp.scenarios[name] && cmp.scenarios[name].optimized])
      .filter(([, res]) => res && mixText(res) !== mid)
      .map(([name, res]) => t(`opt.scenario.${name}`, { mix: mixText(res) }));
    return [range, ...others].filter(Boolean).join(" · ");
  }

  function errorNote(result) {
    const errors = result.errors || [];
    const warnings = (result.warnings || []).map((code) => I18N.has(`opt.warning.${code}`) ? t(`opt.warning.${code}`) : code);
    if (warnings.length) return warnings.map((text) => `<p class="opt-warn">${text}</p>`).join("");
    if (!errors.length) return "";
    if (errors.includes("locks.overBudget")) return `<p class="opt-warn">${t("opt.error.ownedOverBudget")}</p>`;
    return `<p class="opt-warn">${t("opt.error.input")}</p>`;
  }

  function solverInput(state) {
    return {
      latest: view.data,
      billing: state.billing,
      budgetCents: state.budgetCents,
      allowed: state.allowed,
      locks: state.locks,
      apiAllowed: state.api,
      // The score floor only screens API models, so it applies only while they are mixed in.
      qualityFloorPct: state.apiMix ? state.qualityFloorPct : 0,
      apiMix: state.apiMix === true,
    };
  }

  function resultHtml() {
    const cmp = O.compare(solverInput(view.state));
    const best = cmp.best;
    if (!best.feasible) return errorNote(best);
    const warn = errorNote(best);
    const alts = [
      [t("opt.alt.apiOnly"), cmp.apiOnly],
      [t("opt.alt.singleTier"), cmp.singleTier],
    ].filter(([, alt]) => alt && alt.available && !alt.duplicate && alt.result);
    const scale = Math.max(best.weeklySolved, ...alts.map(([, alt]) => alt.result.weeklySolved), 1e-9);
    const budget = dollars(view.state.budgetCents);
    return `
      ${warn}
      ${resultRow(t("opt.best"), best, scale, best, true)}
      ${alts.map(([label, alt]) => resultRow(label, alt.result, scale, best, false)).join("")}
      <div class="chart-legend opt-legend">
        <span class="opt-budget-use">${t("opt.budgetUse", { cost: dollars(best.totalCostCents), budget })}</span>
        <span class="opt-stability">${stabilityNote(cmp)}</span>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Subscription tiers: quick-select chips and a compact checklist
  // ---------------------------------------------------------------------------

  function groupIds(kind, value) {
    return view.data.optimizer.tiers
      .filter((tier) => (kind === "audience" ? audienceOf(tier) === value : tier.vendor === value))
      .map((tier) => tier.id);
  }

  function chip(kind, value, label) {
    const ids = groupIds(kind, value);
    const on = ids.length > 0 && ids.every((id) => has(view.state.allowed, id));
    return `<button type="button" class="opt-chip${on ? " active" : ""}" data-opt-group="${kind}" data-value="${esc(value)}" aria-pressed="${on}">${label}</button>`;
  }

  function quickSelectHtml() {
    const vendors = VENDOR_ORDER.filter((v) => view.data.optimizer.tiers.some((tier) => tier.vendor === v));
    return `
      <div class="opt-quick" role="group" aria-label="${esc(t("opt.quick.label"))}">
        <span class="control-label">${t("opt.quick.label")}</span>
        <button type="button" class="opt-chip" data-opt-all="1">${t("opt.quick.all")}</button>
        <button type="button" class="opt-chip" data-opt-all="0">${t("opt.quick.none")}</button>
        <span class="opt-chip-sep" aria-hidden="true"></span>
        ${chip("audience", "personal", t("opt.quick.personal"))}
        ${chip("audience", "business", t("opt.quick.business"))}
        <span class="opt-chip-sep" aria-hidden="true"></span>
        ${vendors.map((v) => chip("vendor", v, vendorLabel(v))).join("")}
      </div>`;
  }

  function basisBadge(tier) {
    if (tier.basis === "measured") return `<span class="badge-soft">${t("opt.basis.measured")}</span>`;
    const m = tier.multiplier;
    const range = m.low === m.high ? `${fmtMult(m.mid)}×` : `${fmtMult(m.low)}–${fmtMult(m.high)}×`;
    const title = t("opt.basis.derivedTitle", { basis: t(`opt.basis.${tier.multiplierBasis}`), confidence: view.helpers.confidenceLabel(tier.confidence) });
    return `<span class="badge-soft opt-derived" title="${esc(title)}">${t("opt.basis.derived", { range })}</span>`;
  }

  function tierRow(tier) {
    const on = has(view.state.allowed, tier.id);
    const owned = view.state.locks[tier.id] || 0;
    const fallback = view.state.billing === "annual" && tier.annualUsd == null ? `<span class="opt-mo-only">${t("opt.monthlyOnly")}</span>` : "";
    const model = tier.model ? `${esc(tier.model.displayName)} (${esc(tier.model.effort)})` : "";
    const minimum = tier.seatMinimum > 1 ? `<span class="cell-sub">${t("opt.seatMinimum", { n: int(tier.seatMinimum) })}</span>` : "";
    const audience = `<span class="opt-aud">${t(`opt.quick.${audienceOf(tier)}`)}</span>`;
    const ownedBadge = owned ? `<span class="badge-soft opt-owned-badge">${t("opt.owned.badge", { n: int(owned) })}</span>` : "";
    return `
      <tr class="${on ? "" : "is-off"}">
        <td class="opt-check-col"><label class="opt-check-hit"><input type="checkbox" class="opt-check" data-opt-allow="${esc(tier.id)}" ${on ? "checked" : ""} aria-label="${esc(t("opt.th.use"))}: ${esc(tierName(tier))}" /></label></td>
        <td><span class="plan-inline">${dot(tier.colorVar)}<strong>${esc(tier.product)}</strong><span class="plan-tier">${esc(tier.tierLabel)}</span></span> ${ownedBadge}</td>
        <td>${audience}${minimum}</td>
        <td><span class="model-tag">${model}</span></td>
        <td>${basisBadge(tier)}</td>
        <td class="num">${dollars(priceCents(tier))}${fallback}</td>
      </tr>`;
  }

  function tiersHtml() {
    const count = Object.keys(view.state.allowed).length;
    return `
      <div class="section-label">
        <h2>${t("opt.section.tiers")}</h2>
        <span class="section-sub">${t("opt.section.tiersSub", { n: int(count), total: int(view.data.optimizer.tiers.length) })}</span>
      </div>
      <div class="surface-card">
        ${quickSelectHtml()}
        <div class="table-wrap opt-table-wrap">
          <table class="data-table opt-table">
            <thead><tr>
              <th class="opt-check-col"><span class="sr-only">${t("opt.th.use")}</span></th>
              <th>${t("opt.th.tier")}</th>
              <th>${t("opt.th.audience")}</th>
              <th>${t("api.th.model")}</th>
              <th>${t("opt.th.basis")}</th>
              <th class="num">${t("opt.th.price")}</th>
            </tr></thead>
            <tbody>${sortedTiers().map(tierRow).join("")}</tbody>
          </table>
        </div>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // API models and method
  // ---------------------------------------------------------------------------

  function offerRow(offer) {
    const ok = offer.status === "ok";
    const usable = ok && view.state.apiMix;
    const on = usable && view.state.api.includes(offer.id);
    const p = offer.pricePerM || {};
    const rate = (v) => (v == null ? "—" : usd(v, v < 0.1 ? 3 : 2));
    let note = "";
    if (!ok) note = I18N.has(`opt.offer.reason.${offer.reason}`) ? t(`opt.offer.reason.${offer.reason}`) : t("opt.offer.reason.other");
    else if (offer.openrouterEstimateUsd != null) note = t("opt.offer.estimate", { cost: usd(offer.openrouterEstimateUsd, 2) });
    return `
      <tr class="${on ? "" : "is-off"}${ok ? "" : " is-disabled"}">
        <td class="opt-check-col"><label class="opt-check-hit"><input type="checkbox" class="opt-check" data-opt-api="${esc(offer.id)}" ${on ? "checked" : ""} ${usable ? "" : "disabled"} aria-label="${esc(t("opt.th.use"))}: ${esc(offer.displayName)}" /></label></td>
        <td><span class="plan-inline">${apiDot()}<strong>${esc(offer.displayName)}</strong><span class="plan-tier">${esc(offer.agent || offer.vendor)}${offer.effort ? ` · ${esc(offer.effort)}` : ""}</span></span></td>
        <td class="num">${pct(offer.scorePct, 1)}</td>
        <td class="num">${rate(p.input)} · ${rate(p.cacheRead)} · ${rate(p.output)}</td>
        <td class="num">${offer.costPerTaskUsd != null ? usd(offer.costPerTaskUsd, 2) : "—"}</td>
        <td class="opt-note">${esc(note)}</td>
      </tr>`;
  }

  function offersHtml() {
    const offers = [...view.data.optimizer.apiOffers].sort(
      (a, b) => (a.status === "ok" ? 0 : 1) - (b.status === "ok" ? 0 : 1) || (a.costPerTaskUsd || 0) - (b.costPerTaskUsd || 0)
    );
    if (!offers.length) return `<p class="opt-warn">${t("opt.noPrices")}</p>`;
    return `
      <div class="section-label">
        <h2>${t("opt.section.api")}</h2>
        <span class="section-sub">${t(view.state.apiMix ? "opt.section.apiSub" : "opt.section.apiSubOff")}</span>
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
              <th>${t("opt.th.note")}</th>
            </tr></thead>
            <tbody>${offers.map(offerRow).join("")}</tbody>
          </table>
        </div>
      </div>`;
  }

  function methodHtml() {
    const opt = view.data.optimizer;
    const src = opt.priceSource || {};
    const derived = opt.tiers.filter((tier) => tier.basis === "derived");
    const links = derived
      .map((tier) => {
        const refs = (tier.sources || []).map((s) => `<a href="${esc(s.url)}" rel="noopener" target="_blank">${esc(s.label)}</a>`).join(" · ");
        return `<li><strong>${esc(tierName(tier))}</strong> — ${refs}</li>`;
      })
      .join("");
    const ref = referenceOffer();
    return `
      <div class="section-label"><h2>${t("opt.section.method")}</h2></div>
      <div class="meth-card">
        <ul>
          <li>${t("opt.method.objective", { weeks: num(view.data.weeksPerMonth, 2) })}</li>
          <li>${t("opt.method.owned")}</li>
          <li>${t("opt.method.api", { source: src.name || "OpenRouter", date: src.fetchedAt ? I18N.date(src.fetchedAt) : "—" })}</li>
          <li>${t("opt.method.apiMix")}</li>
          <li>${ref ? t("opt.method.unit", { model: `${ref.displayName} (${ref.effort})`, cost: usd(ref.costPerTaskUsd, 2), score: pct(ref.scorePct, 1) }) : ""}</li>
          <li>${t("opt.method.derived")}</li>
          <li>${t("opt.method.limits")}</li>
        </ul>
        <details class="opt-sources"><summary>${t("opt.method.sources", { n: int(derived.length) })}</summary><ul>${links}</ul></details>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const REGIONS = {
    controls: () => controlsHtml(),
    owned: () => ownedHtml(),
    result: () => resultHtml(),
    tiers: () => tiersHtml(),
    api: () => offersHtml(),
    method: () => methodHtml(),
  };

  function shellHtml() {
    return `
      <section class="chart-section">
        <div class="comparison-head">
          <div>
            <h2>${t("opt.title")}</h2>
            <p class="comparison-note">${t("opt.note")}</p>
          </div>
        </div>
        <div class="surface-card opt-panel">
          <div class="opt-controls" data-region="controls"></div>
          <div data-region="owned"></div>
        </div>
        <div class="surface-card breakdown-card opt-result" aria-live="polite" data-region="result"></div>
      </section>
      <section class="chart-section" data-region="tiers"></section>
      <section class="chart-section" data-region="api"></section>
      <section class="chart-section" data-region="method"></section>`;
  }

  function renderRegion(name) {
    const el = view.container.querySelector(`[data-region="${name}"]`);
    if (el) el.innerHTML = REGIONS[name]();
  }

  function renderAll() {
    const { container } = view;
    const focusKey = document.activeElement && container.contains(document.activeElement) ? focusSelector(document.activeElement) : null;
    if (!container.querySelector("[data-region]")) container.innerHTML = shellHtml();
    Object.keys(REGIONS).forEach(renderRegion);
    restoreFocus(container, focusKey);
    applyPickerFilter();
    writeState(view.state);
  }

  function focusSelector(el) {
    if (el.id) return `#${CSS.escape(el.id)}`;
    const attrs = ["data-opt-allow", "data-opt-api", "data-opt-own-toggle", "data-opt-own-remove", "data-opt-picker"];
    for (const attr of attrs) {
      if (el.hasAttribute(attr)) return `[${attr}="${CSS.escape(el.getAttribute(attr))}"]`;
    }
    if (el.dataset.optOwnStep) return `[data-opt-own-step="${CSS.escape(el.dataset.optOwnStep)}"][data-delta="${el.dataset.delta}"]`;
    if (el.dataset.optGroup) return `[data-opt-group="${el.dataset.optGroup}"][data-value="${CSS.escape(el.dataset.value)}"]`;
    if (el.dataset.optAll) return `[data-opt-all="${el.dataset.optAll}"]`;
    if (el.dataset.optSeg) return `[data-opt-seg="${el.dataset.optSeg}"][data-value="${CSS.escape(el.dataset.value)}"]`;
    return null;
  }

  function restoreFocus(container, key) {
    const el = key && container.querySelector(key);
    if (el && !el.disabled) el.focus();
    else if (key && key.includes("data-opt-own-")) {
      const fallback = container.querySelector("[data-opt-picker]");
      if (fallback) fallback.focus();
    }
  }

  /** Budget changes only touch the result region, so the slider keeps its drag and the number field its caret. */
  function setBudget(cents, source) {
    view.state = { ...view.state, budgetCents: Math.min(O.MAX_BUDGET_CENTS, Math.max(0, Math.round(cents))) };
    const value = view.state.budgetCents / 100;
    const range = view.container.querySelector("#opt-budget-range");
    const field = view.container.querySelector("#opt-budget");
    if (range) {
      if (source !== "range") range.value = String(Math.min(value, SLIDER_MAX));
      range.style.setProperty("--fill", sliderFill(value));
      range.setAttribute("aria-valuetext", t("opt.costOf", { cost: dollars(view.state.budgetCents) }));
    }
    if (field && source !== "field") field.value = String(value);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => renderRegion("result"));
  }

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

  // ---------------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------------

  function setGroup(ids, on) {
    const allowed = { ...view.state.allowed };
    ids.forEach((id) => {
      if (on) allowed[id] = tierCap(tierById(id));
      else delete allowed[id];
    });
    update({ allowed });
  }

  function onGroupClick(btn) {
    if (btn.dataset.optAll) return setGroup(view.data.optimizer.tiers.map((tier) => tier.id), btn.dataset.optAll === "1");
    const ids = groupIds(btn.dataset.optGroup, btn.dataset.value);
    return setGroup(ids, btn.getAttribute("aria-pressed") !== "true");
  }

  function onOwnedClick(btn) {
    const locks = view.state.locks;
    if (btn.dataset.optOwnToggle) {
      const id = btn.dataset.optOwnToggle;
      return update({ locks: withEntry(locks, id, locks[id] ? null : 1) });
    }
    if (btn.dataset.optOwnRemove) return update({ locks: withEntry(locks, btn.dataset.optOwnRemove, null) });
    const id = btn.dataset.optOwnStep;
    const qty = Math.min(tierCap(tierById(id)), (locks[id] || 0) + Number(btn.dataset.delta));
    return update({ locks: withEntry(locks, id, qty > 0 ? qty : null) });
  }

  function onClick(event) {
    const btn = event.target.closest("button");
    if (!btn || !view.container.contains(btn)) return;
    if (btn.hasAttribute("data-opt-picker")) {
      view.picker = { ...view.picker, open: !view.picker.open };
      renderRegion("owned");
      const target = view.container.querySelector(view.picker.open ? "#opt-pick-search" : "[data-opt-picker]");
      if (target) target.focus();
      applyPickerFilter();
      return;
    }
    if (btn.dataset.optGroup || btn.dataset.optAll) return onGroupClick(btn);
    if (btn.dataset.optOwnToggle || btn.dataset.optOwnRemove || btn.dataset.optOwnStep) return onOwnedClick(btn);
    if (btn.dataset.optSeg) {
      const key = btn.dataset.optSeg;
      if (key === "apiMix") return update({ apiMix: btn.dataset.value === "on" });
      return update({ [key]: btn.dataset.value });
    }
  }

  function onInput(event) {
    const el = event.target;
    if (el.dataset.optField === "budgetRange") return setBudget(Number(el.value) * 100, "range");
    if (el.dataset.optField === "budget") return setBudget((Number(el.value) || 0) * 100, "field");
    if (el.id === "opt-pick-search") {
      view.picker = { ...view.picker, query: el.value };
      applyPickerFilter();
    }
    return undefined;
  }

  function onChange(event) {
    const el = event.target;
    const s = view.state;
    if (el.dataset.optField === "budget") el.value = String(s.budgetCents / 100);
    if (el.dataset.optField === "budgetRange" || el.dataset.optField === "budget") return writeState(s);
    if (el.dataset.optField === "floor") return update({ qualityFloorPct: Number(el.value) || 0 });
    if (el.dataset.optField === "reference") return update({ reference: el.value });
    if (el.dataset.optAllow) {
      const id = el.dataset.optAllow;
      return update({ allowed: withEntry(s.allowed, id, el.checked ? tierCap(tierById(id)) : null) });
    }
    if (el.dataset.optApi) {
      const id = el.dataset.optApi;
      return update({ api: el.checked ? [...s.api.filter((x) => x !== id), id] : s.api.filter((x) => x !== id) });
    }
    return undefined;
  }

  function applyPickerFilter() {
    const query = view.picker.query.trim().toLowerCase();
    view.container.querySelectorAll(".opt-pick").forEach((btn) => {
      btn.parentElement.hidden = Boolean(query) && !btn.dataset.search.includes(query);
    });
    view.container.querySelectorAll(".opt-pick-group").forEach((group) => {
      group.hidden = ![...group.querySelectorAll("li")].some((li) => !li.hidden);
    });
  }

  function closePicker(focusButton) {
    if (!view || !view.picker.open) return;
    view.picker = { ...view.picker, open: false };
    renderRegion("owned");
    const btn = view.container.querySelector("[data-opt-picker]");
    if (focusButton && btn) btn.focus();
  }

  function onKeydown(event) {
    if (event.key === "Escape") closePicker(true);
  }

  function onDocumentPointer(event) {
    if (!view || !view.picker.open) return;
    const add = view.container.querySelector(".opt-add");
    if (add && !add.contains(event.target)) closePicker(false);
  }

  function render(container, ctx) {
    const sameContainer = view && view.container === container && view.data === ctx.data;
    view = {
      container,
      data: ctx.data,
      helpers: ctx.helpers,
      state: sameContainer ? view.state : readState(ctx.data),
      picker: sameContainer ? view.picker : { open: false, query: "" },
    };
    if (!container.dataset.optBound) {
      container.addEventListener("click", onClick);
      container.addEventListener("input", onInput);
      container.addEventListener("change", onChange);
      container.addEventListener("keydown", onKeydown);
      document.addEventListener("pointerdown", onDocumentPointer);
      container.dataset.optBound = "1";
    }
    container.innerHTML = shellHtml(); // language or theme changes rebuild the shell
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
