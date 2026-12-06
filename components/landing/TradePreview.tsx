"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { MobileDisclosure } from "./MobileDisclosure";

const PREVIEW_MARKETS = {
  SOL: { price: 142.38, maxLev: 10 },
  BTC: { price: 89420.5, maxLev: 10 },
  ETH: { price: 3184.2, maxLev: 10 },
  JITOSOL: { price: 164.12, maxLev: 5 },
  JUP: { price: 0.94, maxLev: 5 },
  PYTH: { price: 0.42, maxLev: 5 },
  JTO: { price: 2.86, maxLev: 5 },
} as const;

type MarketSym = keyof typeof PREVIEW_MARKETS;
const SYMBOLS = Object.keys(PREVIEW_MARKETS) as MarketSym[];

function fmtPrice(p: number): string {
  if (p >= 1000) {
    return `$${p.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }
  if (p >= 10) return `$${p.toFixed(2)}`;
  return `$${p.toFixed(3)}`;
}

export function TradePreview() {
  const [sym, setSym] = useState<MarketSym>("SOL");
  const [side, setSide] = useState<"long" | "short">("long");
  const [margin, setMargin] = useState<number>(250);
  const [leverage, setLeverage] = useState<number>(5);
  const [priceAge, setPriceAge] = useState<number>(2);

  const market = PREVIEW_MARKETS[sym];
  const clampedLev = Math.min(leverage, market.maxLev);
  const safeMargin = Math.max(10, Number.isFinite(margin) ? margin : 250);
  const sizeUsd = safeMargin * clampedLev;
  const fee = sizeUsd * 0.001;
  const maint = 0.05;
  const liqFactor = side === "long" ? 1 - (1 / clampedLev - maint) : 1 + (1 / clampedLev - maint);
  const liqPrice = Math.max(0.01, market.price * liqFactor);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => {
      if (document.hidden) return;
      setPriceAge((prev) => (prev >= 4 ? 0 : prev + 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const handleSelectMarket = (nextSym: MarketSym) => {
    setSym(nextSym);
    if (leverage > PREVIEW_MARKETS[nextSym].maxLev) {
      setLeverage(PREVIEW_MARKETS[nextSym].maxLev);
    }
  };

  return (
    <div className="app-frame holo-reveal">
      {/* Top market tabs + live mark price & age */}
      <div className="app-topbar">
        <div className="market-tabs" role="tablist" aria-label="Perp markets">
          {SYMBOLS.map((s) => (
            <button
              key={s}
              type="button"
              role="tab"
              aria-selected={sym === s}
              className={sym === s ? "market-tab is-active" : "market-tab"}
              onClick={() => handleSelectMarket(s)}
            >
              {s}
            </button>
          ))}
        </div>

        <div className="mark-strip">
          <strong className="mono">{sym}-PERP</strong>
          <span className="mark-price">{fmtPrice(market.price)}</span>
          <span className="mini-pill mini-pill--green">price age {priceAge} s</span>
          <span className="mini-pill mini-pill--cyan">Mainnet Pyth</span>
          <span className="mini-pill mini-pill--green">MagicBlock · Fast</span>
        </div>
      </div>

      {/* Chart + Order Panel */}
      <div className="trade-main">
        <div className="chart-pane">
          <div className="chart-header">
            <span className="mono muted" style={{ fontSize: "0.74rem" }}>
              15m · Oracle Mark Feed (Sample data)
            </span>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <span className="mini-pill">0.1% fee</span>
              <span className="mini-pill">5% maint.</span>
            </div>
          </div>

          <div className="chart-svg-wrap" aria-label="Deterministic sample price chart">
            <svg
              viewBox="0 0 680 320"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              role="img"
              aria-label="Sample candlestick and mark price chart"
            >
              <defs>
                <linearGradient
                  id="holoChartStroke"
                  x1="0"
                  y1="0"
                  x2="680"
                  y2="0"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0%" stopColor="#9945FF" />
                  <stop offset="35%" stopColor="#FF6BD6" />
                  <stop offset="70%" stopColor="#5BE9FF" />
                  <stop offset="100%" stopColor="#14F195" />
                </linearGradient>
                <linearGradient
                  id="holoChartArea"
                  x1="0"
                  y1="40"
                  x2="0"
                  y2="300"
                  gradientUnits="userSpaceOnUse"
                >
                  <stop offset="0%" stopColor="#5BE9FF" stopOpacity="0.22" />
                  <stop offset="100%" stopColor="#06060C" stopOpacity="0" />
                </linearGradient>
              </defs>

              <g stroke="rgba(255,255,255,0.07)" strokeWidth="1">
                <line x1="0" y1="60" x2="680" y2="60" />
                <line x1="0" y1="130" x2="680" y2="130" />
                <line x1="0" y1="200" x2="680" y2="200" />
                <line x1="0" y1="270" x2="680" y2="270" />
              </g>

              <g opacity="0.88">
                <line x1="42" y1="215" x2="42" y2="262" stroke="#14F195" strokeWidth="2" />
                <rect x="35" y="226" width="14" height="24" rx="2" fill="#14F195" />
                <line x1="84" y1="192" x2="84" y2="240" stroke="#14F195" strokeWidth="2" />
                <rect x="77" y="204" width="14" height="24" rx="2" fill="#14F195" />
                <line x1="126" y1="198" x2="126" y2="236" stroke="#FF4D79" strokeWidth="2" />
                <rect x="119" y="206" width="14" height="20" rx="2" fill="#FF4D79" />
                <line x1="168" y1="175" x2="168" y2="225" stroke="#14F195" strokeWidth="2" />
                <rect x="161" y="185" width="14" height="28" rx="2" fill="#14F195" />
                <line x1="210" y1="158" x2="210" y2="202" stroke="#14F195" strokeWidth="2" />
                <rect x="203" y="168" width="14" height="22" rx="2" fill="#14F195" />
                <line x1="252" y1="162" x2="252" y2="206" stroke="#FF4D79" strokeWidth="2" />
                <rect x="245" y="170" width="14" height="24" rx="2" fill="#FF4D79" />
                <line x1="294" y1="148" x2="294" y2="195" stroke="#14F195" strokeWidth="2" />
                <rect x="287" y="156" width="14" height="26" rx="2" fill="#14F195" />
                <line x1="336" y1="130" x2="336" y2="176" stroke="#14F195" strokeWidth="2" />
                <rect x="329" y="140" width="14" height="24" rx="2" fill="#14F195" />
                <line x1="378" y1="136" x2="378" y2="180" stroke="#FF4D79" strokeWidth="2" />
                <rect x="371" y="144" width="14" height="22" rx="2" fill="#FF4D79" />
                <line x1="420" y1="114" x2="420" y2="164" stroke="#14F195" strokeWidth="2" />
                <rect x="413" y="122" width="14" height="30" rx="2" fill="#14F195" />
                <line x1="462" y1="100" x2="462" y2="146" stroke="#14F195" strokeWidth="2" />
                <rect x="455" y="110" width="14" height="24" rx="2" fill="#14F195" />
                <line x1="504" y1="108" x2="504" y2="152" stroke="#FF4D79" strokeWidth="2" />
                <rect x="497" y="118" width="14" height="22" rx="2" fill="#FF4D79" />
                <line x1="546" y1="86" x2="546" y2="138" stroke="#14F195" strokeWidth="2" />
                <rect x="539" y="96" width="14" height="28" rx="2" fill="#14F195" />
                <line x1="588" y1="74" x2="588" y2="118" stroke="#14F195" strokeWidth="2" />
                <rect x="581" y="84" width="14" height="22" rx="2" fill="#14F195" />
                <line x1="630" y1="68" x2="630" y2="108" stroke="#14F195" strokeWidth="2" />
                <rect x="623" y="76" width="14" height="20" rx="2" fill="#14F195" />
              </g>

              <path
                d="M 20 250 L 42 238 L 84 214 L 126 220 L 168 192 L 210 176 L 252 186 L 294 166 L 336 148 L 378 158 L 420 132 L 462 118 L 504 130 L 546 106 L 588 92 L 630 82 L 664 78 L 664 300 L 20 300 Z"
                fill="url(#holoChartArea)"
              />
              <path
                d="M 20 250 L 42 238 L 84 214 L 126 220 L 168 192 L 210 176 L 252 186 L 294 166 L 336 148 L 378 158 L 420 132 L 462 118 L 504 130 L 546 106 L 588 92 L 630 82 L 664 78"
                stroke="url(#holoChartStroke)"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <circle cx="664" cy="78" r="5" fill="#14F195" />
              <circle cx="664" cy="78" r="11" stroke="#14F195" strokeOpacity="0.4" strokeWidth="2" />
            </svg>
          </div>
        </div>

        {/* Order Panel */}
        <div className="order-pane">
          <div className="side-toggle">
            <button
              type="button"
              className={side === "long" ? "side-btn is-long" : "side-btn"}
              onClick={() => setSide("long")}
            >
              Long
            </button>
            <button
              type="button"
              className={side === "short" ? "side-btn is-short" : "side-btn"}
              onClick={() => setSide("short")}
            >
              Short
            </button>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="holo-order-margin">
              <span>Margin (Devnet mUSDC)</span>
              <span>Avail: 2,500 mUSDC</span>
            </label>
            <div className="input-box">
              <input
                id="holo-order-margin"
                type="number"
                value={margin}
                min={10}
                max={2500}
                step={10}
                onChange={(e) => setMargin(parseFloat(e.target.value) || 0)}
              />
              <span className="mono dim" style={{ fontSize: "0.74rem" }}>
                mUSDC
              </span>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="holo-order-lev">
              <span>Leverage (Isolated)</span>
              <strong style={{ color: "var(--h-cyan)" }}>{clampedLev}x</strong>
            </label>
            <input
              id="holo-order-lev"
              className="lev-slider"
              type="range"
              min={1}
              max={market.maxLev}
              value={clampedLev}
              onChange={(e) => setLeverage(parseInt(e.target.value, 10) || 1)}
            />
          </div>

          <div className="order-summary">
            <div className="kv-row">
              <span className="muted">Position size</span>
              <strong className="mono">
                ${sizeUsd.toLocaleString("en-US", { maximumFractionDigits: 0 })}
              </strong>
            </div>
            <div className="kv-row">
              <span className="muted">Entry price</span>
              <span className="mono">{fmtPrice(market.price)}</span>
            </div>
            <div className="kv-row">
              <span className="muted">Est. Liq. price</span>
              <span className="mono">{fmtPrice(liqPrice)}</span>
            </div>
            <div className="kv-row">
              <span className="muted">Fee</span>
              <span className="mono">${fee.toFixed(2)} (0.1%)</span>
            </div>
          </div>

          <Link
            href="/trade"
            className={side === "short" ? "order-submit is-short-mode" : "order-submit"}
          >
            {side === "long" ? `Open long ${sym}` : `Open short ${sym}`}
          </Link>

          <div className="session-note">
            <span className="pulse-dot" aria-hidden="true" />
            <span>Approved trading key active, expires in 6d 23h</span>
          </div>
        </div>
      </div>

      {/* Positions Table */}
      <MobileDisclosure
        label="Show sample open positions (3)"
        closeLabel="Hide sample positions"
      >
      <div className="positions-wrap">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
            marginBottom: "10px",
            flexWrap: "wrap",
          }}
        >
          <strong
            className="mono"
            style={{ fontSize: "0.76rem", textTransform: "uppercase", letterSpacing: "0.08em" }}
          >
            Open Positions (3)
          </strong>
          <span className="caption-sample">Sample data</span>
        </div>

        <table className="positions-table">
          <thead>
            <tr>
              <th>Market</th>
              <th>Side</th>
              <th>Size</th>
              <th>Entry</th>
              <th>Mark</th>
              <th>PnL</th>
              <th>Liq.</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <strong>SOL-PERP</strong>
              </td>
              <td>
                <span className="mini-pill mini-pill--green">LONG 5x</span>
              </td>
              <td>$2,000</td>
              <td>$139.10</td>
              <td>$142.38</td>
              <td className="pnl-pos">+$47.16 (+11.8%)</td>
              <td>$118.24</td>
              <td>
                <div className="tbl-actions">
                  <Link href="/trade" className="tbl-btn">
                    Close
                  </Link>
                  <Link href="/trade" className="tbl-btn">
                    Margin
                  </Link>
                  <Link href="/trade" className="tbl-btn tbl-btn--send">
                    Send to wallet
                  </Link>
                </div>
              </td>
            </tr>
            <tr>
              <td>
                <strong>BTC-PERP</strong>
              </td>
              <td>
                <span className="mini-pill mini-pill--pink">SHORT 4x</span>
              </td>
              <td>$1,600</td>
              <td>$90,120.00</td>
              <td>$89,420.50</td>
              <td className="pnl-pos">+$12.42 (+3.1%)</td>
              <td>$108,144.00</td>
              <td>
                <div className="tbl-actions">
                  <Link href="/trade" className="tbl-btn">
                    Close
                  </Link>
                  <Link href="/trade" className="tbl-btn">
                    Margin
                  </Link>
                  <Link href="/trade" className="tbl-btn tbl-btn--send">
                    Send
                  </Link>
                </div>
              </td>
            </tr>
            <tr className="row-pending">
              <td>
                <strong>JUP-PERP</strong>
              </td>
              <td>
                <span className="mini-pill mini-pill--purple">LONG 3x</span>
              </td>
              <td>$450</td>
              <td>$0.940</td>
              <td>$0.940</td>
              <td className="muted">Pending…</td>
              <td>$0.674</td>
              <td>
                <span className="mini-pill mini-pill--purple">Confirming (~1.3s Solana)</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      </MobileDisclosure>
    </div>
  );
}
