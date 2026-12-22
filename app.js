/* Coding Plan Value Comparison — client renderer (zero dependencies, static-host & file:// ready).
   All user-visible copy comes from i18n/<lang>.js through window.CPTi18n (English by default). */

(function () {
  "use strict";

  const I18N = window.CPTi18n;
  const { t, esc, num, int, usd, pct, mult } = I18N;

  const STATE = {
    tab: "tasks",
    billing: "monthly", // "monthly" | "annual"
    cacheMode: "observed", // "observed" | "matched5m"
    resets: "exclude", // "exclude" | "include": official Codex resets
    trendMetric: "weeklyTasks",
    loadState: "loading", // "loading" | "ready" | "missing"
    data: null,
    history: [],
  };

  const VALID_TABS = ["tasks", "api", "quota", "optimizer", "benchmarks", "history"];
  const LEDGER_PLAN_IDS = ["claude", "codex", "codex_business", "antigravity"];

  const colorVar = (v) => `var(--${v || "chart-1"})`;

  function niceCeiling(val, step) {
    return Math.ceil(val / step) * step;
  }

  /** Plan prices: whole dollars without cents ($20), otherwise with cents ($19.99). */
  function priceText(value) {
    return usd(value, Number.isInteger(value) ? 0 : 2);
  }

  function fmtTokens(n) {
    if (n == null || !isFinite(n)) return "—";
    if (n >= 1e9) return `${num(n / 1e9, 2)}B`;
    if (n >= 1e6) return `${num(n / 1e6, n >= 1e8 ? 0 : 1)}M`;
    if (n >= 1e3) return `${num(n / 1e3, 0)}k`;
    return int(n);
  }

  /** Plain-text confidence label; unknown values pass through untranslated. */
  function confidenceLabel(value) {
    const key = `confidence.${value}`;
    if (value && I18N.has(key)) return t(key);
    return value || t("confidence.unknown");
  }

  const DAY_MS = 86400000;
  // Weekly and monthly values that grow with extra weekly quota. Per-5h values and $ per 1% stay.
  const RESET_SCALED = new Set([
    "weeklyApiUsd", "monthlyApiUsd", "apiMultiplierMonthly", "apiMultiplierAnnual",
    "weeklyTasks", "monthlyTasks", "expectedSolvedWeekly", "expectedSolvedMonthly",
    "tasksPerDollarMonthly", "tasksPerDollarAnnual", "solvedPerDollarMonthly",
  ]);

  /**
   * Official Codex resets of one plan. Each restores the weekly quota used before it (weeklyUsedPct).
   * The restored share is spread over the tracked weeks (at least one) up to the snapshot date.
   */
  function resetInfo(plan) {
    const resets = (STATE.data && STATE.data.officialResets) || {};
    const events = (resets.events || []).filter((e) => e.planId === plan.id);
    const restored = events.reduce((sum, e) => sum + (Number(e.weeklyUsedPct) || 0) / 100, 0);
    const weeks = trackedWeeks();
    return { events, restored, weeks, perWeek: restored / weeks };
  }

  /** Weeks from the start of reset tracking to the snapshot date, at least one. */
  function trackedWeeks() {
    const resets = (STATE.data && STATE.data.officialResets) || {};
    const since = Date.parse(`${resets.trackedSince}T00:00:00Z`);
    const until = Date.parse(`${String(STATE.data && STATE.data.generatedAt).slice(0, 10)}T00:00:00Z`);
    return Math.max(1, (until - since) / (7 * DAY_MS) || 0);
  }

  /** 1, or 1 plus the restored quota per week while official resets are included. */
  const resetFactor = (plan) => (STATE.resets === "include" ? 1 + resetInfo(plan).perWeek : 1);
  const resetCount = (n) => (n === 1 ? t("resetNote.one") : t("resetNote.other", { n: int(n) }));

  function getPlanMetrics(plan) {
    const base = STATE.tab === "api" && STATE.cacheMode === "matched5m" && plan.metrics.matched5m
      ? plan.metrics.matched5m : plan.metrics.observed;
    const factor = resetFactor(plan);
    const m = Object.fromEntries(
      Object.entries(base).map(([key, v]) => [key, RESET_SCALED.has(key) && typeof v === "number" ? v * factor : v])
    );
    // Compute ratios before display rounding. Keep burst capacity fixed under resets.
    const weeks = STATE.data.weeksPerMonth;
    m.monthlyApiUsd = m.weeklyApiUsd * weeks;
    m.weeklyTasks = plan.metrics.observed.weeklyApiUsd * factor / plan.benchmarkModel.costPerTaskUsd;
    m.monthlyTasks = m.weeklyTasks * weeks;
    m.expectedSolvedWeekly = m.weeklyTasks * plan.benchmarkModel.score;
    if (plan.pricing.annualUsd) {
      m.tasksPerDollarAnnual = m.monthlyTasks / plan.pricing.annualUsd;
      m.apiMultiplierAnnual = m.monthlyApiUsd / plan.pricing.annualUsd;
    }
    return m;
  }

  function cacheComparison(plan) {
    if (!plan?.metrics.matched5m) return "";
    const logged = plan.metrics.observed.weeklyApiUsd;
    const allShort = plan.metrics.matched5m.weeklyApiUsd;
    const rates = plan.officialApiPerM;
    return t("api.cacheComparison", {
      long: priceText(rates.cacheWrite1h), short: priceText(rates.cacheWrite5m),
      observed: usd(logged, 2), repriced: usd(allShort, 2),
      delta: usd(logged - allShort, 2), change: pct(100 * (logged - allShort) / logged, 1),
    });
  }

  function getEffectivePrice(plan) {
    const monthly = plan.pricing.monthlyUsd;
    const annual = plan.pricing.annualUsd;
    if (STATE.billing === "annual" && annual) {
      return {
        price: annual,
        label: t("price.annualLabel", { annual: priceText(annual), monthly: priceText(monthly) }),
        shortLabel: t("price.annualShort", { annual: priceText(annual) }),
      };
    }
    return {
      price: monthly,
      label: annual
        ? t("price.monthlyWithAnnual", { monthly: priceText(monthly), annual: priceText(annual) })
        : t("price.monthly", { monthly: priceText(monthly) }),
      shortLabel: t("price.monthly", { monthly: priceText(monthly) }),
    };
  }

  function formatApiRatesLine(pr) {
    let cacheWrite;
    if (pr.cacheWrite1h) {
      cacheWrite = t("rates.cacheWritePair", { a: priceText(pr.cacheWrite5m), b: priceText(pr.cacheWrite1h) });
    } else if (pr.cacheWrite && pr.cacheWrite !== pr.input) {
      cacheWrite = t("rates.cacheWrite", { value: priceText(pr.cacheWrite) });
    } else {
      cacheWrite = t("rates.noCacheWrite");
    }
    return t("rates.line", {
      input: priceText(pr.input),
      output: priceText(pr.output),
      cacheRead: usd(pr.cacheRead, 2),
      cacheWrite,
    });
  }

  const planName = (plan) => plan.name.replaceAll("_", " ");

  // Plan identity. Quotas differ by subscription tier, so every view names the plan together with its
  // paid tier, and charts add the reference model. See "Plan identity" in REPORT.md.
  const planText = (plan) => t("plan.text", { name: planName(plan), tier: plan.tierLabel });
  const modelText = (plan) => t("plan.model", { model: plan.flagshipDisplayName, effort: plan.flagshipEffort });
  const planDot = (plan) => `<span class="dot" style="background:${colorVar(plan.colorVar)}"></span>`;

  /** Stacked chart label: dot and plan name, then the subscription tier and optionally the reference model. */
  function planLabel(plan, withModel = true) {
    return `
      <span class="plan-label">
        ${planDot(plan)}
        <strong class="plan-name">${esc(planName(plan))}</strong>
        <span class="plan-tier">${esc(plan.tierLabel)}</span>
        ${withModel ? `<span class="model-tag">${modelText(plan)}</span>` : ""}
      </span>`;
  }

  /** One-line label for tables and legends: dot, plan name in bold, subscription tier. */
  const planCell = (plan) =>
    `<span class="plan-inline">${planDot(plan)}<strong>${esc(planName(plan))}</strong><span class="plan-tier">${esc(plan.tierLabel)}</span></span>`;

  /** Plans that use a reference model, each with its colour and tier (neither name nor tier splits across lines). */
  function referencePlans(modelId) {
    const unbroken = (text) => String(text).replaceAll(" ", "\u00a0");
    return STATE.data.plans
      .filter((plan) => plan.flagshipModel === modelId)
      .map((plan) => {
        const label = t("plan.text", { name: unbroken(planName(plan)), tier: unbroken(plan.tierLabel) });
        return `<span class="legend-item">${planDot(plan)}<span>${label}</span></span>`;
      })
      .join("");
  }

  /** Compact scope strip: each plan with its paid tier, list price and reference model tag. */
  function renderPlanKey() {
    const section = document.getElementById("plan-key");
    section.hidden = !STATE.data;
    if (!STATE.data) return;
    section.querySelector(".plan-key-list").innerHTML = STATE.data.plans
      .map((plan) => {
        const monthly = priceText(plan.pricing.monthlyUsd);
        const price = plan.pricing.annualUsd
          ? t("price.monthlyWithAnnual", { monthly, annual: priceText(plan.pricing.annualUsd) })
          : t("price.monthly", { monthly });
        return `
          <li class="plan-chip">
            ${planCell(plan)}
            <span class="plan-chip-meta">
              <span class="key-price">${price}</span>
              <span class="model-tag">${modelText(plan)}</span>
            </span>
          </li>`;
      })
      .join("");
  }

  /**
   * 5h blocks, each proportional to one window including the fractional tail. Every full block shows the same
   * figure, the value of one full window (`perWindow`, written by `format`); a partial block shows its share.
   * Quota restored by included resets continues in a lighter shade and keeps the figure; a block that
   * straddles both is split.
   */
  function windowBlocks(standard, windows, perWindow, format) {
    return Array.from({ length: Math.ceil(windows) }, (_, i) => {
      const size = Math.min(1, windows - i);
      const share = Math.max(0, Math.min(size, standard - i)) / size;
      const kind = share >= 1 ? "seg" : share <= 0 ? "seg extra" : share >= 0.5 ? "seg split" : "seg split extra";
      const split = share > 0 && share < 1 ? `;--std:${(share * 100).toFixed(1)}%` : "";
      const label = format(perWindow * size, i, size);
      // data-n is the label length: CSS hides a figure that is wider than its block.
      return `<span class="${kind}" style="flex:${size.toFixed(4)}${split}"><span class="seg-num" data-n="${label.length}">${label}</span></span>`;
    }).join("");
  }

  /** Row detail for plans with official resets: dates, restored share and the weekly average. */
  function resetDetail(p) {
    const info = resetInfo(p);
    if (!info.events.length) return "";
    return `<span>${t("rows.resets", {
      dates: info.events.map((e) => I18N.date(e.date)).join(" · "),
      restored: pct(info.restored * 100, 0),
      perWeek: `+${pct(info.perWeek * 100, 0)}`,
      weeks: num(info.weeks, 1),
    })}</span>`;
  }

  const promotionsOf = (planId) => ((STATE.data && STATE.data.promotions) || []).filter((x) => x.planId === planId);
  const isRunning = (promo, now = Date.now()) => Date.parse(promo.startsAt) <= now && now < Date.parse(promo.endsAt);

  /** Row detail while a vendor promotion runs. The row itself keeps showing the standard quota. */
  function promoDetail(p) {
    const weekly = p.metrics.observed.weeklyApiUsd;
    return promotionsOf(p.id)
      .filter((x) => isRunning(x))
      .map((x) => `<span>${t("rows.promo", {
        end: I18N.date(x.endDate),
        factor: mult(x.multiplier, 0),
        tasks: num((weekly * x.multiplier) / p.benchmarkModel.costPerTaskUsd, 1),
        usd: usd(weekly * x.multiplier, 0),
      })}</span>`)
      .join("");
  }

  function capacityRow({
    p, scale, marks = [], value, metric, secondary, details,
    blockValue, blockFormat, withResets = true, range = null, metaTitle = null,
  }) {
    const standard = p.quota.weeklyTo5hRatio;
    const windows = withResets ? standard * resetFactor(p) : standard;
    const blocks = windowBlocks(standard, windows, blockValue, blockFormat);
    const width = Math.min(100, (value / scale) * 100);
    const track = `
      <span class="bar-track"${range ? "" : ' aria-hidden="true"'}>
        <span class="gridlines">${gridLines(marks, scale)}</span>
        <span class="seg-bar" style="width:${width.toFixed(2)}%;--c:${colorVar(p.colorVar)}">${blocks}</span>
      </span>`;
    let bar = track;
    if (range) {
      const clampPct = (v) => (Math.max(0, Math.min(scale, v)) / scale) * 100;
      const loPct = clampPct(range[0]);
      const hiPct = clampPct(range[1]);
      const midPct = clampPct(value);
      bar = `
        <span class="bar-cell" aria-hidden="true">
          ${track}
          <span class="whisker-track">
            <span class="range-line" style="left:${loPct.toFixed(2)}%;width:${Math.max(0, hiPct - loPct).toFixed(2)}%"></span>
            <span class="range-cap" style="left:${loPct.toFixed(2)}%"></span>
            <span class="range-cap" style="left:${hiPct.toFixed(2)}%"></span>
            <span class="range-mid" style="left:${midPct.toFixed(2)}%;background:${colorVar(p.colorVar)}"></span>
          </span>
        </span>`;
    }
    const heading = metaTitle || `${esc(p.vendor)} · ${t("common.windows", { n: num(windows, 2) })}`;
    return `
      <details class="capacity-row" data-plan="${esc(p.id)}">
        <summary>
          ${planLabel(p)}
          ${bar}
          <span class="metric-wrap">
            <strong class="metric-main">${metric}</strong>
            <span class="api-pill">${secondary}</span>
          </span>
        </summary>
        <div class="row-meta">
          <strong>${heading}</strong>
          ${details}
          ${withResets ? resetDetail(p) : ""}
          ${withResets ? promoDetail(p) : ""}
        </div>
      </details>
    `;
  }

  function gridLines(marks, max) {
    return marks.map((g) => `<span class="gridline" style="left:${((g / max) * 100).toFixed(2)}%"></span>`).join("");
  }

  function axisTicks(values, max, label, markLast) {
    return values
      .map((v, idx, arr) => {
        let cls = idx === 0 ? "scale-tick first" : "scale-tick";
        if (markLast && idx === arr.length - 1) cls = "scale-tick last";
        return `<span class="${cls}" style="left:${((v / max) * 100).toFixed(2)}%">${label(v)}</span>`;
      })
      .join("");
  }

  function renderFlagshipStrip(data) {
    return `
      <div class="rates-strip">
        ${data.flagshipModels
          .map((fm) => {
            const bm = fm.benchmark || {};
            return `
              <div class="rate-pill">
                <div class="rate-head">
                  <span class="model-tag">${t("plan.model", { model: fm.displayName, effort: fm.effort })}</span>
                </div>
                <div class="reference-plans"><span>${t("plan.referenceFor")}</span>${referencePlans(fm.id)}</div>
                <div class="rate-nums">
                  ${formatApiRatesLine(fm.officialPricingPerM)}<br/>
                  ${t("rates.cai", {
                    score: pct(Number(bm.scorePct || 0), 1),
                    costTask: usd(Number(bm.costPerTaskUsd || 0), 2),
                    costSolved: usd(Number(bm.costPerSolvedTaskUsd || 0), 2),
                  })}
                </div>
              </div>
            `;
          })
          .join("")}
      </div>
    `;
  }

  // -------------------------------------------------------------------------
  // Tab 1: Task Value (AA Coding Agent Index)
  // -------------------------------------------------------------------------
  function renderTasksTab(container) {
    const data = STATE.data;
    const rows = data.plans.map((p) => {
      const m = getPlanMetrics(p);
      const eff = getEffectivePrice(p);
      return { p, m, eff, tPerDollar: m.monthlyTasks / eff.price, effCostTask: eff.price / m.monthlyTasks };
    });

    rows.sort((a, b) => b.m.weeklyTasks - a.m.weeklyTasks);

    const topCap = rows[0];
    const topEff = [...rows].sort((a, b) => b.tPerDollar - a.tPerDollar)[0];
    const topBurst = [...rows].sort((a, b) => b.m.full5hTasks - a.m.full5hTasks)[0];
    const topModel = [...data.flagshipModels].sort(
      (a, b) => a.benchmark.costPerSolvedTaskUsd - b.benchmark.costPerSolvedTaskUsd
    )[0];

    const maxWk = Math.max(...rows.map((r) => r.m.weeklyTasks));
    const gridStep = Math.max(5, niceCeiling(maxWk / 5, 5));
    const scaleMax = Math.max(gridStep, niceCeiling(maxWk, gridStep));
    const gridMarks = [];
    for (let v = gridStep; v <= scaleMax; v += gridStep) gridMarks.push(v);

    const maxRoiVal = Math.max(...rows.map((r) => r.tPerDollar));
    const roiMax = niceCeiling(maxRoiVal * 1.12, 0.5);
    const roiTicks = [];
    for (let v = 0; v <= Math.floor(roiMax); v++) roiTicks.push(v);

    const interiorMarks = gridMarks.filter((v) => v > 0 && v < scaleMax);
    const cardsHtml = rows.map(({ p, m, eff, effCostTask }) => capacityRow({
      p, scale: scaleMax, marks: interiorMarks, value: m.weeklyTasks,
      blockValue: m.full5hTasks, blockFormat: (n) => num(n, 1),
      metric: t("tasks.metric", { n: num(m.weeklyTasks, 1) }),
      secondary: t("tasks.apiPill", { usd: usd(m.weeklyApiUsd, 0) }),
      details: `
        <span>${t("tasks.rowMeta", {
          h5: num(m.full5hTasks, 1),
          h5usd: usd(m.full5hApiUsd, 0),
          solved: num(m.expectedSolvedWeekly, 1),
          mo: int(m.monthlyTasks),
          mousd: usd(m.monthlyApiUsd, 0),
        })}</span>
        <span>${t("tasks.priceMeta", { price: eff.shortLabel, cost: usd(effCostTask, 2) })}</span>
      `,
    })).join("");

    const roiRowsHtml = rows
      .map(({ p, m, tPerDollar, effCostTask }) => {
        const fillPct = Math.min(100, (tPerDollar / roiMax) * 100);
        const note = t("common.perTask", { cost: usd(effCostTask, 2) });
        return `
          <div class="roi-row">
            <div class="roi-name">${planLabel(p, false)}</div>
            <div class="roi-track">
              <div class="gridlines">${gridLines(roiTicks.filter((v) => v > 0 && v < roiMax), roiMax)}</div>
              <div class="roi-fill" style="width:${fillPct.toFixed(2)}%;background:${colorVar(p.colorVar)}"></div>
            </div>
            <div class="roi-val">${t("unit.perDollar", { n: num(tPerDollar, 2) })}<span>${note}</span></div>
          </div>
        `;
      })
      .join("");

    container.innerHTML = `
      <div class="plan-list">
        ${cardsHtml}
        <div class="scale-axis">${axisTicks([0, ...gridMarks], scaleMax, (v) => int(v))}</div>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">${t("tasks.kpi.capacity")}</span>
          <div class="kpi-value"><span class="dot" style="background:${colorVar(topCap.p.colorVar)}"></span>${t("tasks.kpi.tasksValue", { n: num(topCap.m.weeklyTasks, 1) })}</div>
          <span class="kpi-sub">${t("tasks.kpi.capacitySub", {
            plan: planText(topCap.p),
            usd: usd(topCap.m.weeklyApiUsd, 0),
            solved: num(topCap.m.expectedSolvedWeekly, 1),
          })}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">${t("tasks.kpi.efficiency")}</span>
          <div class="kpi-value"><span class="dot" style="background:${colorVar(topEff.p.colorVar)}"></span>${t("tasks.kpi.efficiencyValue", { n: num(topEff.tPerDollar, 2) })}</div>
          <span class="kpi-sub">${t("tasks.kpi.efficiencySub", {
            plan: planText(topEff.p),
            price: topEff.eff.shortLabel,
            cost: usd(topEff.effCostTask, 2),
          })}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">${t("tasks.kpi.burst")}</span>
          <div class="kpi-value"><span class="dot" style="background:${colorVar(topBurst.p.colorVar)}"></span>${t("tasks.kpi.tasksValue", { n: num(topBurst.m.full5hTasks, 1) })}</div>
          <span class="kpi-sub">${t("tasks.kpi.burstSub", { plan: planText(topBurst.p), usd: usd(topBurst.m.full5hApiUsd, 0) })}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">${t("tasks.kpi.costSolved")}</span>
          <div class="kpi-value">${usd(topModel.benchmark.costPerSolvedTaskUsd, 2)}</div>
          <span class="kpi-sub">${t("tasks.kpi.costSolvedSub", {
            model: topModel.displayName,
            score: pct(topModel.benchmark.scorePct, 1),
            cost: usd(topModel.benchmark.costPerTaskUsd, 2),
          })}</span>
        </div>
      </div>

      <section class="chart-section">
        <div class="section-label">
          <h2>${t("tasks.section.roi")}</h2>
          <span class="section-sub">${STATE.billing === "monthly" ? t("tasks.section.roiSubMonthly") : t("tasks.section.roiSubAnnual")}</span>
        </div>
        <div class="roi-card">
          <div class="chart-rows">${roiRowsHtml}</div>
          <div class="roi-axis">${axisTicks(roiTicks, roiMax, (v) => (v === 0 ? "0" : t("unit.perDollar", { n: int(v) })))}</div>
        </div>
      </section>

      ${renderTaskModelsSection()}

      ${renderFlagshipStrip(data)}

      <div class="legend-bar">
        <span>${t("legend.ref", { provider: data.benchmark.provider, benchmark: data.benchmark.name, n: int(data.benchmark.taskCount) })}</span>
      </div>
    `;
  }

  // -------------------------------------------------------------------------
  // Tab 2: API Dollar Value
  // -------------------------------------------------------------------------
  function renderApiTab(container) {
    const data = STATE.data;
    const rows = data.plans.map((p) => {
      const m = getPlanMetrics(p);
      const eff = getEffectivePrice(p);
      return { p, m, eff, multiplier: m.monthlyApiUsd / eff.price };
    });

    rows.sort((a, b) => b.m.weeklyApiUsd - a.m.weeklyApiUsd);

    const maxUsd = Math.max(...rows.map((r) => r.m.weeklyApiUsd));
    const gridStep = Math.max(50, niceCeiling(maxUsd / 5, 50));
    const scaleMax = Math.max(gridStep, niceCeiling(maxUsd, gridStep));
    const gridMarks = [];
    for (let v = gridStep; v <= scaleMax; v += gridStep) gridMarks.push(v);

    const maxMultVal = Math.max(...rows.map((r) => r.multiplier));
    const multMax = Math.max(60, niceCeiling(maxMultVal * 1.1, 10));
    const multTicks = [];
    for (let v = 0; v <= multMax; v += 10) multTicks.push(v);

    const interiorMarks = gridMarks.filter((v) => v > 0 && v < scaleMax);
    const cardsHtml = rows.map(({ p, m, eff }) => capacityRow({
      p, scale: scaleMax, marks: interiorMarks, value: m.weeklyApiUsd,
      blockValue: m.full5hApiUsd, blockFormat: (n) => usd(n, 0),
      metric: t("api.metric", { usd: usd(m.weeklyApiUsd, 0) }),
      secondary: t("api.pill", { usd: usd(m.monthlyApiUsd, 0) }),
      details: `
        <span>${t("api.rowMeta", {
          h5usd: usd(m.full5hApiUsd, 0),
          pctUsd: usd(m.usdPer1PctWeekly, 2),
          inTok: fmtTokens(p.tokens.weeklyInputTokens),
          outTok: fmtTokens(p.tokens.weeklyOutputTokens),
        })}</span>
        <span>${eff.label}</span>
      `,
    })).join("");

    const roiRowsHtml = rows
      .map(({ p, m, eff, multiplier }) => {
        const fillPct = Math.min(100, (multiplier / multMax) * 100);
        const note = eff.shortLabel;
        return `
          <div class="roi-row">
            <div class="roi-name">${planLabel(p, false)}</div>
            <div class="roi-track">
              <div class="gridlines">${gridLines(multTicks.filter((v) => v > 0 && v < multMax), multMax)}</div>
              <div class="roi-fill" style="width:${fillPct.toFixed(2)}%;background:${colorVar(p.colorVar)}"></div>
            </div>
            <div class="roi-val">~${mult(multiplier, 0)}<span>${note}</span></div>
          </div>
        `;
      })
      .join("");

    const tableRows = rows
      .map(
        ({ p, m, eff, multiplier }) => `
        <tr>
          <td>${planCell(p)}</td>
          <td><span class="model-tag">${modelText(p)}</span></td>
          <td class="num">${usd(m.usdPer1PctWeekly, 2)}</td>
          <td class="num">~${usd(m.full5hApiUsd, 0)}</td>
          <td class="num"><strong>~${usd(m.weeklyApiUsd, 0)}</strong></td>
          <td class="num">~${usd(m.monthlyApiUsd, 0)}</td>
          <td class="num">${eff.shortLabel}</td>
          <td class="num"><strong>~${mult(multiplier, 0)}</strong></td>
        </tr>
      `
      )
      .join("");

    const cacheMode = STATE.cacheMode === "matched5m" ? t("controls.matched5m") : t("controls.observed1h");
    const comparison = cacheComparison(data.plans.find((p) => p.id === "claude"));

    container.innerHTML = `
      <div class="plan-list">
        ${cardsHtml}
        <div class="scale-axis">${axisTicks([0, ...gridMarks], scaleMax, (v) => usd(v, 0))}</div>
        ${comparison ? `<div class="chart-legend cache-note">${comparison}</div>` : ""}
      </div>

      <section class="chart-section">
        <div class="section-label">
          <h2>${t("api.section.mult")}</h2>
          <span class="section-sub">${STATE.billing === "monthly" ? t("tasks.section.roiSubMonthly") : t("tasks.section.roiSubAnnual")}</span>
        </div>
        <div class="roi-card">
          <div class="chart-rows">${roiRowsHtml}</div>
          <div class="roi-axis">${axisTicks(multTicks, multMax, (v) => mult(v, 0), true)}</div>
        </div>
      </section>

      <section class="chart-section">
        <div class="section-label">
          <h2>${t("api.section.table")}</h2>
          <span class="section-sub">${t("api.section.tableSub", { mode: cacheMode })}${STATE.resets === "include" ? ` · ${t("controls.resetsIncludedShort")}` : ""}</span>
        </div>
        <div class="surface-card">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>${t("api.th.plan")}</th>
                  <th>${t("api.th.model")}</th>
                  <th class="num">${t("api.th.pct1")}</th>
                  <th class="num">${t("api.th.full5h")}</th>
                  <th class="num">${t("api.th.fullWeek")}</th>
                  <th class="num">${t("api.th.monthly", { weeks: num(data.weeksPerMonth, 2) })}</th>
                  <th class="num">${t("api.th.price")}</th>
                  <th class="num">${t("api.th.mult")}</th>
                </tr>
              </thead>
              <tbody>${tableRows}</tbody>
            </table>
          </div>
        </div>
      </section>

      ${renderApiModelsSection()}
    `;
  }

  // -------------------------------------------------------------------------
  // Tab 3: Quota Structure (5h vs Weekly)
  // -------------------------------------------------------------------------
  function renderQuotaTab(container) {
    const data = STATE.data;
    const ordered = [...data.plans].sort((a, b) => b.quota.weeklyTo5hRatio - a.quota.weeklyTo5hRatio);
    const maxBlocks = Math.max(7, ...ordered.map((p) => Math.ceil(p.quota.ratioRange?.[1] || p.quota.weeklyTo5hRatio)));
    const scaleTicks = Array.from({ length: maxBlocks + 1 }, (_, i) => i);
    const interiorMarks = scaleTicks.filter((v) => v > 0 && v < maxBlocks);

    const cardsHtml = ordered
      .map((p) => {
        const val = p.quota.weeklyTo5hRatio;
        const range = p.quota.ratioRange || [val - 0.15, val + 0.15];
        const [lo, hi] = range;
        const samp = p.sample || {};
        const sampleParams = {
          confidence: confidenceLabel(samp.confidence),
          windows: int(samp.ratioWindows || 0),
          points: int(samp.ratioPoints || 0),
          span: samp.dateSpan || "",
        };
        const sampleDesc = samp.dateSpan ? t("quota.sampleSpan", sampleParams) : t("quota.sample", sampleParams);
        const pacing = val >= 6.0 ? t("quota.pacingDaily") : t("quota.pacingWeekly", { n: int(val) });

        return capacityRow({
          p,
          scale: maxBlocks,
          marks: interiorMarks,
          value: val,
          range,
          withResets: false,
          blockValue: 1,
          blockFormat: (_v, i, size) => (size >= 0.995 ? int(i + 1) : `+${num(size, size >= 0.95 ? 2 : 1)}`),
          metric: t("quota.metric", { ratio: mult(val, 2), ratioNum: num(val, 2) }),
          secondary: t("quota.pill", { pct: pct(p.quota.pctWeeklyPerFull5h, 1) }),
          metaTitle: `${esc(p.vendor)} · ${pacing}`,
          details: `
            <span>${sampleDesc}</span>
            <span>${t("quota.range", { lo: mult(lo, 2), hi: mult(hi, 2) })}</span>
          `,
        });
      })
      .join("");

    const cadenceRows = ordered
      .map((p) => {
        const val = p.quota.weeklyTo5hRatio;
        const [lo, hi] = p.quota.ratioRange || [val, val];
        const pacing = val >= 6.0 ? t("quota.pacingDaily") : t("quota.pacingWeekly", { n: int(val) });
        return `
          <tr>
            <td>${planCell(p)}</td>
            <td><span class="model-tag">${modelText(p)}</span></td>
            <td class="num"><strong>${mult(val, 2)}</strong></td>
            <td class="num">${mult(lo, 2)}–${mult(hi, 2)}</td>
            <td class="num">${pct(p.quota.pctWeeklyPerFull5h, 1)}</td>
            <td class="num">${int((p.sample && p.sample.ratioPoints) || 0)}</td>
            <td><span class="badge-soft">${esc(confidenceLabel(p.sample && p.sample.confidence))}</span></td>
            <td>${pacing}</td>
          </tr>
        `;
      })
      .join("");

    const loosest = ordered[0];
    const tightest = ordered[ordered.length - 1];
    const summary = t("quota.legend.summary", {
      loosest: planText(loosest),
      looseRatio: mult(loosest.quota.weeklyTo5hRatio, 2),
      tightest: planText(tightest),
      tightRatio: mult(tightest.quota.weeklyTo5hRatio, 2),
    });

    container.innerHTML = `
      <section class="chart-section">
        <div class="comparison-head">
          <div>
            <h2>${t("quota.section.blocks")}</h2>
            <p class="comparison-note">${t("quota.section.blocksSub")}</p>
          </div>
        </div>
        <div class="plan-list">
          ${cardsHtml}
          <div class="scale-axis">${axisTicks(scaleTicks, maxBlocks, (v) => int(v))}</div>
          <div class="chart-legend">
            <div class="legend">
              <span class="legend-item"><span class="swatch" style="background:var(--chart-1)"></span>${t("quota.legend.capacity")}</span>
              <span class="legend-item"><span class="swatch-range"></span>${t("quota.legend.range")}</span>
            </div>
            <span>${summary}</span>
          </div>
        </div>
      </section>

      <section class="chart-section">
        <div class="section-label">
          <h2>${t("quota.section.table")}</h2>
        </div>
        <div class="surface-card">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>${t("quota.th.plan")}</th>
                  <th>${t("api.th.model")}</th>
                  <th class="num">${t("quota.th.ratio")}</th>
                  <th class="num">${t("quota.th.interval")}</th>
                  <th class="num">${t("quota.th.pct")}</th>
                  <th class="num">${t("quota.th.points")}</th>
                  <th>${t("quota.th.confidence")}</th>
                  <th>${t("quota.th.cadence")}</th>
                </tr>
              </thead>
              <tbody>${cadenceRows}</tbody>
            </table>
          </div>
        </div>
      </section>
    `;
  }


  // -------------------------------------------------------------------------
  // Per-model breakdown sections (integrated into Task value & API value tabs)
  // Models without measured task/API values and unmeasured models are hidden.
  // -------------------------------------------------------------------------
  const modelValueOf = (plan) => (plan.modelValue && typeof plan.modelValue === "object" ? plan.modelValue : null);
  const measuredModelValue = (plan) => {
    const mv = modelValueOf(plan);
    return mv && mv.status === "measured" ? mv : null;
  };

  /** API dollars of one full weekly quota on a model; follows the Claude cache switch where one exists. */
  const creditUsd = (m) =>
    STATE.cacheMode === "matched5m" && m.weeklyApiUsdMatched5m != null ? m.weeklyApiUsdMatched5m : m.weeklyApiUsd;

  /** Expected Coding Agent Index tasks and solved yield for one full standard week of a model's quota. */
  function creditYield(plan, m) {
    const usdWeek = m.weeklyApiUsd;
    if (usdWeek == null || !isFinite(usdWeek) || !m.benchmark) return null;
    const tasks = usdWeek / m.benchmark.costPerTaskUsd;
    const solved = tasks * (m.benchmark.score ?? m.benchmark.scorePct / 100);
    return {
      usdWeek, tasks, solved,
      tasksPerUsd: 1 / m.benchmark.costPerTaskUsd,
      perDollar: (solved * STATE.data.weeksPerMonth) / getEffectivePrice(plan).price,
    };
  }

  /** Every ranked model of every plan with its yield, best value per subscription dollar first. */
  function rankedModels() {
    return STATE.data.plans
      .flatMap((p) => {
        const mv = measuredModelValue(p);
        return mv ? mv.models.filter((m) => m.rankable).map((m) => ({ p, m, y: creditYield(p, m) })) : [];
      })
      .filter((row) => row.y)
      .sort((a, b) => b.y.perDollar - a.y.perDollar);
  }

  /** Plan with the widest verified within-plan spread for the requested metric ("tasks" | "usd"). */
  function widestSpread(kind) {
    let widest = null;
    for (const p of STATE.data.plans) {
      const mv = measuredModelValue(p);
      if (!mv) continue;
      const values = mv.models.filter((m) => m.rankable)
        .map((m) => ({ id: m.id, value: kind === "usd" ? creditUsd(m) : creditYield(p, m)?.tasks }))
        .filter((m) => m.value > 0).sort((a, b) => a.value - b.value);
      if (values.length < 2) continue;
      const lo = values[0], hi = values[values.length - 1];
      const ratio = hi.value / lo.value;
      if (!widest || ratio > widest.ratio) {
        widest = { p, mv, ratio, min: lo.value, max: hi.value, minModelId: lo.id, maxModelId: hi.id };
      }
    }
    return widest;
  }

  const modelNameIn = (mv, id) => esc((mv.models.find((m) => m.id === id) || {}).displayName || id);

  /** Right-aligned figure with a thin bar under it; the bar's length is relative to the largest value in the table. */
  function barCell(text, value, max, color, sub = "") {
    if (value == null || !isFinite(value)) return `<td class="num">—</td>`;
    const width = max > 0 ? Math.max(2, (value / max) * 100) : 0;
    const note = sub ? `<span class="cell-range">${sub}</span>` : "";
    return `<td class="num bar-col"><span class="cell-num">${text}</span><span class="cell-bar" aria-hidden="true" style="--w:${width.toFixed(1)}%;--c:${color}"></span>${note}</td>`;
  }

  /** The p10–p90 range of a model's weekly API value, following the Claude cache switch like the value itself. */
  function creditRange(m) {
    const range = m.weeklyApiUsdRange;
    if (!Array.isArray(range) || range[0] == null || !m.weeklyApiUsd) return "";
    const scale = (creditUsd(m) || m.weeklyApiUsd) / m.weeklyApiUsd;
    const lo = usd(range[0] * scale, 0);
    return range[1] == null ? t("models.rangeOpen", { lo }) : t("models.range", { lo, hi: usd(range[1] * scale, 0) });
  }

  /** Why a priced and benchmarked model is still left out of the task-value ranking. */
  function unrankedReason(mv, m) {
    if (m.rankable) return "";
    if (m.windows < (mv.minRankWindows || 2)) return ` · ${t("models.notRanked")}`;
    return ` · ${t("models.notRankedWide")}`;
  }

  /** Integrated into Task value: per-model Coding Agent Index tasks (only models with measured task data). */
  function renderTaskModelsSection() {
    const entries = STATE.data.plans
      .flatMap((p) => {
        const mv = measuredModelValue(p);
        if (!mv) return [];
        return mv.models
          .map((m) => ({ p, mv, m, y: creditYield(p, m) }))
          .filter((e) => e.y);
      })
      .sort((a, b) => b.y.tasks - a.y.tasks || b.y.perDollar - a.y.perDollar);
    if (!entries.length) return "";

    const maxTasks = Math.max(...entries.map((e) => e.y.tasks));
    const rowsHtml = entries
      .map(({ p, mv, m, y }) => {
        const best = mv.bestValueModelId === m.id;
        const reference = m.id === p.flagshipModel ? `<span class="model-tag">${t("models.reference")}</span>` : "";
        const badge = best ? `<span class="badge-soft">${t("models.bestValue")}</span>` : "";
        const evidence = `${t("common.windows", { n: int(m.windows) })} · ${esc(confidenceLabel(m.confidence))}${unrankedReason(mv, m)}`;
        return `
          <tr${best ? ' class="is-flagship"' : ""}>
            <td>${planCell(p)}</td>
            <td><span class="model-cell"><strong>${esc(m.displayName)}</strong>${reference}${badge}</span><span class="cell-sub">${evidence}</span></td>
            ${barCell(`<strong>${num(y.tasks, 1)}</strong>`, y.tasks, maxTasks, colorVar(p.colorVar))}
            <td class="num">${num(y.tasksPerUsd, 2)}</td>
            <td class="num">${num(y.solved, 1)}</td>
            <td class="num"><strong>${num(y.perDollar, 2)}</strong></td>
            <td class="num">${usd(y.usdWeek, 0)}</td>
          </tr>`;
      })
      .join("");

    const top = rankedModels()[0];
    let bestNote = "";
    if (top) {
      const mv = measuredModelValue(top.p);
      const ref = mv.models.find((m) => m.id === top.p.flagshipModel);
      const refYield = ref && ref.id !== top.m.id ? creditYield(top.p, ref) : null;
      const factor = refYield ? top.y.perDollar / refYield.perDollar : 0;
      const params = {
        model: esc(top.m.displayName),
        plan: planText(top.p),
        perDollar: num(top.y.perDollar, 2),
        factor: mult(factor, 1),
      };
      bestNote = `<span class="legend-item">${planDot(top.p)}<span>${t(factor >= 1.05 ? "tasks.models.bestRef" : "tasks.models.best", params)}</span></span>`;
    }
    const spread = widestSpread("tasks");
    const spreadNote = spread
      ? `<span>${t("tasks.models.spread", {
          plan: planText(spread.p),
          ratio: mult(spread.ratio, 1),
          min: num(spread.min, 1),
          minModel: modelNameIn(spread.mv, spread.minModelId),
          max: num(spread.max, 1),
          maxModel: modelNameIn(spread.mv, spread.maxModelId),
        })}</span>`
      : "";
    const legendHtml = bestNote || spreadNote ? `<div class="chart-legend">${bestNote}${spreadNote}</div>` : "";

    return `
      <section class="chart-section" data-section="task-models">
        <div class="section-label">
          <h2>${t("tasks.section.models")}</h2>
          <span class="section-sub">${t("tasks.section.modelsSub")}</span>
        </div>
        <div class="surface-card">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>${t("api.th.plan")}</th>
                  <th>${t("models.th.model")}</th>
                  <th class="num">${t("models.th.tasks")}</th>
                  <th class="num">${t("models.th.tasksPerUsd")}</th>
                  <th class="num">${t("models.th.solved")}</th>
                  <th class="num">${t("models.th.perDollar")}</th>
                  <th class="num">${t("models.th.apiWeek")}</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
          ${legendHtml}
        </div>
      </section>
    `;
  }

  /** Integrated into API value: per-model weekly API dollars & token efficiency (only models with verified API rates). */
  function renderApiModelsSection() {
    const weeks = STATE.data.weeksPerMonth;
    const entries = STATE.data.plans
      .flatMap((p) => {
        const mv = measuredModelValue(p);
        if (!mv) return [];
        const eff = getEffectivePrice(p);
        return mv.models
          .map((m) => {
            const usdWeek = m.weeklyApiUsd;
            if (usdWeek == null || !isFinite(usdWeek)) return null;
            const monthlyUsd = usdWeek * weeks;
            const usdPerMTok = m.weeklyTokens ? usdWeek / (m.weeklyTokens / 1e6) : m.usdPerMTok;
            return { p, mv, m, usdWeek, monthlyUsd, multiplier: monthlyUsd / eff.price, usdPerMTok };
          })
          .filter(Boolean);
      })
      .sort((a, b) => b.usdWeek - a.usdWeek);
    if (!entries.length) return "";

    const maxUsd = Math.max(...entries.map((e) => e.usdWeek));
    const rowsHtml = entries
      .map(({ p, m, usdWeek, monthlyUsd, multiplier, usdPerMTok }) => {
        const reference = m.id === p.flagshipModel ? `<span class="model-tag">${t("models.reference")}</span>` : "";
        const evidence = `${t("common.windows", { n: int(m.windows) })} · ${esc(confidenceLabel(m.confidence))}`;
        return `
          <tr>
            <td>${planCell(p)}</td>
            <td><span class="model-cell"><strong>${esc(m.displayName)}</strong>${reference}</span><span class="cell-sub">${evidence}</span></td>
            ${barCell(`<strong>${usd(usdWeek, 0)}</strong>`, usdWeek, maxUsd, colorVar(p.colorVar), creditRange(m))}
            <td class="num">${usd(monthlyUsd, 0)}</td>
            <td class="num"><strong>~${mult(multiplier, 0)}</strong></td>
            <td class="num">${usdPerMTok != null ? usd(usdPerMTok, 2) : "—"}</td>
            <td class="num">${fmtTokens(m.weeklyTokens)}</td>
          </tr>`;
      })
      .join("");

    const cacheMode = STATE.cacheMode === "matched5m" ? t("controls.matched5m") : t("controls.observed1h");
    const spread = widestSpread("usd");
    const spreadNote = spread
      ? `<span>${t("api.models.spread", {
          plan: planText(spread.p),
          ratio: mult(spread.ratio, 1),
          min: usd(spread.min, 0),
          minModel: modelNameIn(spread.mv, spread.minModelId),
          max: usd(spread.max, 0),
          maxModel: modelNameIn(spread.mv, spread.maxModelId),
        })}</span>`
      : "";

    return `
      <section class="chart-section" data-section="api-models">
        <div class="section-label">
          <h2>${t("api.section.models")}</h2>
          <span class="section-sub">${t("api.section.modelsSub", { mode: cacheMode })}</span>
        </div>
        <div class="surface-card">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>${t("api.th.plan")}</th>
                  <th>${t("models.th.model")}</th>
                  <th class="num">${t("models.th.apiWeek")}</th>
                  <th class="num">${t("api.th.monthly", { weeks: num(weeks, 2) })}</th>
                  <th class="num">${t("api.th.mult")}</th>
                  <th class="num">${t("models.th.usdPerMTok")}</th>
                  <th class="num">${t("models.th.tokens")}</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
          <div class="chart-legend">
            <span>${t("api.models.rangeNote")}</span>
            ${spreadNote}
          </div>
        </div>
      </section>
    `;
  }

  // -------------------------------------------------------------------------
  // Tab 4: Model Benchmarks (AA Coding Agent Index)
  // -------------------------------------------------------------------------
  function renderBenchmarksTab(container) {
    const data = STATE.data;
    const peers = data.peerModels || [];
    const colorBySlug = {};
    data.plans.forEach((p) => {
      if (p.benchmarkModel && p.benchmarkModel.slug && !colorBySlug[p.benchmarkModel.slug]) {
        colorBySlug[p.benchmarkModel.slug] = p.colorVar;
      }
    });

    // Scatter plot (SVG, log10 costPerTask vs scorePct)
    const W = 860, H = 360;
    const pad = { l: 52, r: 28, t: 22, b: 42 };
    const pw = W - pad.l - pad.r;
    const ph = H - pad.t - pad.b;

    // Axis bounds follow the data: log-scale cost, score padded to whole 5-point steps.
    const costs = peers.map((m) => m.costPerTaskUsd).filter((c) => c > 0);
    const scores = peers.map((m) => m.scorePct);
    const COST_STEPS = [0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200];
    const minCost = Math.max(...COST_STEPS.filter((v) => v <= Math.min(...costs) * 0.9).concat([COST_STEPS[0]]));
    const maxCost = Math.min(...COST_STEPS.filter((v) => v >= Math.max(...costs) * 1.1).concat([COST_STEPS[COST_STEPS.length - 1]]));
    const minScore = Math.floor((Math.min(...scores) - 2) / 5) * 5;
    const maxScore = Math.ceil((Math.max(...scores) + 2) / 5) * 5;
    const xPos = (c) =>
      pad.l + ((Math.log10(Math.max(minCost, c)) - Math.log10(minCost)) / (Math.log10(maxCost) - Math.log10(minCost))) * pw;
    const yPos = (s) => pad.t + (1 - (s - minScore) / (maxScore - minScore)) * ph;

    const xTicks = COST_STEPS.filter((v) => v >= minCost && v <= maxCost);
    const yStep = maxScore - minScore > 30 ? 10 : 5;
    const yTicks = [];
    for (let v = minScore; v <= maxScore; v += yStep) yTicks.push(v);

    const gridSvg = [
      ...xTicks.map((tick) => {
        const x = xPos(tick);
        return `
          <line class="chart-gridline" x1="${x.toFixed(1)}" y1="${pad.t}" x2="${x.toFixed(1)}" y2="${H - pad.b}" />
          <text class="chart-tick" x="${x.toFixed(1)}" y="${H - pad.b + 18}" text-anchor="middle">${usd(tick, tick < 1 ? 2 : 0)}</text>
        `;
      }),
      ...yTicks.map((tick) => {
        const y = yPos(tick);
        return `
          <line class="chart-gridline" x1="${pad.l}" y1="${y.toFixed(1)}" x2="${W - pad.r}" y2="${y.toFixed(1)}" />
          <text class="chart-tick" x="${pad.l - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end">${pct(tick, 0)}</text>
        `;
      }),
    ].join("");

    // Label placement tweaks to avoid collisions
    const labelOffsets = {
      "antigravity-cli/gemini-4-neon/xhigh": [-12, -12, "end"],
      "claude-code/claude-opus-5-6/max": [12, -12, "start"],
      "claude-code/claude-opus-5-5/max": [12, 2, "start"],
      "codex/gpt-6-3-astra/max": [-14, 4, "end"],
      "claude-code/claude-sonnet-5-5/max": [10, 4, "start"],
      "antigravity-cli/gemini-4-carbon/high": [0, 18, "middle"],
      "claude-code/claude-fable-5-2/max": [0, 18, "middle"],
      "codex/gpt-6-2-astra/xhigh": [-10, 4, "end"],
      "deepseek-harness/deepseek-v4-1-flash/max": [-10, 4, "end"],
    };

    const pointsSvg = peers
      .map((m) => {
        const x = xPos(m.costPerTaskUsd);
        const y = yPos(m.scorePct);
        const tracked = Boolean(m.isTrackedFlagship);
        const fill = tracked ? colorVar(colorBySlug[m.slug] || "chart-1") : "var(--chart-5)";
        const r = tracked ? 7 : 4.5;
        const [dx, dy, anchor] = labelOffsets[m.slug] || [9, 4, "start"];
        const short = (m.model || m.name).replace(/ \(.*\)$/, "");
        const title = t("bench.pointTitle", {
          name: m.name,
          score: pct(m.scorePct, 1),
          costTask: usd(m.costPerTaskUsd, 2),
          costSolved: usd(m.costPerSolvedTaskUsd, 2),
        });
        return `
          <g>
            ${tracked ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="12" fill="${fill}" opacity="0.16" />` : ""}
            <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="${fill}" stroke="var(--card)" stroke-width="1.5">
              <title>${title}</title>
            </circle>
            <text x="${(x + dx).toFixed(1)}" y="${(y + dy).toFixed(1)}" text-anchor="${anchor}" fill="${tracked ? "var(--foreground)" : "var(--muted-foreground)"}" font-size="${tracked ? "11.5" : "10.5"}" font-weight="${tracked ? "700" : "500"}">
              ${esc(short)}${tracked ? ` (${usd(m.costPerTaskUsd, 2)})` : ""}
            </text>
          </g>
        `;
      })
      .join("");

    // Cost breakdown stacked bars for the tracked flagships
    const flagships = data.flagshipModels.slice().sort((a, b) => a.benchmark.costPerTaskUsd - b.benchmark.costPerTaskUsd);
    const maxCpt = Math.max(...flagships.map((f) => f.benchmark.costPerTaskUsd));
    const cptStep = Math.max(2, niceCeiling(maxCpt / 4, 5));
    const cptMax = Math.max(cptStep, niceCeiling(maxCpt, cptStep));
    const cptTicks = [];
    for (let v = 0; v <= cptMax; v += cptStep) cptTicks.push(v);
    const cptInterior = cptTicks.filter((v) => v > 0 && v < cptMax);
    const stackSeg = (value, label, color) => {
      const width = ((value / cptMax) * 100).toFixed(2);
      const title = t("bench.segTitle", { label, value: usd(value, 2) });
      return `<div class="stack-seg" style="width:${width}%;background:${color}" title="${title}">${value >= 1.5 ? usd(value, 1) : ""}</div>`;
    };

    const breakdownHtml = flagships
      .map((fm) => {
        const cb = fm.benchmark.costBreakdownPerTaskUsd || { uncachedInput: 0, cacheRead: 0, output: fm.benchmark.costPerTaskUsd };
        return `
          <div class="breakdown-row">
            <div class="roi-name model-label">
              <strong>${esc(fm.displayName)} <span>(${esc(fm.effort)})</span></strong>
              <span class="reference-plans">${referencePlans(fm.id)}</span>
            </div>
            <div class="stacked-track">
              <span class="gridlines">${gridLines(cptInterior, cptMax)}</span>
              ${stackSeg(cb.cacheRead, t("bench.cacheRead"), "var(--cost-read)")}
              ${stackSeg(cb.uncachedInput, t("bench.uncachedInput"), "var(--cost-write)")}
              ${stackSeg(cb.output, t("bench.output"), "var(--cost-output)")}
            </div>
            <div class="roi-val">${t("bench.perTaskShort", { cost: usd(fm.benchmark.costPerTaskUsd, 2) })}</div>
          </div>
        `;
      })
      .join("");

    // Token-volume gap between the most and least expensive flagship per task
    const light = flagships[0];
    const heavy = flagships[flagships.length - 1];
    const lightTok = light && light.benchmark.tokensPerTask;
    const heavyTok = heavy && heavy.benchmark.tokensPerTask;
    const tokenGap =
      heavy !== light && lightTok && heavyTok
        ? t("bench.tokenGap", {
            heavy: heavy.displayName,
            light: light.displayName,
            outX: mult(heavyTok.output / lightTok.output, 1),
            inX: mult(heavyTok.input / lightTok.input, 1),
          })
        : "";

    const peerTableRows = peers
      .slice()
      .sort((a, b) => b.scorePct - a.scorePct)
      .map((m) => {
        const tracked = Boolean(m.isTrackedFlagship);
        const dot = tracked
          ? `<span class="dot" style="background:${colorVar(colorBySlug[m.slug])};margin-right:6px"></span>`
          : `<span class="dot" style="background:var(--chart-5);opacity:0.45;margin-right:6px"></span>`;
        return `
          <tr class="${tracked ? "is-flagship" : ""}">
            <td>${dot}${esc(m.model || m.name)}${m.effort ? ` <span class="plan-tier">${esc(m.effort)}</span>` : ""}</td>
            <td>${esc(m.agent || "—")}</td>
            <td class="num">${pct(m.scorePct, 1)}</td>
            <td class="num">${usd(m.costPerTaskUsd, 2)}</td>
            <td class="num">${usd(m.costPerSolvedTaskUsd, 2)}</td>
            <td class="num">${fmtTokens(m.tokensPerTask.input)}</td>
            <td class="num">${fmtTokens(m.tokensPerTask.output)}</td>
            <td class="num">${m.timePerTaskSec ? t("bench.minutes", { n: num(m.timePerTaskSec / 60, 1) }) : "—"}</td>
          </tr>
        `;
      })
      .join("");

    container.innerHTML = `
      <section class="chart-section">
        <div class="section-label">
          <h2>${t("bench.section.scatter")}</h2>
          <span class="section-sub">${t("bench.section.scatterSub", { n: int(data.benchmark.taskCount) })}</span>
        </div>
        <div class="surface-card">
          <div class="chart-box">
            <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${t("bench.scatterAria")}">
              ${gridSvg}
              <text class="chart-axis-title" x="${pad.l + pw / 2}" y="${H - 4}" text-anchor="middle">${t("bench.axisX")}</text>
              ${pointsSvg}
            </svg>
          </div>
        </div>
      </section>

      <section class="chart-section">
        <div class="section-label">
          <h2>${t("bench.section.breakdown")}</h2>
          <span class="section-sub">${t("bench.section.breakdownSub")}</span>
        </div>
        <div class="surface-card breakdown-card">
          <div class="chart-rows">${breakdownHtml}</div>
          <div class="scale-axis">${axisTicks(cptTicks, cptMax, (v) => usd(v, 0), true)}</div>
          <div class="chart-legend">
            <div class="legend">
              <span class="legend-item"><span class="swatch" style="background:var(--cost-read)"></span>${t("bench.cacheRead")}</span>
              <span class="legend-item"><span class="swatch" style="background:var(--cost-write)"></span>${t("bench.uncachedInput")}</span>
              <span class="legend-item"><span class="swatch" style="background:var(--cost-output)"></span>${t("bench.output")}</span>
            </div>
            <span>${tokenGap}</span>
          </div>
        </div>
      </section>

      <section class="chart-section">
        <div class="section-label">
          <h2>${t("bench.section.table")}</h2>
          <span class="section-sub">${t("bench.section.tableSub")}</span>
        </div>
        <div class="surface-card">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>${t("bench.th.model")}</th>
                  <th>${t("bench.th.agent")}</th>
                  <th class="num">${t("bench.th.score")}</th>
                  <th class="num">${t("bench.th.costTask")}</th>
                  <th class="num">${t("bench.th.costSolved")}</th>
                  <th class="num">${t("bench.th.inTask")}</th>
                  <th class="num">${t("bench.th.outTask")}</th>
                  <th class="num">${t("bench.th.time")}</th>
                </tr>
              </thead>
              <tbody>${peerTableRows}</tbody>
            </table>
          </div>
        </div>
      </section>
    `;
  }

  // -------------------------------------------------------------------------
  // Tab 5: History & Methodology
  // -------------------------------------------------------------------------
  function renderTrend(hist) {
    if (hist.length < 2) {
      return `
        <section class="chart-section">
          <div class="section-label">
            <h2>${t("history.trackingTitle")}</h2>
            <span class="section-sub">${t("history.trackingSub")}</span>
          </div>
          <div class="surface-card">
            <p>${t("history.trackingBody")}</p>
          </div>
        </section>
      `;
    }

    const data = STATE.data;
    const W = 860, H = 240;
    const pad = { l: 56, r: 56, t: 18, b: 34 };
    const pw = W - pad.l - pad.r;
    const ph = H - pad.t - pad.b;

    const metricKey = STATE.trendMetric;
    const valueDigits = metricKey === "weeklyApiUsd" ? 0 : 2;
    const metricLabels = {
      weeklyTasks: t("history.metric.weeklyTasks"),
      weeklyApiUsd: t("history.metric.weeklyApiUsd"),
      tasksPerDollarMonthly: t("history.metric.tasksPerDollarMonthly"),
      weeklyTo5hRatio: t("history.metric.weeklyTo5hRatio"),
    };

    const allVals = [];
    hist.forEach((h) => {
      Object.values(h.plans || {}).forEach((p) => {
        if (typeof p[metricKey] === "number") allVals.push(p[metricKey]);
      });
    });
    const yMax = Math.max(...allVals, 1) * 1.15;
    const yMin = 0;

    const xAt = (i) => pad.l + (i / (hist.length - 1)) * pw;
    const yAt = (v) => pad.t + (1 - (v - yMin) / (yMax - yMin)) * ph;

    const linesSvg = data.plans
      .map((p) => {
        const pts = hist
          .map((h, i) => {
            const v = h.plans?.[p.id]?.[metricKey];
            return typeof v === "number" ? [xAt(i), yAt(v), v, h.date] : null;
          })
          .filter(Boolean);
        if (!pts.length) return "";
        const d = pts.map((pt, i) => `${i === 0 ? "M" : "L"}${pt[0].toFixed(1)},${pt[1].toFixed(1)}`).join(" ");
        const c = colorVar(p.colorVar);
        return `
          <path d="${d}" fill="none" stroke="${c}" stroke-width="2.2" />
          ${pts
            .map(
              (pt) =>
                `<circle cx="${pt[0].toFixed(1)}" cy="${pt[1].toFixed(1)}" r="4" fill="${c}" stroke="var(--card)" stroke-width="1.5"><title>${t("history.pointTitle", { plan: planText(p), date: I18N.date(pt[3]), value: num(pt[2], valueDigits) })}</title></circle>`
            )
            .join("")}
        `;
      })
      .join("");

    const labelStep = Math.ceil((hist.length - 1) / 7);
    const xLabels = hist
      .map((h, i) => {
        const remaining = hist.length - 1 - i;
        if (remaining && (i % labelStep || remaining < labelStep)) return "";
        return `<text class="chart-tick" x="${xAt(i).toFixed(1)}" y="${H - 10}" text-anchor="middle">${esc(I18N.date(h.date))}</text>`;
      })
      .join("");

    const yGrid = [0, 0.25, 0.5, 0.75, 1]
      .map((f) => {
        const v = yMin + f * (yMax - yMin);
        const y = yAt(v);
        return `
          <line class="chart-gridline" x1="${pad.l}" y1="${y.toFixed(1)}" x2="${W - pad.r}" y2="${y.toFixed(1)}" />
          <text class="chart-tick" x="${pad.l - 10}" y="${(y + 4).toFixed(1)}" text-anchor="end">${num(v, metricKey === "weeklyApiUsd" ? 0 : 1)}</text>
        `;
      })
      .join("");

    return `
      <section class="chart-section">
        <div class="section-label has-controls">
          <h2>${t("history.trendTitle", { n: int(hist.length) })}</h2>
          <div class="seg-control" data-trend-control>
            ${Object.entries(metricLabels)
              .map(
                ([k, lbl]) =>
                  `<button type="button" class="seg-opt ${metricKey === k ? "active" : ""}" aria-pressed="${metricKey === k}" data-trend="${k}">${lbl}</button>`
              )
              .join("")}
          </div>
        </div>
        <div class="surface-card">
          <div class="chart-box">
            <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${metricLabels[metricKey]}">${yGrid}${linesSvg}${xLabels}</svg>
          </div>
          <div class="chart-legend">
            <div class="legend">
              ${data.plans.map((p) => `<span class="legend-item">${planDot(p)}${planText(p)}</span>`).join("")}
            </div>
          </div>
        </div>
      </section>
    `;
  }

  /** Official (OpenAI-side) Codex usage resets: per-plan counts, then a dated table (UTC days only). */
  function renderResetLedger() {
    const resets = STATE.data && STATE.data.officialResets;
    if (!resets || !Array.isArray(resets.plans)) return "";
    const planById = new Map(STATE.data.plans.map((p) => [p.id, p]));
    const planCellById = (id) => (planById.has(id) ? planCell(planById.get(id)) : esc(id));
    const evidence = (e) => e.evidence === "manual" ? t("resets.evidence.manual") : t("resets.evidence.credits");

    const summary = resets.plans
      .map((s) => {
        const count = s.resets
          ? t("resets.count", { n: int(s.resets), date: I18N.date(s.lastResetDate) })
          : t("resets.countNone");
        const p = planById.get(s.planId);
        const who = p ? `${planDot(p)}<strong>${planText(p)}</strong>` : esc(s.planId);
        return `<span class="legend-item">${who}<span>${count}</span></span>`;
      })
      .join("");

    const events = Array.isArray(resets.events) ? resets.events : [];
    const rows = events
      .slice()
      .reverse()
      .map(
        (e) => `
          <tr>
            <td style="font-family:var(--font-mono)">${esc(I18N.date(e.date))}</td>
            <td>${planCellById(e.planId)}</td>
            <td class="num">${pct(e.weeklyUsedPct, 0)}</td>
            <td class="num">${e.sessionUsedPct == null ? "—" : pct(e.sessionUsedPct, 0)}</td>
            <td class="num">${t("resets.days", { n: int(e.weeklyDaysLeft) })}</td>
            <td><span class="badge-soft">${evidence(e)}</span></td>
          </tr>
        `
      )
      .join("");
    const sub = resets.trackedSince
      ? `<span class="section-sub">${t("resets.sub", { date: I18N.date(resets.trackedSince) })}</span>`
      : "";

    return `
      <section class="chart-section">
        <div class="section-label">
          <h2>${t("resets.title")}</h2>
          ${sub}
        </div>
        <div class="surface-card">
          <div class="legend-bar reset-summary"><div class="legend">${summary}</div></div>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>${t("history.th.date")}</th>
                  <th>${t("quota.th.plan")}</th>
                  <th class="num">${t("resets.th.weekly")}</th>
                  <th class="num">${t("resets.th.session")}</th>
                  <th class="num">${t("resets.th.daysLeft")}</th>
                  <th>${t("resets.th.evidence")}</th>
                </tr>
              </thead>
              <tbody>${rows || `<tr><td colspan="6">${t("resets.empty")}</td></tr>`}</tbody>
            </table>
          </div>
          <div class="row-meta"><span>${t("resets.note")}</span></div>
        </div>
      </section>
    `;
  }

  /** Vendor promotions and reference-model changes that affect how the snapshots compare. */
  function renderPlanEvents() {
    const data = STATE.data;
    const planById = new Map(data.plans.map((p) => [p.id, p]));
    const source = (url) => `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${t("events.source")}</a>`;
    const promotions = (data.promotions || []).map((x) => ({
      planId: x.planId,
      sort: x.startDate,
      dates: `${I18N.date(x.startDate)} – ${I18N.date(x.endDate)}`,
      title: t("events.promo", { factor: mult(x.multiplier, 0) }),
      effect: t("events.promoEffect") + (x.resetRedeemBy ? ` ${t("events.promoReset", { date: I18N.date(x.resetRedeemBy) })}` : ""),
      url: x.sourceUrl,
    }));
    const changes = (data.referenceChanges || []).map((x) => ({
      planId: x.planId,
      sort: x.date,
      dates: I18N.date(x.date),
      title: t("events.model", { from: esc(x.from), to: esc(x.to) }),
      effect: t("events.modelEffect", { from: esc(x.from), to: esc(x.to), released: I18N.date(x.releasedOn) }),
      url: x.sourceUrl,
    }));
    const rows = [...promotions, ...changes]
      .filter((x) => planById.has(x.planId))
      .sort((a, b) => b.sort.localeCompare(a.sort))
      .map((x) => `
          <tr>
            <td style="font-family:var(--font-mono)">${esc(x.dates)}</td>
            <td>${planCell(planById.get(x.planId))}</td>
            <td class="cell-event">${x.title}</td>
            <td class="cell-prose">${x.effect} ${source(x.url)}</td>
          </tr>`)
      .join("");
    if (!rows) return "";
    return `
      <section class="chart-section">
        <div class="section-label"><h2>${t("events.title")}</h2></div>
        <div class="surface-card">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>${t("history.th.date")}</th>
                  <th>${t("quota.th.plan")}</th>
                  <th>${t("events.th.event")}</th>
                  <th>${t("events.th.effect")}</th>
                </tr>
              </thead>
              <tbody>${rows}</tbody>
            </table>
          </div>
        </div>
      </section>
    `;
  }

  /** Optimizer view lives in optimizer-view.js; app.js only hands over data, state and shared helpers. */
  function renderOptimizerTab(container) {
    const view = window.CPTOptimizerView;
    if (!view || !window.CPTOptimizer || !STATE.data || !STATE.data.optimizer) {
      container.innerHTML = `<p class="empty-note">${esc(t("optimizer.unavailable"))}</p>`;
      return;
    }
    view.render(container, {
      data: STATE.data,
      helpers: { planLabel, priceText, colorVar, confidenceLabel },
    });
  }

  function renderHistoryTab(container) {
    const hist = STATE.history || [];

    const histRows = hist
      .slice()
      .reverse()
      .map((snap) => {
        const cols = LEDGER_PLAN_IDS.map((pid) => {
          const sp = snap.plans?.[pid];
          if (!sp) return `<td class="num">—</td>`;
          return `<td class="num">${t("history.cell", { tasks: num(sp.weeklyTasks, 1), usd: usd(sp.weeklyApiUsd, 0) })}</td>`;
        }).join("");
        return `
          <tr>
            <td style="font-family:var(--font-mono)">${esc(I18N.date(snap.date))}</td>
            <td>${esc(snap.benchmark)}</td>
            ${cols}
          </tr>
        `;
      })
      .join("");

    const planById = new Map((STATE.data ? STATE.data.plans : []).map((p) => [p.id, p]));
    const ledgerHeads = LEDGER_PLAN_IDS.map((pid) => {
      const p = planById.get(pid);
      const label = p ? `<span class="th-plan">${esc(planName(p))}<span class="th-tier">${esc(p.tierLabel)}</span></span>` : esc(pid);
      return `<th class="num">${label}</th>`;
    }).join("");

    const data = STATE.data;
    const example = data.plans.find((p) => p.id === "claude") || data.plans[0];
    const week = example.metrics.observed.weeklyApiUsd;
    const benchmark = example.benchmarkModel;
    const attempts = week / benchmark.costPerTaskUsd;
    const steps = ["quotaRatio", "apiValue", "taskValue", "weighted", "efficiency", "modelValue", "resets"];
    const caveats = [
      "method.caveat.subjective",
      "method.caveat.local",
      "method.caveat.models",
      "method.caveat.cache",
      "method.caveat.harness",
      "method.caveat.prices",
      "method.privacy",
    ]
      .map((key) => `<li>${t(key)}</li>`)
      .join("");

    container.innerHTML = `
      ${renderTrend(hist)}

      <section class="chart-section">
        <div class="section-label">
          <h2>${t("history.section.ledger")}</h2>
          <span class="section-sub">${t("history.section.ledgerSub")}</span>
        </div>
        <div class="surface-card">
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>${t("history.th.date")}</th>
                  <th>${t("history.th.benchmark")}</th>
                  ${ledgerHeads}
                </tr>
              </thead>
              <tbody>${histRows}</tbody>
            </table>
          </div>
        </div>
      </section>

      ${renderResetLedger()}

      ${renderPlanEvents()}

      <div class="meth-grid">
        <div class="meth-card">
          <h3>${t("method.title")}</h3>
          <ol class="method-steps">
            ${steps.map((key) => `<li><strong>${t(`method.${key}Label`)}</strong>${t(`method.${key}`, { weeks: num(data.weeksPerMonth, 2) })}</li>`).join("")}
          </ol>
          <div class="method-example">
            <strong>${t("method.example", { plan: planText(example) })}</strong>
            <div>${t("method.exampleAttempts", { week: usd(week, 2), cost: usd(benchmark.costPerTaskUsd, 4), attempts: num(attempts, 3) })}</div>
            <div>${t("method.exampleWeighted", { attempts: num(attempts, 3), score: pct(benchmark.scorePct, 2), weighted: num(attempts * benchmark.score, 2) })}</div>
          </div>
        </div>
        <div class="meth-card">
          <h3>${t("method.caveatsTitle")}</h3>
          <ul>${caveats}</ul>
        </div>
      </div>
    `;

    // Wire trend metric selector if present
    container.querySelectorAll("[data-trend]").forEach((btn) => {
      btn.addEventListener("click", () => {
        STATE.trendMetric = btn.getAttribute("data-trend");
        renderHistoryTab(container);
        container.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
      });
    });
  }

  // -------------------------------------------------------------------------
  // Navigation, Language, Controls & Bootstrap
  // -------------------------------------------------------------------------
  function renderActiveTab() {
    const controlsBar = document.getElementById("global-controls");
    const showControls = STATE.tab === "tasks" || STATE.tab === "api";
    controlsBar.hidden = !showControls;
    document.getElementById("cache-group").hidden = STATE.tab !== "api";
    if (showControls) {
      document.getElementById("comparison-title").innerHTML =
        STATE.tab === "tasks" ? t("tasks.section.capacity") : t("api.section.value");
      document.getElementById("comparison-note").innerHTML =
        STATE.tab === "tasks" ? t("legend.blockTasks") : t("legend.blockApi");
      renderResetNote();
      renderPromoNote();
    }

    VALID_TABS.forEach((tab) => {
      const btn = document.getElementById(`tab-${tab}`);
      const panel = document.getElementById(`panel-${tab}`);
      const active = tab === STATE.tab;
      btn.setAttribute("aria-selected", active ? "true" : "false");
      btn.tabIndex = active ? 0 : -1;
      panel.hidden = !active;
    });

    if (!STATE.data) return;
    const currentPanel = document.getElementById(`panel-${STATE.tab}`);
    const expanded = new Set([...currentPanel.querySelectorAll("details[open]")].map((row) => row.dataset.plan));
    if (STATE.tab === "tasks") renderTasksTab(currentPanel);
    else if (STATE.tab === "api") renderApiTab(currentPanel);
    else if (STATE.tab === "quota") renderQuotaTab(currentPanel);
    else if (STATE.tab === "benchmarks") renderBenchmarksTab(currentPanel);
    else if (STATE.tab === "history") renderHistoryTab(currentPanel);
    else if (STATE.tab === "optimizer") renderOptimizerTab(currentPanel);
    currentPanel.querySelectorAll("details[data-plan]").forEach((row) => {
      row.open = expanded.has(row.dataset.plan);
    });
  }

  /** Under the controls: official Codex resets per plan with their dates, and whether values count them. */
  function renderResetNote() {
    const note = document.getElementById("reset-note");
    const resets = STATE.data && STATE.data.officialResets;
    note.hidden = !(resets && Array.isArray(resets.plans));
    if (note.hidden) return;
    const planById = new Map(STATE.data.plans.map((p) => [p.id, p]));
    const items = resets.plans
      .map((s) => {
        const p = planById.get(s.planId);
        const dates = (resets.events || []).filter((e) => e.planId === s.planId).map((e) => I18N.date(e.date));
        const what = dates.length ? `${resetCount(dates.length)} · ${esc(dates.join(" · "))}` : t("resetNote.none");
        const who = p ? `${planDot(p)}<strong>${planText(p)}</strong>` : esc(s.planId);
        return `<span class="legend-item">${who}<span>${what}</span></span>`;
      })
      .join("");
    const status =
      STATE.resets === "include" ? t("resetNote.included", { weeks: num(trackedWeeks(), 1) }) : t("resetNote.excluded");
    note.innerHTML = `<span>${t("resetNote.lead", { date: I18N.date(resets.trackedSince) })}</span>${items}<span>${status}</span>`;
  }

  /** Under the controls: vendor promotions running now, which the values leave out. */
  function renderPromoNote() {
    const note = document.getElementById("promo-note");
    const items = ((STATE.data && STATE.data.plans) || []).flatMap((p) =>
      promotionsOf(p.id)
        .filter((x) => isRunning(x))
        .map((x) => `<span class="legend-item">${planDot(p)}<strong>${planText(p)}</strong><span>${t("promoNote.item", {
          factor: mult(x.multiplier, 0), start: I18N.date(x.startDate), end: I18N.date(x.endDate),
        })}</span></span>`));
    note.hidden = !items.length;
    note.innerHTML = items.length ? `<span>${t("promoNote.lead")}</span>${items.join("")}<span>${t("promoNote.status")}</span>` : "";
  }

  function setTab(tab, pushHash) {
    if (!VALID_TABS.includes(tab)) tab = "tasks";
    STATE.tab = tab;
    if (pushHash) {
      try {
        history.replaceState(null, "", `${window.location.pathname}${window.location.search}#${tab}`);
      } catch (e) {
        // file:// pages may refuse history updates; the tab still switches.
      }
    }
    renderActiveTab();
  }

  /** Header date, plan key and footer source line: loading, missing, or the snapshot date. */
  function renderChrome() {
    renderPlanKey();
    const meta = document.getElementById("meta-updated");
    const footer = document.getElementById("footer-source");
    if (!STATE.data) {
      meta.innerHTML = STATE.loadState === "missing" ? t("header.dataNotFound") : t("header.loading");
      footer.innerHTML = t("footer.sourceDefault");
      return;
    }
    const day = I18N.date((STATE.data.generatedAt || "").slice(0, 10));
    meta.innerHTML = t("header.updated", { date: day });
    footer.innerHTML = t("footer.source", {
      date: day,
      provider: STATE.data.benchmark.provider,
      benchmark: STATE.data.benchmark.name,
    });
  }

  function syncThemeButton() {
    const btn = document.getElementById("theme-toggle");
    const isDark = document.documentElement.getAttribute("data-theme") === "dark";
    btn.setAttribute("aria-pressed", isDark);
    btn.title = isDark ? t("theme.light") : t("theme.dark");
  }

  function syncLangButtons() {
    document.querySelectorAll("[data-lang]").forEach((btn) => {
      const active = btn.getAttribute("data-lang") === I18N.lang;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  async function loadData() {
    let latest = null;
    let hist = null;
    const preferInline =
      window.location.protocol === "file:" ||
      window.location.hostname === "t3-page.localhost";
    if (!preferInline) {
      try {
        const [r1, r2] = await Promise.all([
          fetch("./data/latest.json", { cache: "no-store" }),
          fetch("./data/history.json", { cache: "no-store" }),
        ]);
        if (r1.ok) latest = await r1.json();
        if (r2.ok) hist = await r2.json();
      } catch (e) {
        // Fall back to ./data/latest.js when fetch is unavailable
      }
    }
    // Never mix an old cached benchmark or history with a newer snapshot.
    const current = (snapshot) => snapshot?.benchmark?.id === "aa-coding-agent-index" && Array.isArray(snapshot.plans) &&
      snapshot.plans.every((p) => p.benchmarkModel?.slug?.includes("/") &&
        (p.modelValue?.models || []).every((m) => !m.benchmark || m.benchmark.slug.includes("/")));
    if (!current(latest)) {
      latest = current(window.__CODING_PLAN_DATA__) ? window.__CODING_PLAN_DATA__ : null;
      hist = null;
    }
    if (!latest) {
      STATE.loadState = "missing";
      renderChrome();
      return;
    }
    STATE.data = latest;
    const matching = (rows) => Array.isArray(rows) ? rows.filter((h) =>
      h.benchmarkId === latest.benchmark.id && h.benchmarkFetchedAt === latest.benchmark.fetchedAt) : [];
    STATE.history = matching(hist);
    if (!STATE.history.length) STATE.history = matching(window.__CODING_PLAN_HISTORY__);
    STATE.loadState = "ready";
    renderChrome();
    renderActiveTab();
  }

  function init() {
    // Language: translate static markup, then re-render everything on change.
    I18N.applyStatic();
    syncLangButtons();
    renderChrome();
    document.querySelectorAll("[data-lang]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const lang = btn.getAttribute("data-lang");
        if (lang !== I18N.lang) I18N.setLang(lang);
      });
    });
    I18N.onChange(() => {
      syncLangButtons();
      syncThemeButton();
      renderChrome();
      renderActiveTab();
    });

    // Tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => setTab(btn.getAttribute("data-tab"), true));
    });

    document.querySelector(".tabs").addEventListener("keydown", (event) => {
      const i = VALID_TABS.indexOf(STATE.tab);
      const n = VALID_TABS.length;
      const next = { ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n, Home: 0, End: n - 1 }[event.key];
      if (next == null) return;
      event.preventDefault();
      setTab(VALID_TABS[next], true);
      document.getElementById(`tab-${STATE.tab}`).focus();
    });

    // Segmented controls
    document.querySelectorAll(".seg-control[data-control]").forEach((grp) => {
      const key = grp.getAttribute("data-control");
      grp.querySelectorAll(".seg-opt").forEach((opt) => {
        opt.setAttribute("aria-pressed", opt.dataset.value === STATE[key]);
        opt.addEventListener("click", () => {
          STATE[key] = opt.getAttribute("data-value");
          grp.querySelectorAll(".seg-opt").forEach((o) => {
            o.classList.toggle("active", o === opt);
            o.setAttribute("aria-pressed", o === opt);
          });
          renderActiveTab();
        });
      });
    });

    // Theme toggle
    syncThemeButton();
    document.getElementById("theme-toggle").addEventListener("click", () => {
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      try {
        localStorage.setItem("cpt-theme", next);
      } catch (e) {
        // Storage blocked; the theme still applies for this page view.
      }
      syncThemeButton();
    });

    // Deep-link hash
    // The optimizer keeps its shareable settings after "?" (#optimizer?b=50&…); only the part before it names the tab.
    const hashTabOf = () => (window.location.hash || "").replace(/^#/, "").split("?")[0];
    const hashTab = hashTabOf();
    if (VALID_TABS.includes(hashTab)) STATE.tab = hashTab;
    window.addEventListener("hashchange", () => {
      const h = hashTabOf();
      if (VALID_TABS.includes(h) && h !== STATE.tab) setTab(h, false);
      else if (h === "optimizer" && window.CPTOptimizerView) window.CPTOptimizerView.reload();
    });

    loadData();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
