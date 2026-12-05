"use client";
import { useEffect, useRef, useState } from "react";
import { CandlestickSeries, createChart, LineStyle, type CandlestickData, type ISeriesApi, type UTCTimestamp } from "lightweight-charts";
import type { Market, Position } from "@/lib/perp";
import { liquidationPrice } from "@/lib/perp";
import { price$ } from "./ui";

const UP = "#199e8a", DOWN = "#e66767", PANEL = "#13131c", LINE = "#262637", DIM = "#9a9ab0";
const RANGES = { "15m": 900, "1h": 3600, "6h": 21600 } as const;

export function Chart({ market, positions }: { market: Market; positions: Position[] }) {
  const box = useRef<HTMLDivElement>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const [range, setRange] = useState<keyof typeof RANGES>("15m");
  const [bar, setBar] = useState<CandlestickData | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setBar(null);
    if (!market.chart) return;
    const chart = createChart(box.current!, {
      autoSize: true, layout: { background: { color: PANEL }, textColor: DIM, fontFamily: "inherit" },
      grid: { vertLines: { visible: false }, horzLines: { color: LINE } }, rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false, timeVisible: true },
    });
    // Rising candles are hollow, falling ones solid, so direction never depends on colour alone.
    const s = chart.addSeries(CandlestickSeries, { upColor: PANEL, borderUpColor: UP, wickUpColor: UP, downColor: DOWN, borderDownColor: DOWN, wickDownColor: DOWN });
    series.current = s;
    let last: CandlestickData | null = null, live = true;
    const load = () => fetch(`https://api.exchange.coinbase.com/products/${market.chart}/candles?granularity=${RANGES[range]}`)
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
    return () => { live = false; clearInterval(t); chart.remove(); series.current = null; };
  }, [range, market]);

  useEffect(() => {
    const s = series.current;
    if (!s) return;
    const lines = positions.slice(0, 3).flatMap((p) => [
      s.createPriceLine({ price: p.entry, color: DIM, lineWidth: 1, lineStyle: LineStyle.Dashed, title: `${p.long ? "Long" : "Short"} entry` }),
      s.createPriceLine({ price: liquidationPrice(p), color: "#e0a63a", lineWidth: 1, lineStyle: LineStyle.Dashed, title: "Liquidation" }),
    ]);
    return () => { if (series.current === s) lines.forEach((l) => s.removePriceLine(l)); };
  }, [positions, range, market]);

  if (!market.chart) return <p className="py-16 text-center text-sm text-dim">There is no price history chart for {market.symbol}. Trades use the Pyth price above.</p>;
  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center gap-4 text-xs text-dim">
        {(Object.keys(RANGES) as (keyof typeof RANGES)[]).map((r) => <button key={r} onClick={() => setRange(r)} className={r === range ? "font-semibold text-ink" : "hover:text-ink"}>{r}</button>)}
        {bar && <span>Open {price$(bar.open)} &nbsp;High {price$(bar.high)} &nbsp;Low {price$(bar.low)} &nbsp;Close {price$(bar.close)}</span>}
      </div>
      <div ref={box} className="h-[400px]" aria-label={`${market.symbol}/USD price chart`} />
      <p className="mt-2 text-xs text-dim">{failed ? "Chart history is unavailable right now. Trading is unaffected." : "Chart history from Coinbase. All trades use the Pyth price above."}</p>
    </div>
  );
}
