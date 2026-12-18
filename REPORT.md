# Aarick's Coding Plan Value Tracker · Design report

Baseline adopted 2026-12-16, plan identity rules and unified chart system added the same day. Use this report when editing any of the five views. [styles.css](styles.css) defines the tokens and breakpoints, [index.html](index.html) owns the site header and controls, and [app.js](app.js) renders the comparisons. Change these together when a design decision changes.

## Reading order

A reader should be able to compare a week's capacity across all plans before opening any details. Keep the date, personal nature of the estimates and unit of comparison visible.

1. **Masthead.** Place the Aarick mark and wordmark on the left. The link opens the homepage. Keep the official SVG path, viewBox and even-odd fill in the inline mark. Use `currentColor` so it follows the selected theme. The favicon is a separate small-size drawing.
2. **Introduction.** A cobalt square precedes the weekly cadence and localized snapshot date. Follow with the localized product title (`header.title`), a short explanation with the FrontierCode link and the visible subjective estimate notice. Below them, separated by a hairline rule, a compact two-column plan key lists every plan as a subtle bordered chip: plan with its subscription tier (`planCell()`), list price in muted monospace, and the reference model with its thinking level inside a flat pill badge (`.model-tag`). A muted header note states that each figure applies only to that tier and model. The decorative isometric chart uses ink outlines, a fine grid and dotted shading. Keep it separate from measured data and hidden from assistive technology.
3. **Views and controls.** Use sticky tabs with a line icon, text and an underline on the selected view. Only task and API views share the billing, Claude cache and Codex resets controls. Place the chart title and unit explanation alongside these controls. Below them, list every official Codex reset by plan with its date, and say whether the values count them.
4. **Comparison.** Give the entire comparison one bordered surface. Align the stacked plan label, proportional bar, then right-aligned total and secondary value. Use fine rules between rows. Make the whole summary interactive. Keep pricing, model effort, window count and supporting figures in native expandable details.
5. **Supporting evidence.** Follow the task chart with one tinted summary strip. Then show efficiency and rates. Give every chart and data table its own heading row outside its bordered card. Keep reset history, uncertainty and methodology accessible in the history view.

## Visual tokens

Use variables from [styles.css](styles.css) in HTML and generated SVG. Keep color literals in the theme definitions. Match the homepage's warm paper, dark ink, cobalt accents and light rules. Avoid elevated cards, background decoration behind data and extra badges.

| Role | CSS token | Light | Dark |
| --- | --- | --- | --- |
| Page | `--background` | `#faf9f5` | `#101318` |
| Primary text and mark | `--foreground` | `#11151c` | `#f7f7f5` |
| Supporting text | `--muted-foreground` | `#555e6d` | `#acb6c6` |
| Chart or table surface | `--card` | `#ffffff` | `#191d24` |
| Track and control background | `--secondary` | `#eef0f3` | `#292f39` |
| Active control, focus and links | `--accent` | `#1756e8` | `#86afff` |
| Summary and expanded detail | `--tint` | `#eaf0fc` | `#202f4b` |
| Chart gridlines | `--chart-grid` | `var(--border-strong)` | `var(--border-strong)` |
| Filled-bar label ink | `--bar-ink` | `#ffffff` | `#101318` |

- Use the local Helvetica Neue sans stack for copy and tabular digits for comparisons. Use the system monospace stack for dates, scale ticks, bar-interior numbers, rates and numeric table cells. Keep section headings at 22px, plan names at 16px and secondary copy at 12–13px. Keep the desktop title fluid up to 54px.
- Center the 1120px shell. Use 24px between `.tab-panel` sections, 12px between a heading row and its card inside `.chart-section`, 16–28px of inner space from `--inset`, 12px surface corners from `--radius`, 4px track corners from `--bar-radius` and 1px rules. Reuse `.chart-section`, `.section-label`, `.surface-card`, `.seg-control`, `.chart-legend` and `.table-wrap`.
- **Unified chart system.**
  - *Headings and containers:* Every chart and data table uses a heading row outside the card (`.section-label`, or `.comparison-head` on the primary Task/API/Quota views; `.has-controls` aligns view toggles like the trend metric selector) directly above one bordered card. Prose `.meth-card` panels keep their `h3` headings inside.
  - *Label column and bar scale:* Horizontal bar charts (`.plan-list`, `.roi-card`, `.breakdown-card`) share `--chart-name` (188px desktop, 168px at ≤1050px), `--chart-value` (176px / 162px) and `--chart-gap` (20px / 14px). Primary bars that carry inline values (`.bar-track`, `.stacked-track`) use `--bar-h` (24px desktop, 20px at ≤800px); unlabelled efficiency bars (`.roi-track`) use `--bar-h-sm` (16px / 14px).
  - *Axes and gridlines:* HTML axes (`.scale-axis`, `.roi-axis`) and SVG ticks (`.chart-tick`) share `--chart-tick-size` (11px desktop, 10px at ≤800px) in muted monospace. HTML `.gridline` rules and SVG `.chart-gridline` lines share `--chart-grid` with a 3px/3px dash.
  - *Legends:* Chart legends (`.chart-legend`) sit inside the bottom of their card below a hairline `--border` rule, left-aligned with an optional takeaway note on the right.
  - *Values and bar numbers:* Row-end values use sans tabular digits (`--val-primary` 20px / 18px mobile on capacity and quota rows; `--val-secondary` 15px / 14px mobile on efficiency and cost-breakdown rows) with muted 12.5px secondary text stacked below. Numbers inside filled bars (`.seg-num`, `.stack-seg`) share 600 `--bar-num-size` (11px / 10px mobile) monospace in `--bar-ink` with `--bar-ink-shadow` (none in dark mode); light/unfilled segments use `--foreground` without shadow.
- At 1180px and below, collapse the plan key to one column. At 1050px and below, narrow the shared bar-chart columns (`--chart-name`, `--chart-value`, `--chart-gap`), allow denser controls and use two columns of highlights. At 800px, drop the decorative figure, step down `--bar-h`, `--bar-h-sm`, `--bar-num-size`, `--chart-tick-size` and row-end value sizes, and put bars below labels and totals (each plan-key chip wraps its price and model badge onto a second line on narrow viewports while keeping plan and tier on one line). At 680px, use five short translated labels under icons. At 400px, stack the control groups. At 360px, stack highlights and wrap metric units. Confine horizontal scrolling to wide data tables and plots.

## Plan identity

Quotas and prices differ by subscription tier, so a figure is valid only for the tier and reference model it was measured with. Never show a plan without its tier.

- Chart rows use `planLabel()`: dot and plan name, then the tier, then the reference model with effort (`modelText()`, e.g. "GPT-6.3 Astra (max)") styled with the shared `.model-tag` pill badge across the plan key, task, API and quota views (including the task rate strip and the API and quota summary tables). Efficiency rows omit the model tag. Tables, the reset ledger and legends use `planCell()` (plan name in bold, then tier). Running text, highlights and tooltips use `planText()`, e.g. "Codex (ChatGPT Plus)". Where a model is the subject (rate strip, cost breakdown), `referencePlans()` lists the plans that use it.
- The plan key in the introduction comes from `renderPlanKey()`. History ledger columns come from the data too. Do not hard-code plan, tier or model names in markup or scripts.
- `tierLabel` in the collector's `config/plans.json` is the published tier name: "Claude Team Standard", "ChatGPT Plus", "ChatGPT Business" and "Google AI Pro". Each names the subscription with its product, next to the tool in the plan name. Use the vendor's full tier name. A tier change is a new plan in this index, so update the config and plan key together.
- Say "reference model" (Referenzmodell, 参考模型), not "flagship", in every language.

## Data and interaction rules

- Resolve each plan's `colorVar` independently of rank. Codex uses blue (`--chart-1`), Codex Business teal (`--chart-2`), Claude terracotta (`--chart-3`), Antigravity violet (`--chart-4`) and benchmark peers slate (`--chart-5`). Cost components have separate `--cost-*` tokens with light/dark theme pairs matching `--bar-ink`. Pair every series with a name and a readable value or table.
- Reuse `capacityRow()` for task, API and quota comparisons. All rows in one view share a zero and a maximum. Total length encodes weekly capacity. Each full segment represents a five-hour window for that plan and carries the same figure in the task and API views (FrontierCode tasks or API dollars). The quota view counts full windows from 1, labels a fractional tail `+0.x`, and tucks the estimate-range whisker beneath `.bar-track` inside `.bar-cell`. Keep the fractional last segment proportional; the figure hides when it is wider than the segment (`data-n` holds its length for the container query in `styles.css`). On efficiency charts, a lighter extension shows the annual alternative during monthly billing.
- The Codex resets control defaults to Exclude. Include adds each official reset's restored share of the weekly quota (`weeklyUsedPct`), spread over the weeks since `officialResets.trackedSince`, to weekly and monthly values via `getPlanMetrics()`. Per-5h values stay, so every block keeps its figure. Restored blocks continue in a lighter shade of the plan colour. Only published official resets count; a plan without one keeps its values.
- **Per-model breakdown tables (integrated into `#tasks` and `#api`).** Each view includes one bordered `.surface-card` table (`renderTaskModelsSection()` in `#tasks` and `renderApiModelsSection()` in `#api`) comparing only models with measured data for that metric (verified API rates and FrontierCode 2.0 benchmark in `#tasks`; verified API rates in `#api`). Models without verified rates/benchmarks and unmeasured models are hidden from the tables. Each row names its plan with tier (`planCell()`), the model with reference/best-value tags and sample evidence (`{windows} × 5h · {confidence}`, plus unranked reason on `#tasks`), and a thin plan-colour `.cell-bar` under the primary figure (weekly tasks on `#tasks`; weekly API dollars with its p10–p90 `.cell-range` on `#api`). Both tables respond to the billing and Claude cache controls and stay on a standard 100% weekly quota. A `.chart-legend` footer below the table summarizes best value and within-plan spread. When the snapshot has no measured per-model data, the section is omitted.
- Derive rankings, prices, dates and series from the aggregate data. Keep opened rows tied to plan IDs when controls change. Preserve keyboard focus, arrow-key tab selection, Home and End, visible focus rings and selected states.
- English is the default. Keep matching keys and placeholders in English, German and Chinese, including compact labels. Format numbers and dates with `CPTi18n`. The header must identify the estimates as highly subjective, based on Aarick's own usage, updated weekly and distinct from objective measurements or official limits.

## Review before handoff

- Open [index.html](index.html) directly with local assets. Check `#tasks`, `#api`, `#quota`, `#benchmarks` and `#history` in light and dark modes. Test English and the `?lang=de` and `?lang=zh` overrides.
- Confirm the plan key and every view name each plan's tier, and that plan names and tiers stay on one line from 320px up.
- Check 320, 390, 680, 681, 800, 801 and 1280px widths. Inspect long German currency ticks, Chinese units, the first and last trend dates and table scrolling. All five tabs must remain reachable. Check the complete page for overflow.
- Expand a row, switch to annual billing, the five-minute cache rate and included Codex resets, then switch languages. Verify totals against the current snapshot, check that the row stays open and test all trend metrics. Confirm theme persistence after reload.
- Run the available localization, data consistency and privacy checks. Keep raw observations, local paths and credentials out of this repository. A visual change should leave the aggregate files unchanged.
- For intentional changes to the visual system, update the relevant rules and token table here in the same commit. Routine snapshot updates need no design edits.
