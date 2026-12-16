# Aarick's Coding Plan Value Index

How many five-hour windows fit in my weekly coding quota? I compare four subscriptions using estimates from my own work on one computer. Model choice, cache behavior and the kind of code I write all affect the result. The numbers are personal estimates. Only the providers can state their official limits.

[Open the English entry point](index.html) after downloading the repository. Open `index.html` directly in a browser to use the dashboard offline. To host it, serve the repository root as static files. No build, account or API key is required. The header switches between English, German and Chinese. You can also use `?lang=de` or `?lang=zh`.

## Design and maintenance

Read the [design report](REPORT.md) before changing the interface. It documents the Aarick logo, typography, theme tokens, chart conventions, responsive layouts and review checklist for contributors and agents.

## Reading the index

The plan key below the introduction lists each plan with its subscription tier, list price and reference model. Quotas differ by tier, so every figure applies only to the tier and reference model shown. Each chart labels its rows the same way. Each block is one full five-hour window: the quota view numbers the windows, the API view shows what one window is worth in dollars, and the task view shows how many FrontierCode tasks it covers. The Codex resets switch adds the quota that official OpenAI resets gave back, and lists each reset with its date.

Select a plan in the task or API view to expand its pricing and workload details. The selection stays open while you compare billing and cache settings.

- The quota view estimates weekly capacity in units of a full five-hour window. The estimate uses changes within windows and accounts for rounding.
- The API view prices observed token types at the corresponding standard API rates. It estimates the equivalent cost of the same workload. It cannot predict a subscription bill.
- The task view divides that value by the mean cost per task from [Artificial Analysis FrontierCode-AA 2.0](https://artificialanalysis.ai/evaluations/frontiercode-2-0). Task mix and the coding environment affect the comparison.
- History & Method explains the observations, assumptions and sources of uncertainty.
- The Codex reset history distinguishes server-side resets I confirmed from those inferred from an unchanged reset credit balance and expiry. The history omits personal and unresolved resets. Estimates use valid samples within each window before and after a reset, without adding reset credits to the standard quota.

The [latest snapshot](data/latest.json) and [history](data/history.json) contain aggregates. The offline bundle mirrors those two files. The local collector, individual observations, account details and conversation logs stay private.

## Publishing

The index is live at https://aarick.lol/coding-plan-tracker/. A push to `main` runs the [publish workflow](.github/workflows/publish.yml), which deploys this repository together with the [homepage](https://github.com/aarick-lol/aarick-lol.github.io) to Cloudflare Pages. The build and privacy checks live in the homepage repository.
