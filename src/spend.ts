// Safety caps on AI spending, across every household. Costs are estimates from
// the token counts the API reports; the prepaid Anthropic balance is the hard stop.

// Claude Opus 5.5 list prices: $4 per million input tokens, $20 per million output.
const MICRO_USD_PER_INPUT = 4;
const MICRO_USD_PER_OUTPUT = 20;

export interface Usage {
  input: number;
  output: number;
}

export function costMicroUsd(u: Usage): number {
  return u.input * MICRO_USD_PER_INPUT + u.output * MICRO_USD_PER_OUTPUT;
}

export interface Caps {
  dailyUsd: number;
  monthlyUsd: number;
}

const today = () => new Date().toISOString().slice(0, 10);

/** Which cap, if any, has been reached. */
export async function capReached(db: D1Database, caps: Caps): Promise<"day" | "month" | null> {
  const day = today();
  const row = await db
    .prepare("SELECT COALESCE(SUM(CASE WHEN day=? THEN micro_usd END),0) AS d, COALESCE(SUM(micro_usd),0) AS m FROM ai_spend WHERE day LIKE ?")
    .bind(day, `${day.slice(0, 7)}-%`)
    .first<{ d: number; m: number }>();
  if ((row?.m ?? 0) >= caps.monthlyUsd * 1e6) return "month";
  if ((row?.d ?? 0) >= caps.dailyUsd * 1e6) return "day";
  return null;
}

export async function recordSpend(db: D1Database, usage: Usage) {
  await db
    .prepare("INSERT INTO ai_spend (day,calls,micro_usd) VALUES (?,1,?) ON CONFLICT(day) DO UPDATE SET calls=calls+1, micro_usd=micro_usd+excluded.micro_usd")
    .bind(today(), costMicroUsd(usage))
    .run();
}

export function capsFrom(env: { AI_DAILY_DOLLARS?: string; AI_MONTHLY_DOLLARS?: string }): Caps {
  const num = (v: string | undefined, d: number) => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : d);
  return { dailyUsd: num(env.AI_DAILY_DOLLARS, 2), monthlyUsd: num(env.AI_MONTHLY_DOLLARS, 15) };
}
