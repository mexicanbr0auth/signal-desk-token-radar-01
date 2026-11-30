# Signal Desk

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/mexicanbr0auth/signal-desk-token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard)
[![reward](https://make.fun/badge/token-radar-01/mexicanbr0auth/signal-desk-token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01)

An offline token launch radar for the sealed Make.fun token-radar-01 snapshot.

Run with Node.js 22.18 or later.

```sh
node main.ts --input /path/to/snapshot.json --output ./out
```

Open `out/dashboard/index.html` in a browser. The same run produces the ranked board, browser data, screenshots and official dossier.

## Valuation

The model estimates circulating market capitalization conditional on a hypothetical token launch with the snapshot profile unchanged. In each training split it selects among a global median multiple, a shrunk category median and a Huber ridge regression. The regression uses TVL, 7-day TVL change, protocol tracking age, category and missingness indicators. CoinGecko IDs or normalized names group comparables to keep likely duplicates in one fold.

The final model uses a separate calibration split and the maximum absolute log residual per family for its nominal 80% split-conformal band. The five balanced outer folds keep held-out families apart from selection, fitting and calibration. Independent hash namespaces define the partitions within each outer run. These are cross-sectional comparisons on already recorded tokens. Transfer to launch valuations remains unverified, especially where category support is sparse or TVL lies outside the training range.

On the sealed snapshot the model evaluated 111 held-out peers and achieved mean absolute log error of 1.540, versus 1.734 for a global median multiple. Observed peer coverage was 87/111 (78.4%). Five predetermined alternate partitions gave 80.2% to 87.4% coverage on the same comparables. The fitted interval has a 12.42× half-width on a multiplicative scale. The snapshot supplies no historical launch observations for a temporal test.

## Farming simulations

Plans rehearse a category-specific action, monitor a virtual position and simulate a full exit. The three net P/L scenarios combine the virtual principal with a −5%, flat or +5% mark and subtract a fixed round-trip fee assumption. Rewards are valued at zero throughout the simulations.

## Identity and eligibility

All 40 official watchlist records remain in the board. Seven receive visible identity-review notes. Expansion is restricted to below-floor records and excludes product and campaign labels, related records with token evidence, and repeat launch identities found in the sealed data. The representative uses its own TVL. The eligibility tab displays the decisions and links them to related snapshot slugs. Parent identifiers are absent from the sealed fields.
