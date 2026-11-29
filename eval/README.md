# Model comparison (Opus vs Sonnet vs Haiku)

Runs the same inputs through each model using CookBook's real prompts from `src/ai.ts`, and reports
accuracy, speed and cost per call for each AI feature. It does not change which model the app uses.

Run it on Howard (not GitHub Actions). It calls the real Claude API, so it costs a little money:
roughly $2-4 for a full run of the sample inputs at 2 repeats (most of that is Opus).

## Run

```
npm ci
npm run eval:models
```

Needs `ANTHROPIC_API_KEY` in the environment, or in `.dev.vars` as `ANTHROPIC_API_KEY="..."`.
Options (environment variables):

- `REPEATS=2` runs each input this many times per model (models vary run to run)
- `ONLY=receipt,text` limits to some features (`receipt`, `shelf`, `item`, `text`, `ideas`) or sources (`sample`, `mom`)
- `MODELS=claude-opus-5-5,claude-haiku-5-5` picks models
- `PARALLEL=4` calls at once
- `BUDGET=8` hard stop in US$, counting the judge too; no new calls start once it's reached

Results go to `eval/results/<time>/`: `summary.md` (the tables) and `results.json` (every call's output and score).

## Inputs

- `cases/receipts.json`: receipts and their answer keys. The photos in `fixtures/receipts/` are drawn by
  `tools/make_receipts.py` (made-up stores, real-looking abbreviations, tilt, shadow, creases, fading).
- `cases/text.json`: typed and dictated text, including iPhone dictation mistakes ("to cans" for "two cans").
- `cases/ideas.json`: kitchen contents for meal ideas. Scored by rules, plus Opus as a judge of whether each
  dish can really be made (the judge doesn't know which model wrote the ideas).
- `fixtures/photos/sample/`: public fridge and pantry photos (`node eval/tools/fetch-sample-photos.mjs`).
- `fixtures/photos/mom/`: mom's real photos from the 2026-11 test (the Test photos screen has since been removed).
  Kept out of git; they live only on Howard. Answer keys for photos live in `cases/photos.json`.

## Scoring

An item counts as found when the model's name contains all the words of one of the key's phrases.
Recall = key items found. Precision = listed items that matched the key (extras count against it, so on
busy shelf photos read the extras before trusting it). Place and count are checked on found items only.

## Recipe check (on the subscription, not the API)

`recipe.eval.ts` tests "Check a recipe" without spending API money. It writes the app's real prompt for each case in
`cases/recipe.json`, Claude Code helpers running the model under test answer them, and it scores the answers with the
app's own have / low / missing rules.

```
STEP=prepare OUT=eval/results/recipe npx vitest run --config eval/vitest.config.ts eval/recipe.eval.ts
# helpers write eval/results/recipe/answers/<case>.<n>.json
STEP=score   OUT=eval/results/recipe npx vitest run --config eval/vitest.config.ts eval/recipe.eval.ts
```

The two recipe photos in `fixtures/recipes/` are drawn by `tools/make_recipes.py`.
