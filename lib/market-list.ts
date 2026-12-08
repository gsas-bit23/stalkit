/** Live market names and leverage straight from lib/markets.json, without the Anchor client, so the landing page
 *  can count and list markets without hard-coding them. */
import catalog from "./markets.json";

type Entry = { symbol: string; maxLeverage: number; paused?: boolean; rollupOnly?: boolean };
const DISPLAY: Record<string, string> = { JITOSOL: "JitoSOL", MSOL: "mSOL" };

export const LIVE_MARKET_LIST = (catalog as Entry[])
  .filter((m) => !m.paused)
  .map((m) => ({ sym: DISPLAY[m.symbol] ?? m.symbol, lev: `${m.maxLeverage}x`, rollupOnly: !!m.rollupOnly }));
export const LIVE_MARKET_COUNT = LIVE_MARKET_LIST.length;
