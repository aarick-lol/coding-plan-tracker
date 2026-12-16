# Coding Plan Value Index · Design report

Baseline adopted 2026-12-16. Use this report when editing any of the five views. [styles.css](styles.css) defines the tokens and breakpoints, [index.html](index.html) owns the site header and controls, and [app.js](app.js) renders the comparisons. Change these together when a design decision changes.

## Reading order

A reader should be able to compare a week's capacity across all plans before opening any details. Keep the date, personal nature of the estimates and unit of comparison visible.

1. **Masthead.** Place the Aarick mark and wordmark on the left. The link opens the homepage. Keep the official SVG path, viewBox and even-odd fill in the inline mark. Use `currentColor` so it follows the selected theme. The favicon is a separate small-size drawing.
2. **Introduction.** A cobalt square precedes the weekly cadence and localized snapshot date. Follow with the fixed English product title, a short explanation with the FrontierCode link and the visible subjective estimate notice. The decorative isometric chart uses ink outlines, a fine grid and dotted shading. Keep it separate from measured data and hidden from assistive technology.
3. **Views and controls.** Use sticky tabs with a line icon, text and an underline on the selected view. Only task and API views share the billing and Claude cache controls. Place the chart title and unit explanation alongside these controls.
4. **Comparison.** Give the entire comparison one bordered surface. Align plan and model, proportional bar, then right-aligned total and secondary value. Use fine rules between rows. Make the whole summary interactive. Keep pricing, model effort, window count and supporting figures in native expandable details.
5. **Supporting evidence.** Follow the task chart with one tinted summary strip. Then show efficiency and rates. Give tables, benchmarks and history their own headings. Keep reset history, uncertainty and methodology accessible in the history view.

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

- Use the local Helvetica Neue sans stack for copy and tabular digits for comparisons. Use the system monospace stack for dates, scale ticks, rates and numeric table cells. Keep section headings at 22px, plan names at 16px and secondary copy at 12–13px. Keep the desktop title fluid up to 54px.
- Center the 1120px shell. Use 20px between sections, 16–28px of inner space from `--inset`, 12px surface corners from `--radius`, 4px track corners and 1px rules. Reuse `.section-label`, `.surface-card`, `.seg-control` and `.table-wrap`.
- At 1050px and below, allow denser controls and two columns of highlights. At 800px, drop the decorative figure and put bars below labels and totals. At 680px, use five short translated labels under icons. At 400px, stack the control groups. At 360px, stack highlights and wrap metric units. Confine horizontal scrolling to wide data tables and plots.

## Data and interaction rules

- Resolve each plan's `colorVar` independently of rank. Codex uses blue (`--chart-1`), Codex Business teal (`--chart-2`), Claude terracotta (`--chart-3`), Antigravity violet (`--chart-4`) and benchmark peers slate (`--chart-5`). Cost components have separate `--cost-*` tokens. Pair every series with a name and a readable value or table.
- Reuse `capacityRow()` for task and API comparisons. All rows in one view share a zero and a maximum. Total length encodes weekly capacity. Each full segment represents a five-hour window for that plan. Keep the fractional last segment proportional. On efficiency charts, a lighter extension shows the annual alternative during monthly billing. Quota whiskers show the estimate range.
- Derive rankings, prices, dates and series from the aggregate data. Keep opened rows tied to plan IDs when controls change. Preserve keyboard focus, arrow-key tab selection, Home and End, visible focus rings and selected states.
- English is the default. Keep matching keys and placeholders in English, German and Chinese, including compact labels. Format numbers and dates with `CPTi18n`. The header must identify the estimates as highly subjective, based on Aarick's own usage, updated weekly and distinct from objective measurements or official limits.

## Review before handoff

- Open [index.html](index.html) directly with local assets. Check `#tasks`, `#api`, `#quota`, `#benchmarks` and `#history` in light and dark modes. Test English and the `?lang=de` and `?lang=zh` overrides.
- Check 320, 390, 680, 681, 800, 801 and 1280px widths. Inspect long German currency ticks, Chinese units, the first and last trend dates and table scrolling. All five tabs must remain reachable. Check the complete page for overflow.
- Expand a row, switch to annual billing and the five-minute cache rate, then switch languages. Verify totals against the current snapshot, check that the row stays open and test all trend metrics. Confirm theme persistence after reload.
- Run the available localization, data consistency and privacy checks. Keep raw observations, local paths and credentials out of this repository. A visual change should leave the aggregate files unchanged.
- For intentional changes to the visual system, update the relevant rules and token table here in the same commit. Routine snapshot updates need no design edits.
