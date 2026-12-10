# Forecast algorithm research

**For 12–48 hour forecasts in the current round, the strongest candidate is the raw-power growth rate over the latest measured interval.** On 42 comparable 24-hour forecasts, it reduced mean absolute error (MAE) from 71,934 levels with AUTO to 47,868. A separate comparison against actual observations 18–30 hours later also favored it, 44,248 versus 62,508 levels. The evidence supports a prospective trial with a safeguard for very short intervals. ETA and multiple-round calendar forecasts need separate decisions.

The machine-readable results include every matched direct follow-up and the scores for each model and time horizon. [Study results](forecast-algorithm-results.json) · [Replay script](../../scripts/research-forecasts.mjs)

Release 2026-12-09.5 implemented the time-query candidate and added the optional future-round rate scenario. The results below retain the original comparator. [Production backtest](guarded-auto.md)

## Research scope and evidence

This targeted review on 2026-12-09 asked three questions. Can an offline model improve the level at a future time in the current round? Can the current round inform growth at a known age in a future round? Can completed rounds predict when the player will actually reset?

The literature search used combinations of _forecasting irregularly spaced data_, _exponential smoothing_, _local weighted regression_, _damped trend_, _rolling forecasting origin_, _forecast combinations_, _sparse longitudinal trajectories_, _local linear trend state space_, and _conditional survival_. The eight sources below were retained for a specific method or evaluation decision. The scope was methodological. Published error rates from other datasets were excluded. All numerical comparisons below come from this project.

| Research direction           | How it informed this study                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Smoothing at irregular times | Weight each new interval by its real duration. Test an elapsed-time exponential moving average (EWMA) of power rates. This is a rate smoother inspired by the irregular-time formulation. [Wright, 1986](https://pubsonline.informs.org/doi/abs/10.1287/mnsc.32.4.499)                                                                                                                                                  |
| Local regression             | Fit a line in power against elapsed time, anchored at the last measurement, with exponentially declining weights. The prototype uses weighted least squares without Cleveland's robust reweighting. [Cleveland, 1979](https://www.tandfonline.com/doi/full/10.1080/01621459.1979.10481038)                                                                                                                              |
| Forecast combinations        | Test an equally weighted blend of the latest interval and the fitted terminal rate. Both use the same power scale and anchor. [Hyndman and Athanasopoulos, forecast combinations](https://otexts.com/fpp3/practical.html#forecast-combinations)                                                                                                                                                                         |
| Damped trends                | Test a bounded change in the future rate. The 12-hour time constant and bounds are study choices. [Hyndman and Athanasopoulos, exponential smoothing](https://otexts.com/fpp3/exponential-smoothing.html)                                                                                                                                                                                                               |
| Rolling-origin evaluation    | Reconstruct the observations available at each origin and score each horizon separately. [Hyndman and Athanasopoulos, time-series cross-validation](https://otexts.com/fpp3/toolbox.html#time-series-cross-validation)                                                                                                                                                                                                  |
| State-space local trends     | A continuous-time implementation could estimate a latent rate and observation noise. Distinguishing measurement noise from genuine rate changes needs stronger evidence about noisy inputs. The published local linear trend example illustrates the separate variance parameters. [State-space local linear trend](https://www.statsmodels.org/stable/examples/notebooks/generated/statespace_local_linear_trend.html) |
| Sparse longitudinal curves   | Align rounds by age since reset. A pooled functional model such as PACE estimates a mean and covariance across trajectories. There were only two compatible completed trajectories at the final freeze, so we tested direct curve transfer and blending. [Yao, Müller and Wang, 2005](https://utstat.utoronto.ca/fyao/2005-jasa.pdf)                                                                                    |
| Conditional event times      | Estimate remaining time conditional on the current round already reaching its age. Compare empirical duration rules. A covariate-dependent reset model also needs records of player behavior. [Statistical methods for conditional survival analysis](https://pubmed.ncbi.nlm.nih.gov/29185865/)                                                                                                                        |

## Historical replay

The fixture contains 335 level observations from one player across 17 rounds through 2026-12-08 10:02 in Asia/Shanghai. Each fit received a physically truncated timeline, respecting equal-time source order, rebirths, observed changes, and the date-precision realm change. Candidates fit continuous segments and start at the last measured level. Cubes and integer cube roots use arbitrary-precision arithmetic. Equal timestamps contribute no interval rate. [History fixture](../../fixtures/level_history_2026.txt) · [Production scoring contract](../../src/forecast/backtest.ts)

- **Selection.** The primary metric was 24-hour level MAE, weighting each contributing round equally. Rounds 1–5 provided an early-history check. Rounds 6–9 and 10–13 provided two development blocks with 62 common origins across seven contributing rounds. Round 9 had no common 24-hour origin. The code selects the best of five half-lives per smoothing family and ranks the primary candidates using these development records alone.
- **Evaluation.** Rounds 14–17 supplied 75 origins. These rounds had already been examined in the previous project review. Their results are retrospective and a new prospective series is needed. For fixed hours, use an exact measurement or interpolate raw power between two same-segment measurements at most 24 hours apart. For ETA, grade the observed bracket crossing the next integer million levels. Compare errors on identical origins and also report how many predictions each model could score. [Earlier benchmark](legacy-comparison.md)
- **Sensitivity.** For a second test, use actual recorded levels within ±25% of each horizon. Choose the nearest timestamp, break a tie toward the earlier measurement, and predict at the actual elapsed time. Multiple origins can reach the same observation. The two tests share player history.

## Current-round level forecasts

Let the latest interval gain be ΔP in raw theoretical power over Δt milliseconds. From observed power P at the prediction origin, the candidate projects P + floor(ΔP × h / Δt) at elapsed time h, then takes the integer cube root. It needs two measurements at distinct times in the same continuous segment. The shipped adjacent model uses the median of up to three adjacent slopes. AUTO uses a broader recent Theil–Sen fit when supported.

The other primary candidates were a constant continuation of the unimodal fit's final rate, its 50/50 blend with the latest interval, EWMA, and anchored weighted regression. The smoothing grid was 3, 6, 12, 24 and 48 hours for both families. For EWMA a new interval of duration d hours gets weight 1 − 2^(−d/H). Regression uses weight 2^(−age/H) for each distinct earlier timestamp. Three hours won both grids. Development round-balanced MAE was 37,578 for the latest interval, 37,617 for the blend and 37,655 for the shipped unimodal model. The development margin among those three was small.

**Mean absolute level error on the same later-round forecasts.** Lower is better.

| Method                                   | 12 h · 52 origins | 24 h · 42 origins | 48 h · 37 origins |
| ---------------------------------------- | ----------------: | ----------------: | ----------------: |
| AUTO                                     |            34,920 |            71,934 |           118,841 |
| Shipped adjacent median                  |            28,705 |            60,567 |           108,493 |
| Shipped unimodal with tail deceleration  |            22,949 |            55,003 |            93,582 |
| Latest measured interval                 |        **21,403** |        **47,868** |            85,651 |
| Constant unimodal terminal rate          |            21,939 |            49,094 |            85,765 |
| Equal blend of latest and terminal rates |            21,671 |            48,480 |        **85,610** |
| EWMA, 3 h half-life                      |            22,986 |            51,356 |            89,534 |
| Anchored local regression, 3 h half-life |            23,214 |            51,458 |            88,577 |

At 24 hours the latest interval reduced error by 33.5% against AUTO and 13.0% against the shipped unimodal model. It beat AUTO in all four rounds, beat unimodal in two and tied it in two. Giving each round equal weight yielded 52,579 versus 83,620 for AUTO. Their median errors were 20,370 and 44,595. At 48 hours the blend's advantage over the latest interval was only 41 levels.

Of the 75 origins, 56, 46 and 41 had gradeable fixed-hour labels at 12, 24 and 48 hours. All three shipped models and the latest interval answered 52, 42 and 37 of those. Only **one** of the 42 common 24-hour labels was an exact observation. Restricting the reference bracket to six hours or less left seven cases, with MAE of 60,078 for the latest interval and 93,436 for AUTO.

| Direct measurement window | Paired forecasts / distinct target records | Latest interval MAE | AUTO MAE | Shipped unimodal MAE |
| ------------------------- | -----------------------------------------: | ------------------: | -------: | -------------------: |
| 9–15 h                    |                                    28 / 27 |              12,272 |   31,219 |               13,271 |
| 18–30 h                   |                                    48 / 41 |              44,248 |   62,508 |               50,182 |
| 36–60 h                   |                                    54 / 41 |              85,124 |  119,681 |               98,653 |

The previously documented December 9 follow-up gives another exact observation. From 12,904,900 at the origin, the measured level 25.5 hours later was 13,673,090. The latest interval missed by 6,799 levels, AUTO by 9,653, the three-hour EWMA by 84, and unimodal by 302,106. That one already-known result cannot select a half-life. [Follow-up provenance](legacy-comparison.md)

### Where the ranking changes

**ETA.** Across 43 targets all models answered, the latest interval's mean absolute time error was 0.282 hours, versus 0.342 for unimodal and 0.531 for AUTO. AUTO and the latest interval both answered a 44th target that unimodal marked unreachable. On that target their respective errors were 4.69 and 16.14 hours. Over all 44 shared targets, **AUTO averaged 0.625 hours and the latest interval 0.643 hours**. Keep ETA model selection separate from fixed-hour level selection.

**Extrapolating a trend.** Two exploratory checks were added after the primary comparison. One projects direct level velocity. Its 24-hour MAE was 730,155. The other infers acceleration from the last two power intervals, then lets the rate approach a bounded terminal value on a 12-hour time constant. Its MAE was 57,402 on the same 42 origins. The implementation clamps its terminal speed between zero and twice the latest interval rate. These results apply to these specific implementations.

**Sensitivity to a short or noisy interval.** Three controlled paths start at level 5,000,000, with six observations in 24 hours and one minute between the last two. Base growth is 10 AA per hour. The independent target is the true integer level 24 hours after the last reading. A third exploratory candidate uses the latest interval when it spans at least one hour. For shorter intervals it uses the median of the last three positive-duration slopes and abstains if three are unavailable.

| Controlled condition                           | AUTO error | Latest interval error | Guarded interval error | 3 h EWMA error |
| ---------------------------------------------- | ---------: | --------------------: | ---------------------: | -------------: |
| Constant true power growth                     |          1 |                    78 |                      0 |              0 |
| Final reading is 1,000 levels high             |        713 |               924,372 |                    714 |          4,663 |
| True growth doubles after hour 18 and persists |    689,491 |                   113 |                    113 |        218,670 |

The short interval magnifies both reading error and integer level rounding. The one-hour threshold is an engineering hypothesis added after the stress test. None of the 42 later-round 24-hour comparisons activated it. Production adoption needs prospective short-interval evidence.

## Future rounds and reset timing

At the first round-13 observation at least 48 hours after reset, the model froze on 252 observations. Only rounds 11 and 12 were compatible completed histories. For future rounds 14–17, all methods received the same elapsed ages of 12, 24 and 48 hours. Actual future round lengths, levels, and attribute changes were unavailable to the fit. The 12 scoring labels were bracketed measurements. The same frozen forecast at each age was evaluated on four different rounds.

| Growth assumption at a known round age                          | Earlier one-round checks · 9 shared targets | Frozen four-round check · 12 shared targets |
| --------------------------------------------------------------- | ------------------------------------------: | ------------------------------------------: |
| Median historical power at that age, shipped                    |                                   1,107,562 |                                   1,176,438 |
| Replay the observed part of the current round at that age       |                                     390,647 |                                   1,067,922 |
| Average historical and current-round power at that age          |                                     692,018 |                                   1,121,472 |
| Restart at level 1 and carry forward the frozen AUTO power rate |                                 **222,153** |                                 **893,364** |

The earlier check attempted 24 age targets in rounds 6–13, with one origin in each preceding round at the first observation at least 48 hours after reset. Nine targets had labels and forecasts from all four methods. Each method's individual coverage is in the replay output. Current-round curve replay requires a measured bracket at most 24 hours wide. The shipped historical template uses its existing rule of coverage from at least two prior rounds. One historical training bracket at the final freeze spanned 57.05 hours.

Carrying the frozen rate forward improved four-round same-age MAE by 24.1%. Its error rose from 120,297 in the first future round to 1,948,090 in the fourth. This is an informative **user-selectable scenario**. Its apparent gain cannot identify a rebirth bonus, future upgrades or a compounding rule.

**Calendar dates depend on player decisions.** For the first wait, both schedule methods use historical rounds longer than the current observed age. For subsequent waits, they use either the median completed duration or the latest completed duration. Both use the same historical growth template when scoring calendar level.

| Schedule                 | Earlier next-reset MAE · 5 origins | Absolute errors for the next four resets at final freeze | Correct round at +7/+14/+21/+28 days |
| ------------------------ | ---------------------------------: | -------------------------------------------------------- | -----------------------------------: |
| Median duration          |                        **102.5 h** | 21.8, 35.4, 173.0, 286.2 h                               |                                1 / 4 |
| Latest eligible duration |                            127.5 h | 6.7, 5.3, 127.8, 226.0 h                                 |                                1 / 4 |

The latest-duration schedule supplied levels at all four calendar dates. The median supplied two. On those same two dates the median had lower level MAE, 5,449,617 versus 6,317,480. At day 28 the actual round was 16, while the methods predicted rounds 19 and 18 respectively. A user-supplied intended reset schedule remains the more interpretable basis for a calendar scenario.

## Integration decision and reproducibility

1. **Within-round level forecasts.** Trial the guarded latest-interval candidate alongside AUTO. Keep the observed anchor, segment boundaries and evidence IDs. Show the two timestamps and whether the three-interval safeguard ran. With insufficient measurements, report the evidence available. The existing app default continues to serve users during evaluation.
2. **ETA and future rounds.** Retain the current ETA policy. For future growth, make the existing manual-rate scenario easier to populate with the frozen current rate if an implementation is approved. Keep assumed reset dates and assumed growth independently visible.
3. **Prospective test.** Freeze candidate parameters before collecting more data. At each new origin save the timestamp, source versions, model output, intended reset if supplied, and any abstention. Score the next four complete rounds against exact follow-ups, recording short-interval cases, round-balanced MAE, coverage, worst miss and ETA separately. Replicate with another player or environment before changing a shared default. Treat four rounds as the first review checkpoint.

Reproduce with the project's Node 24 toolchain from the repository root. The research command uses the fixture and application modules and writes only the requested output files. It requires no browser profile or sibling checkout.

```sh
node scripts/research-forecasts.mjs --output /tmp/forecast-research.json --rows /tmp/forecast-origins.jsonl
```

The JSON contains the full tuning grid, chronological blocks, matched and individual coverage, direct-observation rows, stress cases and reset errors. The JSONL contains all 1,340 fixed-horizon/ETA origin tasks with source lines, label provenance and model errors. The complete run produced byte-identical results in UTC and Asia/Shanghai. A separate integer calculation from the original TXT lines reproduced all 175 scored latest-interval results on the final four rounds. The input SHA-256 is `948c48b991a0381300324578a18cd102600075197e45b4eb8e3f77432a0bbca8`. [Runnable study](../../scripts/research-forecasts.mjs)
