"use client";
import { useEffect, useRef, useState } from "react";
import { CandlestickSeries, createChart, LineStyle, type CandlestickData, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import type { Market, Position } from "@/lib/perp";
import { liquidationPrice } from "@/lib/perp";
import { withProbeSignal } from "@/lib/probe-abort";
import { price$ } from "./ui";
import { useTheme } from "./theme";

const COLORS = {
  light: { UP: "#0A7557", DOWN: "#D13F5E", PANEL: "#FFFFFF", LINE: "#EDE8FA", DIM: "#5E5A7C", ENTRY: "#6240EB", WARN: "#B7791F" },
  dark: { UP: "#3DD6A3", DOWN: "#FF7593", PANEL: "#17132B", LINE: "#262043", DIM: "#A7A2C8", ENTRY: "#A893FF", WARN: "#F0B04A" },
} as const;
const RANGES = { "15m": 900, "1h": 3600, "6h": 21600 } as const;

export function Chart({ market, positions }: { market: Market; positions: Position[] }) {
  const box = useRef<HTMLDivElement>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const [range, setRange] = useState<keyof typeof RANGES>("15m");
  const [bar, setBar] = useState<CandlestickData | null>(null);
  const [failed, setFailed] = useState(false);
  const theme = useTheme();

  useEffect(() => {
    setBar(null);
    if (!market.chart) return;
    const { UP, DOWN, PANEL, LINE, DIM } = COLORS[theme];
    const chart = createChart(box.current!, {
      autoSize: true,
      layout: { background: { color: PANEL }, textColor: DIM, fontFamily: "inherit" },
      grid: { vertLines: { visible: false }, horzLines: { color: LINE } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true },
    });
    // Rising candles are hollow, falling ones solid, so direction never depends on colour alone.
    const s = chart.addSeries(CandlestickSeries, {
      upColor: PANEL,
      borderUpColor: UP,
      wickUpColor: UP,
      downColor: DOWN,
      borderDownColor: DOWN,
      wickDownColor: DOWN,
    });
    series.current = s;
    let last: CandlestickData | null = null, live = true;
    const ctl = new AbortController();
    const load = () => fetch(`https://api.exchange.coinbase.com/products/${market.chart}/candles?granularity=${RANGES[range]}`, { signal: withProbeSignal(ctl.signal) })
      .then((r) => r.json())
      .then((rows: number[][]) => {
        if (!live) return;
        const data = rows.map(([time, low, high, open, close]) => ({ time: time as UTCTimestamp, low, high, open, close })).reverse();
        const last$ = data.at(-1)?.close ?? 1, precision = last$ >= 1 ? 2 : Math.min(10, 3 - Math.floor(Math.log10(last$)));
        s.applyOptions({ priceFormat: { type: "price", precision, minMove: 10 ** -precision } });
        s.setData(data); last = data.at(-1) ?? null; setBar(last); setFailed(false);
      }).catch(() => live && setFailed(true));
    load().then(() => live && chart.timeScale().setVisibleLogicalRange({ from: s.data().length - 110, to: s.data().length + 3 }));
    const t = setInterval(load, 30_000);
    chart.subscribeCrosshairMove((e) => setBar((e.seriesData.get(s) as CandlestickData) ?? last));
    return () => { live = false; ctl.abort(); clearInterval(t); chart.remove(); series.current = null; };
  }, [range, market, theme]);

  useEffect(() => {
    const s = series.current;
    if (!s) return;
    const { ENTRY, WARN } = COLORS[theme];
    const lines = positions.slice(0, 3).flatMap((p) => [
      s.createPriceLine({ price: p.entry, color: ENTRY, lineWidth: 1, lineStyle: LineStyle.Dashed, title: `${p.long ? "Long" : "Short"} entry` }),
      s.createPriceLine({ price: liquidationPrice(p), color: WARN, lineWidth: 1, lineStyle: LineStyle.Dashed, title: "Liquidation" }),
    ]);
    return () => { if (series.current === s) lines.forEach((l) => s.removePriceLine(l)); };
  }, [positions, range, market, theme]);

  if (!market.chart) {
    return (
      <div className="rounded-2xl border border-line/70 bg-bg/70 px-6 py-14 text-center text-sm text-dim">
        There is no price history chart for {market.symbol}. Trades use the Pyth price above.
      </div>
    );
  }

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 rounded-full border border-line bg-bg p-1">
          {(Object.keys(RANGES) as (keyof typeof RANGES)[]).map((r) => (
            <button
              key={r}
              onClick={() => setRange(r)}
              className={`min-h-[44px] min-w-[44px] rounded-full px-3 text-xs font-semibold transition-all lg:min-h-[36px] lg:min-w-0 ${
                r === range ? "studio-pill-active text-ink" : "text-dim hover:text-ink"
              }`}
            >
              {r}
            </button>
          ))}
        </div>
        {bar && (
          <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-sm text-dim">
            <span>O <b className="font-medium text-ink">{price$(bar.open)}</b></span>
            <span>H <b className="font-medium text-ink">{price$(bar.high)}</b></span>
            <span>L <b className="font-medium text-ink">{price$(bar.low)}</b></span>
            <span>C <b className="font-medium text-ink">{price$(bar.close)}</b></span>
          </div>
        )}
      </div>
      <div className="overflow-hidden rounded-2xl border border-line/80 bg-panel p-1">
        <div ref={box} className="h-[380px] sm:h-[400px]" aria-label={`${market.symbol}/USD price chart`} />
      </div>
      <p className="mt-2.5 text-xs text-dim">
        {failed ? "Chart history is unavailable right now. Trading is unaffected." : "Chart history from Coinbase. All trades use the Pyth price above."}
      </p>
    </div>
  );
}
