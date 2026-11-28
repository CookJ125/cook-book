-- Estimated AI spending per day, across all households, for the safety caps.
-- micro_usd is millionths of a dollar.
CREATE TABLE ai_spend (
  day TEXT PRIMARY KEY,
  calls INTEGER NOT NULL DEFAULT 0,
  micro_usd INTEGER NOT NULL DEFAULT 0
);
