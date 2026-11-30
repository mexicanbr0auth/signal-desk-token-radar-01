# Signal Desk

An offline token launch radar for the sealed Make.fun token-radar-01 snapshot.

Run with Node.js 22.18 or later.

```sh
node main.ts --input /path/to/snapshot.json --output ./out
```

Open `out/dashboard/index.html` in a browser. The same run produces the ranked board, browser data, screenshots and official dossier.

## Valuation

The model estimates circulating market capitalization conditional on a hypothetical token launch with the snapshot profile unchanged. In each training split it selects among a global median multiple, a shrunk category median and a Huber ridge regression. The regression uses TVL, 7-day TVL change, protocol tracking age, category and missingness indicators. CoinGecko IDs or normalized names group comparables to keep likely duplicates in one fold.

The final model uses a separate calibration split and the maximum absolute log residual per family for its nominal 80% split-conformal band. The five outer folds keep held-out families apart from selection, fitting and calibration. These are cross-sectional comparisons on already recorded tokens. Transfer to launch valuations remains unverified, especially where category support is sparse or TVL lies outside the training range.

On the sealed snapshot the model evaluated 111 held-out peers and achieved mean absolute log error of 1.568, versus 1.765 for a global median multiple. Observed peer coverage was 73/111 (65.8%). The snapshot supplies no historical launch observations for a temporal test.

## Farming simulations

Plans rehearse a category-specific action, monitor a virtual position and simulate a full exit. The three net P/L scenarios combine the virtual principal with a −5%, flat or +5% mark and subtract a fixed round-trip fee assumption. Rewards are valued at zero throughout the simulations.
