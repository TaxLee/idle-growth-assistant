# Guarded AUTO in production

The default for current-round time queries uses the latest measured raw-power interval. If that interval is shorter than one hour, it needs three positive-duration intervals and uses their median slope. The overview, forecast page and chart use the same projection. Target-level and target-power ETA use the previous automatic policy. The forecast selector also offers the previous policy for comparison.

## Paired walk-forward results

The production API was replayed on 335 records across 17 rounds from one player, through December 8, 2026 at 10:02 in Asia/Shanghai. Each origin used only the history then visible. Forecasts were scored within the same continuous segment. A fixed-hour reference requires a real observation or a bracketing interval of at most 24 hours. Lower mean absolute error (MAE) is better.

| Evaluation set    | Horizon | Shared forecasts | Previous AUTO MAE | Released AUTO MAE |
| ----------------- | ------: | ---------------: | ----------------: | ----------------: |
| All rounds        |    12 h |              249 |     27,525 levels |     13,822 levels |
| All rounds        |    24 h |              220 |     53,719 levels |     29,294 levels |
| All rounds        |    48 h |              190 |    103,529 levels |     61,944 levels |
| Final four rounds |    12 h |               52 |     34,920 levels |     21,403 levels |
| Final four rounds |    24 h |               42 |     71,934 levels |     47,868 levels |
| Final four rounds |    48 h |               37 |    118,841 levels |     85,651 levels |

- **Coverage.** Released AUTO could score 257, 228 and 199 forecasts at 12, 24 and 48 hours, respectively. It retained every previously scored origin and added 8, 8 and 9. The eight additional 24-hour forecasts had a mean error of 287,831 levels. Including them gives 38,365 levels across all 228 scored forecasts. This matters when using a forecast generated from sparse records.
- **Direct measurements.** Only one of the 42 fixed 24-hour comparisons in the final rounds had an observation at that exact time. Taking the closest recorded observation between 18 and 30 hours and forecasting at its actual timestamp yielded 48 paired forecasts covering 41 distinct observations. MAE fell from 62,508 to 44,248 levels. A separately recorded follow-up after 25.5 hours gave an absolute error of 6,799 levels versus 9,653 previously.
- **Existing alternatives.** On the same 42 fixed 24-hour forecasts, the adjacent median had MAE of 60,567 and the unimodal tail had MAE of 55,003. The new default reduced MAE by 33.5% against previous AUTO and 13.0% against the unimodal tail.
- **ETA.** All 335 ETA rows matched their pre-upgrade status, model, bracket and error. The 213 scored next-million-level targets averaged 2.587 hours of absolute error. The last four rounds contributed 44 targets with MAE of 0.625 hours.
- **Short intervals.** The sub-hour median ran at one scored 24-hour origin in the full history and none in the final four rounds. On a controlled one-minute interval whose last reading was 1,000 levels high, its 24-hour error was 714 levels. Continuing the unguarded slope would have missed by 924,372 levels. On the controlled persistent speed increase it missed by 113 levels. The threshold still has little real-world coverage.

## Future rounds

The multi-round planner now offers **沿用本轮参考速率（假设）**. At the forecast origin it freezes the automatic reference rate supported by the current round. Each subsequent planned round starts from level 1, waits through any selected pause, and uses that same rate. Historical replay remains the default future growth choice. The reset schedule stays independently selectable.

One replay froze in round 13 with 252 visible records and two compatible completed rounds. The public planner projected levels at ages 12, 24 and 48 hours for each of rounds 14–17. On these 12 same-age targets, carrying the rate forward averaged **893,364 levels** of error versus **1,176,438** for historical same-age growth, a 24.1% reduction. Calendar accuracy also depends on the player's reset decisions. The previously evaluated historical schedule identified the correct round on only one of four calendar dates. [Research and reset timing](forecast-algorithm-research.md)

## Reproduce

Run from the repository root with Node 24. The first command produces a JSON summary and 9,380 origin-level CSV rows across seven modes. The second reruns the earlier study with its original comparator, evaluates the current public APIs, and writes both reports.

```sh
npm run backtest -- --output /tmp/growth-backtest
node scripts/research-forecasts.mjs --output /tmp/forecast-research.json --production /tmp/guarded-auto.json
```

The archived research output reproduced byte-for-byte. All 5,360 pre-upgrade rows reproduced under their corresponding reference modes. The final four rounds were previously used to compare algorithms. Overlapping forecasts and a single player's records limit generalization. The next evaluation should include newly completed rounds, sub-hour measurements, and another player. [Production comparison](guarded-auto.json) · [Full seven-mode summary](summary.json)
