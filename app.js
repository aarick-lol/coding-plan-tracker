/* Aarick's Coding Plan Value Index — client renderer (zero dependencies, static-host & file:// ready).
   All user-visible copy comes from i18n/<lang>.js through window.CPTi18n (English by default). */

(function () {
  "use strict";

  const I18N = window.CPTi18n;
  const { t, esc, num, int, usd, pct, mult } = I18N;

  const STATE = {
    tab: "tasks",
    billing: "monthly", // "monthly" | "annual"
    cacheMode: "observed", // "observed" | "matched5m"
    trendMetric: "weeklyTasks",
    loadState: "loading", // "loading" | "ready" | "missing"
    data: null,
    history: [],
  };

  const VALID_TABS = ["tasks", "api", "quota", "benchmarks", "history"];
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

  function getPlanMetrics(plan) {
    if (STATE.cacheMode === "matched5m" && plan.metrics && plan.metrics.matched5m) {
      return plan.metrics.matched5m;
    }
    return plan.metrics.observed;
  }

  function getEffectivePrice(plan) {
    const monthly = plan.pricing.monthlyUsd;
    const annual = plan.pricing.annualUsd;
    if (STATE.billing === "annual" && annual) {
      return {
        price: annual,
        label: t("price.annualLabel", { annual: priceText(annual), monthly: priceText(monthly) }),
        shortLabel: t("price.annualShort", { annual: priceText(annual) }),
        tierBadge: plan.tierLabel,
      };
    }
    return {
      price: monthly,
      label: annual
        ? t("price.monthlyWithAnnual", { monthly: priceText(monthly), annual: priceText(annual) })
        : t("price.monthly", { monthly: priceText(monthly) }),
      shortLabel: t("price.monthly", { monthly: priceText(monthly) }),
      tierBadge: plan.tierLabel,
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

  /** One block per full 5h window inside the weekly quota, plus a partial block for the remainder. */
  function windowSegments(windows, color, label) {
    const full = Math.floor(windows);
    const rem = windows - full;
    const fullBlocks = rem >= 0.85 ? full + 1 : full;
    const showRem = rem >= 0.08 && rem < 0.85;
    let segs = "";
    for (let i = 0; i < fullBlocks; i++) {
      segs += `<div class="seg" style="flex:1;background:${color}">${label}</div>`;
    }
    if (showRem) {
      segs += `<div class="seg partial" style="flex:${rem.toFixed(3)};background:${color}"></div>`;
    }
    return segs;
  }

  function gridLines(marks, max) {
    return marks.map((g) => `<div class="gridline" style="left:${((g / max) * 100).toFixed(2)}%"></div>`).join("");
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
    const colorByModel = {};
    data.plans.forEach((p) => {
      if (!colorByModel[p.flagshipModel]) colorByModel[p.flagshipModel] = p.colorVar;
    });
    return `
      <div class="rates-strip">
        ${data.flagshipModels
          .map((fm) => {
            const bm = fm.benchmark || {};
            const c = colorVar(colorByModel[fm.id] || "chart-1");
            return `
              <div class="rate-pill">
                <div class="rate-head">
                  <span class="dot" style="background:${c}"></span>
                  ${esc(fm.displayName)}
                  <span style="font-weight:400;color:var(--muted-foreground)">(${esc(fm.effort)})</span>
                </div>
                <div class="rate-nums">
                  ${formatApiRatesLine(fm.officialPricingPerM)}<br/>
                  ${t("rates.fc2", {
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
  // Tab 1: Task Value (FrontierCode 2.0)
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
    const scaleMax = Math.max(22, Math.ceil((maxWk * 1.15) / 2) * 2);
    const gridStep = scaleMax <= 30 ? 5 : 10;
    const gridMarks = [];
    for (let v = gridStep; v < scaleMax; v += gridStep) gridMarks.push(v);

    const maxRoiVal = Math.max(
      ...rows.map((r) =>
        Math.max(r.tPerDollar, STATE.billing === "monthly" && r.m.tasksPerDollarAnnual ? r.m.tasksPerDollarAnnual : 0)
      )
    );
    const roiMax = niceCeiling(maxRoiVal * 1.12, 0.5);
    const roiTicks = [];
    for (let v = 0; v <= Math.floor(roiMax); v++) roiTicks.push(v);

    const cardsHtml = rows
      .map(({ p, m, eff, effCostTask }) => {
        const wPct = Math.min(100, (m.weeklyTasks / scaleMax) * 100);
        const wins = p.quota.weeklyTo5hRatio;
        const color = colorVar(p.colorVar);
        const badgeParams = { n: num(m.weeklyTasks, 1), windows: mult(wins, 1), windowsNum: num(wins, 1) };
        const badge = wPct < 74 ? t("tasks.badgeLong", badgeParams) : t("tasks.badgeShort", badgeParams);

        return `
          <div class="row-card">
            <div class="row-top">
              <div class="name-wrap">
                <span class="dot" style="background:${color}"></span>
                <span class="sub-name">${esc(p.name)}</span>
                <span class="sub-tag">${esc(eff.tierBadge)} · ${esc(p.flagshipDisplayName)} (${esc(p.flagshipEffort)})</span>
              </div>
              <div class="metric-wrap">
                <span class="metric-main">${t("tasks.metric", { n: num(m.weeklyTasks, 1) })}</span>
                <span class="api-pill">${t("tasks.apiPill", { usd: usd(m.weeklyApiUsd, 0) })}</span>
              </div>
            </div>
            <div class="bar-track">
              <div class="gridlines">${gridLines(gridMarks, scaleMax)}</div>
              <div class="seg-bar" style="width:${wPct.toFixed(2)}%">${windowSegments(wins, color, num(m.full5hTasks, 1))}</div>
              <div class="end-badge" style="left:${wPct.toFixed(2)}%">${badge}</div>
            </div>
            <div class="row-meta">
              <span>${t("tasks.rowMeta", {
                h5: num(m.full5hTasks, 1),
                h5usd: usd(m.full5hApiUsd, 0),
                solved: num(m.expectedSolvedWeekly, 1),
                mo: int(m.monthlyTasks),
                mousd: usd(m.monthlyApiUsd, 0),
              })}</span>
              <span>${t("tasks.priceMeta", { price: eff.shortLabel, cost: usd(effCostTask, 2) })}</span>
            </div>
          </div>
        `;
      })
      .join("");

    const roiRowsHtml = rows
      .map(({ p, m, tPerDollar, effCostTask }) => {
        const fillPct = Math.min(100, (tPerDollar / roiMax) * 100);
        let extra = "";
        let note = t("common.perTask", { cost: usd(effCostTask, 2) });
        if (STATE.billing === "monthly" && m.tasksPerDollarAnnual) {
          const aPct = Math.min(100 - fillPct, ((m.tasksPerDollarAnnual - tPerDollar) / roiMax) * 100);
          extra += `<div class="roi-annual" style="left:${fillPct.toFixed(2)}%;width:${aPct.toFixed(2)}%;background:${colorVar(p.colorVar)}"></div>`;
          note = t("common.annualNote", { n: num(m.tasksPerDollarAnnual, 1) });
        }
        return `
          <div class="roi-row">
            <div class="roi-name"><span class="dot" style="background:${colorVar(p.colorVar)}"></span>${esc(p.name)}</div>
            <div class="roi-track">
              <div class="gridlines">${gridLines(roiTicks.filter((v) => v > 0), roiMax)}</div>
              <div class="roi-fill" style="width:${fillPct.toFixed(2)}%;background:${colorVar(p.colorVar)}"></div>
              ${extra}
            </div>
            <div class="roi-val">${t("unit.perDollar", { n: num(tPerDollar, 2) })} <span>(${note})</span></div>
          </div>
        `;
      })
      .join("");

    container.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">${t("tasks.kpi.capacity")}</span>
          <div class="kpi-value"><span class="dot" style="background:${colorVar(topCap.p.colorVar)}"></span>${t("tasks.kpi.tasksValue", { n: num(topCap.m.weeklyTasks, 1) })}</div>
          <span class="kpi-sub">${t("tasks.kpi.capacitySub", {
            plan: topCap.p.name,
            usd: usd(topCap.m.weeklyApiUsd, 0),
            solved: num(topCap.m.expectedSolvedWeekly, 1),
          })}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">${t("tasks.kpi.efficiency")}</span>
          <div class="kpi-value"><span class="dot" style="background:${colorVar(topEff.p.colorVar)}"></span>${t("tasks.kpi.efficiencyValue", { n: num(topEff.tPerDollar, 2) })}</div>
          <span class="kpi-sub">${t("tasks.kpi.efficiencySub", {
            plan: topEff.p.name,
            price: topEff.eff.shortLabel,
            cost: usd(topEff.effCostTask, 2),
          })}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">${t("tasks.kpi.burst")}</span>
          <div class="kpi-value"><span class="dot" style="background:${colorVar(topBurst.p.colorVar)}"></span>${t("tasks.kpi.tasksValue", { n: num(topBurst.m.full5hTasks, 1) })}</div>
          <span class="kpi-sub">${t("tasks.kpi.burstSub", { plan: topBurst.p.name, usd: usd(topBurst.m.full5hApiUsd, 0) })}</span>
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

      <div class="section-label">
        <span>${t("tasks.section.capacity")}</span>
        <span class="section-sub">${t("tasks.section.capacitySub", { max: int(scaleMax), weeks: num(data.weeksPerMonth, 2) })}</span>
      </div>
      <div class="plan-list">${cardsHtml}</div>
      <div class="scale-axis">${axisTicks([0, ...gridMarks], scaleMax, (v) => (v === 0 ? "0" : t("unit.tasksTick", { n: int(v) })))}</div>

      <div class="section-label">
        <span>${t("tasks.section.roi")}</span>
        <span class="section-sub">${STATE.billing === "monthly" ? t("tasks.section.roiSubMonthly") : t("tasks.section.roiSubAnnual")}</span>
      </div>
      <div class="roi-card">
        <div style="display:flex;flex-direction:column;gap:9px;">${roiRowsHtml}</div>
        <div class="roi-axis">${axisTicks(roiTicks, roiMax, (v) => (v === 0 ? "0" : t("unit.perDollar", { n: int(v) })))}</div>
      </div>

      ${renderFlagshipStrip(data)}

      <div class="legend-bar">
        <div class="legend">
          <span class="legend-item"><span class="swatch" style="background:var(--chart-3)"></span>${t("legend.block")}</span>
          <span class="legend-item"><span class="swatch-annual"></span>${t("legend.annual")}</span>
        </div>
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
    const scaleMax = Math.max(260, niceCeiling(maxUsd * 1.08, 20));
    const gridMarks = [];
    for (let v = 50; v < scaleMax; v += 50) gridMarks.push(v);

    const maxMultVal = Math.max(
      ...rows.map((r) =>
        Math.max(r.multiplier, STATE.billing === "monthly" && r.m.apiMultiplierAnnual ? r.m.apiMultiplierAnnual : 0)
      )
    );
    const multMax = Math.max(60, niceCeiling(maxMultVal * 1.1, 10));
    const multTicks = [];
    for (let v = 0; v <= multMax; v += 10) multTicks.push(v);

    const cardsHtml = rows
      .map(({ p, m, eff }) => {
        const wPct = Math.min(100, (m.weeklyApiUsd / scaleMax) * 100);
        const wins = p.quota.weeklyTo5hRatio;
        const color = colorVar(p.colorVar);
        const outside =
          wPct < 78
            ? `<div class="end-badge" style="left:${wPct.toFixed(2)}%">${t("api.badge", {
                usd: usd(m.weeklyApiUsd, 0),
                windows: mult(wins, 1),
                windowsNum: num(wins, 1),
              })}</div>`
            : "";

        return `
          <div class="row-card">
            <div class="row-top">
              <div class="name-wrap">
                <span class="dot" style="background:${color}"></span>
                <span class="sub-name">${esc(p.name)}</span>
                <span class="sub-tag">${esc(eff.tierBadge)} · ${esc(p.flagshipDisplayName)}</span>
              </div>
              <div class="metric-wrap">
                <span class="metric-main">${t("api.metric", { usd: usd(m.weeklyApiUsd, 0) })}</span>
                <span class="api-pill">${t("api.pill", { usd: usd(m.monthlyApiUsd, 0) })}</span>
              </div>
            </div>
            <div class="bar-track">
              <div class="gridlines">${gridLines(gridMarks, scaleMax)}</div>
              <div class="seg-bar" style="width:${wPct.toFixed(2)}%">${windowSegments(wins, color, usd(m.full5hApiUsd, 0))}</div>
              ${outside}
            </div>
            <div class="row-meta">
              <span>${t("api.rowMeta", {
                h5usd: usd(m.full5hApiUsd, 0),
                pctUsd: usd(m.usdPer1PctWeekly, 2),
                inTok: fmtTokens(p.tokens.weeklyInputTokens),
                outTok: fmtTokens(p.tokens.weeklyOutputTokens),
              })}</span>
              <span>${eff.label}</span>
            </div>
          </div>
        `;
      })
      .join("");

    const roiRowsHtml = rows
      .map(({ p, m, eff, multiplier }) => {
        const fillPct = Math.min(100, (multiplier / multMax) * 100);
        let extra = "";
        let note = eff.shortLabel;
        if (STATE.billing === "monthly" && m.apiMultiplierAnnual) {
          const aPct = Math.min(100 - fillPct, ((m.apiMultiplierAnnual - multiplier) / multMax) * 100);
          extra += `<div class="roi-annual" style="left:${fillPct.toFixed(2)}%;width:${aPct.toFixed(2)}%;background:${colorVar(p.colorVar)}"></div>`;
          note = t("common.annualNote", { n: mult(m.apiMultiplierAnnual, 0) });
        }
        return `
          <div class="roi-row">
            <div class="roi-name"><span class="dot" style="background:${colorVar(p.colorVar)}"></span>${esc(p.name)}</div>
            <div class="roi-track">
              <div class="gridlines">${gridLines(multTicks.filter((v) => v > 0 && v < multMax), multMax)}</div>
              <div class="roi-fill" style="width:${fillPct.toFixed(2)}%;background:${colorVar(p.colorVar)}"></div>
              ${extra}
            </div>
            <div class="roi-val">~${mult(multiplier, 0)} <span>(${note})</span></div>
          </div>
        `;
      })
      .join("");

    const tableRows = rows
      .map(
        ({ p, m, eff, multiplier }) => `
        <tr>
          <td><span class="dot" style="background:${colorVar(p.colorVar)};margin-right:6px"></span><strong>${esc(p.name)}</strong> <span style="color:var(--muted-foreground)">(${esc(eff.tierBadge)})</span></td>
          <td>${esc(p.flagshipDisplayName)}</td>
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

    container.innerHTML = `
      <div class="section-label">
        <span>${t("api.section.value")}</span>
        <span class="section-sub">${t("api.section.valueSub", { max: usd(scaleMax, 0), weeks: num(data.weeksPerMonth, 2) })}</span>
      </div>
      <div class="plan-list">${cardsHtml}</div>
      <div class="scale-axis">${axisTicks([0, ...gridMarks], scaleMax, (v) => usd(v, 0))}</div>

      <div class="section-label">
        <span>${t("api.section.mult")}</span>
        <span class="section-sub">${t("api.section.multSub")}</span>
      </div>
      <div class="roi-card">
        <div style="display:flex;flex-direction:column;gap:9px;">${roiRowsHtml}</div>
        <div class="roi-axis">${axisTicks(multTicks, multMax, (v) => mult(v, 0), true)}</div>
      </div>

      <div class="surface-card">
        <div class="section-label" style="padding:0">
          <span>${t("api.section.table")}</span>
          <span class="section-sub">${t("api.section.tableSub", { mode: cacheMode })}</span>
        </div>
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
    `;
  }

  // -------------------------------------------------------------------------
  // Tab 3: Quota Structure (5h vs Weekly)
  // -------------------------------------------------------------------------
  function renderQuotaTab(container) {
    const data = STATE.data;
    const ordered = [...data.plans].sort((a, b) => b.quota.weeklyTo5hRatio - a.quota.weeklyTo5hRatio);
    const maxBlocks = 7;
    const gapPx = 5;

    function posExpr(val) {
      const clamped = Math.max(0, Math.min(maxBlocks, val));
      const fullGaps = Math.min(maxBlocks - 1, Math.floor(clamped));
      const frac = clamped / maxBlocks;
      return `calc((100% - ${(maxBlocks - 1) * gapPx}px) * ${frac.toFixed(6)} + ${fullGaps * gapPx}px)`;
    }

    const cardsHtml = ordered
      .map((p) => {
        const val = p.quota.weeklyTo5hRatio;
        const [lo, hi] = p.quota.ratioRange || [val - 0.15, val + 0.15];
        let cells = "";
        for (let i = 0; i < maxBlocks; i++) {
          const frac = Math.max(0, Math.min(1, val - i));
          cells += `
            <div class="q-cell ${frac >= 0.55 ? "filled" : ""}">
              ${frac > 0 ? `<div class="q-fill" style="width:${(frac * 100).toFixed(1)}%;background:${colorVar(p.colorVar)}"></div>` : ""}
              <span class="q-num">${int(i + 1)}</span>
            </div>
          `;
        }
        const loX = posExpr(lo);
        const hiX = posExpr(hi);
        const midX = posExpr(val);
        const samp = p.sample || {};
        const sampleParams = {
          confidence: confidenceLabel(samp.confidence),
          windows: int(samp.ratioWindows || 0),
          points: int(samp.ratioPoints || 0),
          span: samp.dateSpan || "",
        };
        const sampleDesc = samp.dateSpan ? t("quota.sampleSpan", sampleParams) : t("quota.sample", sampleParams);

        return `
          <div class="row-card">
            <div class="row-top">
              <div class="name-wrap">
                <span class="dot" style="background:${colorVar(p.colorVar)}"></span>
                <span class="sub-name">${esc(p.name)}</span>
                <span class="sub-tag">${esc(p.tierLabel)}</span>
              </div>
              <div class="metric-wrap">
                <span class="metric-main">${t("quota.metric", { ratio: mult(val, 2), ratioNum: num(val, 2) })}</span>
                <span class="api-pill">${t("quota.pill", { pct: pct(p.quota.pctWeeklyPerFull5h, 1) })}</span>
              </div>
            </div>
            <div class="quota-blocks">${cells}</div>
            <div class="whisker-track">
              <div class="range-line" style="left:${loX};width:calc(${hiX} - ${loX})"></div>
              <div class="range-cap" style="left:${loX}"></div>
              <div class="range-cap" style="left:${hiX}"></div>
              <div class="range-mid" style="left:${midX};background:${colorVar(p.colorVar)}"></div>
            </div>
            <div class="row-meta">
              <span>${sampleDesc}</span>
              <span>${t("quota.range", { lo: mult(lo, 2), hi: mult(hi, 2) })}</span>
            </div>
          </div>
        `;
      })
      .join("");

    const cadenceRows = ordered
      .map((p) => {
        const val = p.quota.weeklyTo5hRatio;
        const [lo, hi] = p.quota.ratioRange || [val, val];
        const pacing = val >= 6.0 ? t("quota.pacingDaily") : t("quota.pacingWeekly", { n: int(val) });
        return `
          <tr>
            <td><span class="dot" style="background:${colorVar(p.colorVar)};margin-right:6px"></span><strong>${esc(p.name)}</strong></td>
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
      loosest: loosest.name,
      looseRatio: mult(loosest.quota.weeklyTo5hRatio, 2),
      tightest: tightest.name,
      tightRatio: mult(tightest.quota.weeklyTo5hRatio, 2),
    });

    container.innerHTML = `
      <div class="section-label">
        <span>${t("quota.section.blocks")}</span>
        <span class="section-sub">${t("quota.section.blocksSub")}</span>
      </div>
      <div class="plan-list">${cardsHtml}</div>

      <div class="legend-bar">
        <div class="legend">
          <span class="legend-item"><span class="swatch" style="background:var(--chart-1)"></span>${t("quota.legend.capacity")}</span>
          <span class="legend-item"><span class="swatch-range"></span>${t("quota.legend.range")}</span>
        </div>
        <span>${summary}</span>
      </div>

      <div class="surface-card">
        <div class="section-label" style="padding:0">
          <span>${t("quota.section.table")}</span>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>${t("quota.th.plan")}</th>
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
    `;
  }

  // -------------------------------------------------------------------------
  // Tab 4: Model Benchmarks (FrontierCode-AA 2.0)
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
    const W = 860, H = 310;
    const pad = { l: 52, r: 28, t: 22, b: 42 };
    const pw = W - pad.l - pad.r;
    const ph = H - pad.t - pad.b;

    const minCost = 1.0, maxCost = 55.0;
    const minScore = 36, maxScore = 52;
    const xPos = (c) =>
      pad.l + ((Math.log10(Math.max(minCost, c)) - Math.log10(minCost)) / (Math.log10(maxCost) - Math.log10(minCost))) * pw;
    const yPos = (s) => pad.t + (1 - (s - minScore) / (maxScore - minScore)) * ph;

    const xTicks = [1, 2, 5, 10, 20, 50];
    const yTicks = [38, 42, 46, 50];

    const gridSvg = [
      ...xTicks.map((tick) => {
        const x = xPos(tick);
        return `
          <line x1="${x.toFixed(1)}" y1="${pad.t}" x2="${x.toFixed(1)}" y2="${H - pad.b}" stroke="var(--border)" stroke-dasharray="3 3" />
          <text x="${x.toFixed(1)}" y="${H - pad.b + 18}" text-anchor="middle" fill="var(--muted-foreground)" font-size="11" font-family="var(--font-mono)">${usd(tick, 0)}</text>
        `;
      }),
      ...yTicks.map((tick) => {
        const y = yPos(tick);
        return `
          <line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${W - pad.r}" y2="${y.toFixed(1)}" stroke="var(--border)" stroke-dasharray="3 3" />
          <text x="${pad.l - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--muted-foreground)" font-size="11" font-family="var(--font-mono)">${pct(tick, 0)}</text>
        `;
      }),
    ].join("");

    // Label placement tweaks to avoid collisions
    const labelOffsets = {
      "gpt-6-3-astra": [10, 4, "start"],
      "gpt-6-2-astra-xhigh": [-10, -8, "end"],
      "claude-fable-5-2": [-10, 4, "end"],
      "claude-opus-5-5": [10, 4, "start"],
      "gemini-4-neon": [10, 4, "start"],
      "gpt-6-2-sol": [10, 4, "start"],
      "claude-sonnet-5-5": [10, 4, "start"],
      "gemini-4-carbon": [10, 4, "start"],
      "gemini-4-hydrogen": [10, 4, "start"],
    };

    const pointsSvg = peers
      .map((m) => {
        const x = xPos(m.costPerTaskUsd);
        const y = yPos(m.scorePct);
        const tracked = Boolean(m.isTrackedFlagship);
        const fill = tracked ? colorVar(colorBySlug[m.slug] || "chart-1") : "var(--chart-5)";
        const r = tracked ? 7 : 4.5;
        const [dx, dy, anchor] = labelOffsets[m.slug] || [9, 4, "start"];
        const short = m.name.replace(/ \(.*\)$/, "");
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
    const stackSeg = (value, label, color) => {
      const width = ((value / maxCpt) * 100).toFixed(2);
      const title = t("bench.segTitle", { label, value: usd(value, 2) });
      return `<div class="stack-seg" style="width:${width}%;background:${color}" title="${title}">${value >= 1.5 ? usd(value, 1) : ""}</div>`;
    };

    const breakdownHtml = flagships
      .map((fm) => {
        const cb = fm.benchmark.costBreakdownPerTaskUsd;
        return `
          <div class="breakdown-row">
            <div class="roi-name"><span class="dot" style="background:${colorVar(colorBySlug[fm.benchmark.slug] || "chart-1")}"></span>${esc(fm.displayName)}</div>
            <div class="stacked-track">
              ${stackSeg(cb.cacheRead, t("bench.cacheRead"), "#3b82f6")}
              ${stackSeg(cb.cacheWrite, t("bench.cacheWrite"), "#f59e0b")}
              ${stackSeg(cb.output, t("bench.output"), "#8b5cf6")}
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
            <td>${dot}${esc(m.name)}</td>
            <td class="num">${pct(m.scorePct, 1)}</td>
            <td class="num">${m.intelligenceIndex != null ? num(m.intelligenceIndex, 1) : "—"}</td>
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
      <div class="surface-card">
        <div class="section-label" style="padding:0">
          <span>${t("bench.section.scatter")}</span>
          <span class="section-sub">${t("bench.section.scatterSub", { n: int(data.benchmark.taskCount), harness: data.benchmark.harness || "Stirrup" })}</span>
        </div>
        <div class="chart-box">
          <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${t("bench.scatterAria")}">
            ${gridSvg}
            <text x="${pad.l + pw / 2}" y="${H - 4}" text-anchor="middle" fill="var(--muted-foreground)" font-size="11">${t("bench.axisX")}</text>
            ${pointsSvg}
          </svg>
        </div>
      </div>

      <div class="surface-card">
        <div class="section-label" style="padding:0">
          <span>${t("bench.section.breakdown")}</span>
          <span class="section-sub">${t("bench.section.breakdownSub")}</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:9px;">${breakdownHtml}</div>
        <div class="legend-bar" style="padding-top:4px">
          <div class="legend">
            <span class="legend-item"><span class="swatch" style="background:#3b82f6"></span>${t("bench.cacheRead")}</span>
            <span class="legend-item"><span class="swatch" style="background:#f59e0b"></span>${t("bench.cacheWrite")}</span>
            <span class="legend-item"><span class="swatch" style="background:#8b5cf6"></span>${t("bench.output")}</span>
          </div>
          <span>${tokenGap}</span>
        </div>
      </div>

      <div class="surface-card">
        <div class="section-label" style="padding:0">
          <span>${t("bench.section.table")}</span>
          <span class="section-sub">${t("bench.section.tableSub")}</span>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>${t("bench.th.model")}</th>
                <th class="num">${t("bench.th.score")}</th>
                <th class="num">${t("bench.th.intel")}</th>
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
    `;
  }

  // -------------------------------------------------------------------------
  // Tab 5: History & Methodology
  // -------------------------------------------------------------------------
  function renderTrend(hist) {
    if (hist.length < 2) {
      return `
        <div class="surface-card">
          <div class="section-label" style="padding:0">
            <span>${t("history.trackingTitle")}</span>
            <span class="section-sub">${t("history.trackingSub")}</span>
          </div>
          <p style="font-size:12.5px;color:var(--muted-foreground)">${t("history.trackingBody")}</p>
        </div>
      `;
    }

    const data = STATE.data;
    const W = 860, H = 240;
    const pad = { l: 50, r: 24, t: 18, b: 34 };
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
                `<circle cx="${pt[0].toFixed(1)}" cy="${pt[1].toFixed(1)}" r="4" fill="${c}" stroke="var(--card)" stroke-width="1.5"><title>${t("history.pointTitle", { plan: p.name, date: pt[3], value: num(pt[2], valueDigits) })}</title></circle>`
            )
            .join("")}
        `;
      })
      .join("");

    const xLabels = hist
      .map(
        (h, i) =>
          `<text x="${xAt(i).toFixed(1)}" y="${H - 10}" text-anchor="middle" fill="var(--muted-foreground)" font-size="10.5" font-family="var(--font-mono)">${esc(h.date)}</text>`
      )
      .join("");

    const yGrid = [0, 0.25, 0.5, 0.75, 1]
      .map((f) => {
        const v = yMin + f * (yMax - yMin);
        const y = yAt(v);
        return `
          <line x1="${pad.l}" y1="${y.toFixed(1)}" x2="${W - pad.r}" y2="${y.toFixed(1)}" stroke="var(--border)" stroke-dasharray="3 3" />
          <text x="${pad.l - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" fill="var(--muted-foreground)" font-size="10.5" font-family="var(--font-mono)">${num(v, metricKey === "weeklyApiUsd" ? 0 : 1)}</text>
        `;
      })
      .join("");

    return `
      <div class="surface-card">
        <div class="row-top">
          <div class="section-label" style="padding:0"><span>${t("history.trendTitle", { n: int(hist.length) })}</span></div>
          <div class="seg-control" data-trend-control>
            ${Object.entries(metricLabels)
              .map(
                ([k, lbl]) =>
                  `<button type="button" class="seg-opt ${metricKey === k ? "active" : ""}" data-trend="${k}">${lbl}</button>`
              )
              .join("")}
          </div>
        </div>
        <div class="chart-box">
          <svg viewBox="0 0 ${W} ${H}">${yGrid}${linesSvg}${xLabels}</svg>
        </div>
      </div>
    `;
  }

  /** Official (OpenAI-side) Codex usage resets: per-plan counts, then a dated table (UTC days only). */
  function renderResetLedger() {
    const resets = STATE.data && STATE.data.officialResets;
    if (!resets || !Array.isArray(resets.plans)) return "";
    const planById = new Map(STATE.data.plans.map((p) => [p.id, p]));
    const planCell = (id) => {
      const p = planById.get(id);
      if (!p) return esc(id);
      return `<span class="dot" style="background:${colorVar(p.colorVar)};margin-right:6px"></span><strong>${esc(p.name)}</strong>`;
    };
    const evidence = (e) => e.evidence === "manual" ? t("resets.evidence.manual") : t("resets.evidence.credits");

    const summary = resets.plans
      .map((s) => {
        const count = s.resets
          ? t("resets.count", { n: int(s.resets), date: I18N.date(s.lastResetDate) })
          : t("resets.countNone");
        return `<span class="legend-item">${planCell(s.planId)}<span>${count}</span></span>`;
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
            <td>${planCell(e.planId)}</td>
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
      <div class="surface-card">
        <div class="section-label" style="padding:0">
          <span>${t("resets.title")}</span>
          ${sub}
        </div>
        <div class="legend-bar"><div class="legend">${summary}</div></div>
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
    `;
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
            <td style="font-family:var(--font-mono)">${esc(snap.date)}</td>
            <td>${esc(snap.benchmark)}</td>
            ${cols}
          </tr>
        `;
      })
      .join("");

    const caveats = [
      "method.caveat.subjective",
      "method.caveat.local",
      "method.caveat.cache",
      "method.caveat.harness",
      "method.caveat.prices",
      "method.privacy",
    ]
      .map((key) => `<li>${t(key)}</li>`)
      .join("");

    container.innerHTML = `
      ${renderTrend(hist)}

      <div class="surface-card">
        <div class="section-label" style="padding:0">
          <span>${t("history.section.ledger")}</span>
          <span class="section-sub">${t("history.section.ledgerSub")}</span>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>${t("history.th.date")}</th>
                <th>${t("history.th.benchmark")}</th>
                <th class="num">Claude</th>
                <th class="num">Codex Plus</th>
                <th class="num">Codex Biz</th>
                <th class="num">Antigravity</th>
              </tr>
            </thead>
            <tbody>${histRows}</tbody>
          </table>
        </div>
      </div>

      ${renderResetLedger()}

      <div class="meth-grid">
        <div class="meth-card">
          <h3>${t("method.title")}</h3>
          <ul>
            <li><strong>${t("method.quotaRatioLabel")}</strong> ${t("method.quotaRatio")}</li>
            <li><strong>${t("method.apiValueLabel")}</strong> ${t("method.apiValue")}</li>
            <li><strong>${t("method.taskValueLabel")}</strong> ${t("method.taskValue")}</li>
          </ul>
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
      });
    });
  }

  // -------------------------------------------------------------------------
  // Navigation, Language, Controls & Bootstrap
  // -------------------------------------------------------------------------
  function renderActiveTab() {
    const controlsBar = document.getElementById("global-controls");
    const showControls = STATE.tab === "tasks" || STATE.tab === "api";
    controlsBar.classList.toggle("is-hidden", !showControls);

    VALID_TABS.forEach((tab) => {
      const btn = document.getElementById(`tab-${tab}`);
      const panel = document.getElementById(`panel-${tab}`);
      const active = tab === STATE.tab;
      btn.setAttribute("aria-selected", active ? "true" : "false");
      panel.hidden = !active;
    });

    if (!STATE.data) return;
    if (STATE.tab === "tasks") renderTasksTab(document.getElementById("panel-tasks"));
    else if (STATE.tab === "api") renderApiTab(document.getElementById("panel-api"));
    else if (STATE.tab === "quota") renderQuotaTab(document.getElementById("panel-quota"));
    else if (STATE.tab === "benchmarks") renderBenchmarksTab(document.getElementById("panel-benchmarks"));
    else if (STATE.tab === "history") renderHistoryTab(document.getElementById("panel-history"));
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

  /** Header pill and footer source line: loading, missing, or the snapshot date. */
  function renderChrome() {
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
    btn.textContent = isDark ? t("theme.light") : t("theme.dark");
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
    if (!latest && window.__CODING_PLAN_DATA__) latest = window.__CODING_PLAN_DATA__;
    if (!hist && window.__CODING_PLAN_HISTORY__) hist = window.__CODING_PLAN_HISTORY__;
    if (!latest) {
      STATE.loadState = "missing";
      renderChrome();
      return;
    }
    STATE.data = latest;
    STATE.history = Array.isArray(hist) ? hist : [];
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

    // Segmented controls
    document.querySelectorAll(".seg-control[data-control]").forEach((grp) => {
      const key = grp.getAttribute("data-control");
      grp.querySelectorAll(".seg-opt").forEach((opt) => {
        opt.addEventListener("click", () => {
          STATE[key] = opt.getAttribute("data-value");
          grp.querySelectorAll(".seg-opt").forEach((o) => o.classList.toggle("active", o === opt));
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
    const hashTab = (window.location.hash || "").replace(/^#/, "");
    if (VALID_TABS.includes(hashTab)) STATE.tab = hashTab;
    window.addEventListener("hashchange", () => {
      const h = (window.location.hash || "").replace(/^#/, "");
      if (VALID_TABS.includes(h) && h !== STATE.tab) setTab(h, false);
    });

    loadData();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
