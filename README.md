# Coding Plan Value Comparison

How generous are the $20-tier coding plans? How many 5-hour limits fit inside each plan's weekly limit? And how many tasks can one 5-hour limit actually run? Using each provider's main model from my own real-world usage on one computer, one chart turns it all—including official quota resets—into usable AA Coding Agent Index tasks and official API token prices. Updated every week and tracked over time to see which coding plan is a better deal. Model choice, cache behavior and the kind of code I write all affect the result. The numbers are personal, subjective estimates; only the providers can state their official limits.

[Open the English entry point](index.html) after downloading the repository. Open `index.html` directly in a browser to use the dashboard offline. To host it, serve the repository root as static files. No build, account or API key is required. The header switches between English, German and Chinese. You can also use `?lang=de` or `?lang=zh`.

## Design and maintenance

Read the [design report](REPORT.md) before changing the interface. It documents the Aarick logo, typography, theme tokens, chart conventions, responsive layouts and review checklist for contributors and agents.

## Reading the comparison

The plan key below the introduction lists each plan with its subscription tier, list price and reference model. Quotas differ by tier, so every figure applies only to the tier and reference model shown. Each chart labels its rows the same way. Each block is one full five-hour window: the quota view numbers the windows, the API view shows what one window is worth in dollars, and the task view shows how many AA Coding Agent Index tasks it covers. The Codex resets switch adds the quota that official OpenAI resets gave back, and lists each reset with its date.

Select a plan in the task or API view to expand its pricing and workload details. The selection stays open while you compare billing and cache settings.

- The quota view estimates weekly capacity in units of a full five-hour window. The estimate uses changes within windows and accounts for rounding.
- The API view prices observed token types at the corresponding standard API rates. It estimates the equivalent cost of the same workload (not a subscription bill) and includes a per-model table with p10–p90 ranges and token rates for models with verified pricing.
- The Claude write-price switch is confined to the API view. Logged traffic can contain both 5-minute and 1-hour writes. The alternative prices the same writes at the [5-minute rate](https://platform.claude.com/docs/en/about-claude/pricing). It holds cache reads fixed and cannot predict how many entries would expire.
- The task view divides the logged weekly value by the mean cost per task from the [Artificial Analysis Coding Agent Index](https://artificialanalysis.ai/agents/coding-agents), and includes a per-model breakdown comparing weekly tasks, score-weighted tasks and yield per subscription dollar for models with measured data. The index gives equal weight to FrontierCode-AA 2.0 (132 tasks), SWE-Atlas-QnA-AA (124) and Terminal-Bench 4.1 (66), 322 tasks in total. Each row is an agent harness × model × effort combination running in its own harness with default settings. Weighted tasks multiply attempts by the normalized index score. [AA awards partial credit](https://artificialanalysis.ai/methodology/coding-agents-benchmarking), so the result estimates full-credit equivalents. Past weeks are recomputed on the same basis. Task mix and the coding environment affect the comparison.
- The Benchmarks tab plots index score against AA's measured API cost per task. Because AA does not split cache writes, the per-task cost breakdown is an estimate from official rates, scaled to AA's measured total: cache read, uncached input and output.
- Optimizer API options use AA's measured Coding Agent Index cost per task and are offered only when OpenRouter lists the model. OpenRouter estimates are for comparison only. The optimizer uses unrounded attempts and the same index as the task view. A team seat is priced as an addition to an existing team.
- History & Method explains the observations, assumptions and sources of uncertainty.
- The Codex reset history distinguishes server-side resets I confirmed from those inferred from an unchanged reset credit balance and expiry. The history omits personal and unresolved resets. Estimates use valid samples within each window before and after a reset, without adding reset credits to the standard quota.
- Vendor promotions do not change the values. While Anthropic counts Claude usage at half rate (December 21, 2026 to January 3, 2027), each call is scaled by that rate before it is compared with the quota it used. The page lists the promotion with its dates and what it adds.
- Claude uses Opus 5.6 as its reference model from the December 22, 2026 snapshot. Earlier snapshots keep Opus 5.5, so the task count rises without a matching quota change.

The [latest snapshot](data/latest.json) and [history](data/history.json) contain aggregates. The offline bundle mirrors those two files. The local collector, individual observations, account details and conversation logs stay private.

## Publishing

The tracker is live at https://aarick.lol/coding-plan-tracker/. A push to `main` runs the [publish workflow](.github/workflows/publish.yml), which deploys this repository together with the [homepage](https://github.com/aarick-lol/aarick-lol.github.io) to Cloudflare Pages. The build and privacy checks live in the homepage repository.
