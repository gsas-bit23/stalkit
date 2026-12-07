"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  collapseRows,
  formatChange,
  formatCompactUsd,
  formatFunding,
  formatPrice,
  sortMarketRows,
} from "./format";
import styles from "./markets-table.module.css";
import type { MarketRow, MarketsTableProps, SortDirection, SortKey } from "./types";

type FlashToken = "up-a" | "up-b" | "down-a" | "down-b";
type RowFlashState = {
  mark?: FlashToken;
  change?: FlashToken;
};

/**
 * Tracks per-cell value changes for mark price and 24h change.
 * Alternates between "-a" and "-b" keyframes so CSS animations restart cleanly
 * with zero DOM remounts and zero layout thrash.
 */
function useCellFlashes(rows: MarketRow[]): Record<string, RowFlashState> {
  const prevRef = useRef<Map<string, { mark: number | null; change: number | null }>>(new Map());
  const seqRef = useRef<Map<string, number>>(new Map());
  const [flashes, setFlashes] = useState<Record<string, RowFlashState>>({});

  useEffect(() => {
    const updates: Record<string, RowFlashState> = {};
    let changed = false;

    for (const row of rows) {
      const prev = prevRef.current.get(row.symbol);
      if (prev) {
        let markFlash: FlashToken | undefined;
        let changeFlash: FlashToken | undefined;

        if (row.mark !== null && prev.mark !== null && row.mark !== prev.mark) {
          const k = `${row.symbol}:mark`;
          const n = (seqRef.current.get(k) ?? 0) + 1;
          seqRef.current.set(k, n);
          const dir = row.mark > prev.mark ? "up" : "down";
          markFlash = `${dir}-${n % 2 === 0 ? "a" : "b"}` as FlashToken;
        }

        if (row.change24h !== null && prev.change !== null && row.change24h !== prev.change) {
          const k = `${row.symbol}:change`;
          const n = (seqRef.current.get(k) ?? 0) + 1;
          seqRef.current.set(k, n);
          const dir = row.change24h > prev.change ? "up" : "down";
          changeFlash = `${dir}-${n % 2 === 0 ? "a" : "b"}` as FlashToken;
        }

        if (markFlash || changeFlash) {
          updates[row.symbol] = { mark: markFlash, change: changeFlash };
          changed = true;
        }
      }
      prevRef.current.set(row.symbol, { mark: row.mark, change: row.change24h });
    }

    if (!changed) return;

    setFlashes((curr) => {
      const next = { ...curr };
      for (const [sym, u] of Object.entries(updates)) {
        next[sym] = {
          mark: u.mark ?? curr[sym]?.mark,
          change: u.change ?? curr[sym]?.change,
        };
      }
      return next;
    });

    // Clear reduced-motion static tint after the 600ms decay window
    const timer = setTimeout(() => {
      setFlashes((curr) => {
        const next = { ...curr };
        for (const [sym, u] of Object.entries(updates)) {
          const entry = next[sym];
          if (!entry) continue;
          const updated: RowFlashState = {
            mark: u.mark && entry.mark === u.mark ? undefined : entry.mark,
            change: u.change && entry.change === u.change ? undefined : entry.change,
          };
          if (!updated.mark && !updated.change) delete next[sym];
          else next[sym] = updated;
        }
        return next;
      });
    }, 650);

    return () => clearTimeout(timer);
  }, [rows]);

  return flashes;
}

function TokenAvatar({ symbol, icon }: { symbol: string; icon?: string }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [icon]);

  if (icon && !failed) {
    return (
      <img
        src={icon}
        alt=""
        width={34}
        height={34}
        loading="eager"
        onError={() => setFailed(true)}
        className={styles.avatar}
      />
    );
  }
  return (
    <span className={styles.avatarFallback} aria-hidden="true">
      {symbol.slice(0, 3)}
    </span>
  );
}

function StatusChip({ status, note }: { status?: MarketRow["status"]; note?: string }) {
  if (!status || status === "live") return null;
  if (status === "paused") {
    return (
      <span className={`${styles.statusChip} ${styles.statusPaused}`} title={note ?? "Paused"}>
        Paused
      </span>
    );
  }
  if (status === "rollup-only") {
    return (
      <span className={`${styles.statusChip} ${styles.statusStandard}`} title={note ?? "MagicBlock Fast and Private only"}>
        Fast / Private only
      </span>
    );
  }
  return (
    <span
      className={`${styles.statusChip} ${styles.statusStandard}`}
      title={note ?? "Standard mode only"}
    >
      Standard only
    </span>
  );
}

const SORTABLE_COLUMNS: { key: SortKey; label: string; shortLabel: string }[] = [
  { key: "mark", label: "Mark price", shortLabel: "Mark" },
  { key: "change24h", label: "24h change", shortLabel: "24h" },
  { key: "volume24h", label: "24h volume", shortLabel: "Volume" },
  { key: "openInterest", label: "Open interest", shortLabel: "OI" },
  { key: "funding", label: "Funding", shortLabel: "Funding" },
];

export function MarketsTable({
  rows,
  onTrade,
  selected,
  onSelect,
  loading = false,
  variant = "full",
  stickyTop,
  toolbar,
  children,
  seeAllSlot,
  seeAllHref = "/trade",
  className = "",
  caption = "Stalkit live perpetual markets",
  collapsedRows,
  surface = "light",
}: MarketsTableProps) {
  const [expanded, setExpanded] = useState(false);
  const isTeaser = variant === "teaser";
  const [internalSelected, setInternalSelected] = useState<string | undefined>(selected);
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDirection>("desc");
  const [isStuck, setIsStuck] = useState(false);

  // One-time row entrance: true only on the first transition into populated rows.
  const hasEnteredRef = useRef(false);
  const [animateEnter, setAnimateEnter] = useState(false);

  useEffect(() => {
    if (!loading && rows.length > 0 && !hasEnteredRef.current) {
      hasEnteredRef.current = true;
      setAnimateEnter(true);
      const t = setTimeout(() => setAnimateEnter(false), 600);
      return () => clearTimeout(t);
    }
  }, [loading, rows.length]);

  const activeSelected = selected !== undefined ? selected : internalSelected;

  const handleRowSelect = (symbol: string) => {
    if (rows.find((r) => r.symbol === symbol)?.status === "paused") return;
    if (selected === undefined) setInternalSelected(symbol);
    onSelect?.(symbol);
  };

  // Sticky header sentinel observer
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const offset = stickyTop ?? 64;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setIsStuck(!entry.isIntersecting && entry.boundingClientRect.top <= offset + 2);
      },
      {
        rootMargin: `-${offset}px 0px 0px 0px`,
        threshold: [0, 1],
      },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [stickyTop]);

  const handleSort = (key: SortKey) => {
    if (isTeaser) return;
    if (sortKey === key) {
      if (sortDir === "desc") setSortDir("asc");
      else {
        setSortKey(null);
        setSortDir("desc");
      }
    } else {
      setSortKey(key);
      setSortDir("desc");
    }
  };

  const displayRows = useMemo(() => {
    if (isTeaser) return rows.slice(0, 4);
    const sorted = sortMarketRows(rows, sortKey, sortDir);
    return collapsedRows && !expanded ? collapseRows(sorted, collapsedRows, activeSelected) : sorted;
  }, [rows, isTeaser, sortKey, sortDir, collapsedRows, expanded, activeSelected]);
  const canCollapse = !isTeaser && !!collapsedRows && rows.length > collapsedRows;

  const flashes = useCellFlashes(displayRows);

  const rootStyle: CSSProperties | undefined =
    stickyTop !== undefined
      ? ({ "--mt-sticky-top": `${stickyTop}px` } as CSSProperties)
      : undefined;

  const toolbarContent = toolbar ?? children;
  const hasFooter = isTeaser || canCollapse;
  const skeletonCount = isTeaser ? 4 : 6;

  return (
    <div
      className={`${styles.root} ${className}`}
      style={rootStyle}
      data-stuck={isStuck ? "true" : "false"}
      data-has-footer={hasFooter ? "true" : "false"}
      data-surface={surface}
    >
      {toolbarContent && <div className={styles.toolbar}>{toolbarContent}</div>}

      <div ref={sentinelRef} className={styles.sentinel} aria-hidden="true" />

      <div className={styles.card}>
        {/* Desktop & tablet semantic table (>= 640px) */}
        <div className={styles.desktopWrap}>
          <table className={styles.table}>
            <caption className={styles.srOnly}>{caption}</caption>
            <thead>
              <tr>
                <th scope="col" className={styles.th}>
                  Market
                </th>
                {SORTABLE_COLUMNS.map((col) => {
                  const active = !isTeaser && sortKey === col.key;
                  const ariaSort: "ascending" | "descending" | "none" | undefined = isTeaser
                    ? undefined
                    : active
                      ? sortDir === "asc"
                        ? "ascending"
                        : "descending"
                      : "none";
                  return (
                    <th
                      key={col.key}
                      scope="col"
                      className={`${styles.th} ${styles.thNum}`}
                      aria-sort={ariaSort}
                    >
                      {isTeaser ? (
                        col.label
                      ) : (
                        <button
                          type="button"
                          className={styles.sortBtn}
                          data-active={active ? "true" : "false"}
                          onClick={() => handleSort(col.key)}
                        >
                          <span>{col.label}</span>
                          <span className={styles.sortCaret} aria-hidden="true">
                            {active ? (sortDir === "asc" ? "▲" : "▼") : "⇅"}
                          </span>
                        </button>
                      )}
                    </th>
                  );
                })}
                <th scope="col" className={styles.th}>
                  <span className={styles.srOnly}>Action</span>
                </th>
              </tr>
            </thead>
            <tbody className={styles.tbody}>
              {loading ? (
                Array.from({ length: skeletonCount }).map((_, idx) => (
                  <tr key={`skel-${idx}`} aria-hidden="true">
                    <td className={styles.td}>
                      <div className={styles.marketCell}>
                        <span className={`${styles.skel} ${styles.skelCircle}`} />
                        <div className={styles.marketText}>
                          <span className={styles.skel} style={{ width: 92, height: 14 }} />
                          <span className={styles.skel} style={{ width: 42, height: 11, marginTop: 4 }} />
                        </div>
                      </div>
                    </td>
                    <td className={`${styles.td} ${styles.tdNum}`}>
                      <span className={styles.skel} style={{ width: 76, height: 16 }} />
                    </td>
                    <td className={`${styles.td} ${styles.tdNum}`}>
                      <span className={styles.skel} style={{ width: 68, height: 22, borderRadius: 9999 }} />
                    </td>
                    <td className={`${styles.td} ${styles.tdNum}`}>
                      <span className={styles.skel} style={{ width: 64, height: 16 }} />
                    </td>
                    <td className={`${styles.td} ${styles.tdNum}`}>
                      <span className={styles.skel} style={{ width: 58, height: 16 }} />
                    </td>
                    <td className={`${styles.td} ${styles.tdNum}`}>
                      <span className={styles.skel} style={{ width: 40, height: 16 }} />
                    </td>
                    <td className={styles.td}>
                      <span className={styles.skel} style={{ width: 70, height: 34, borderRadius: 9999 }} />
                    </td>
                  </tr>
                ))
              ) : displayRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className={styles.emptyState}>
                    No markets match the current filter.
                  </td>
                </tr>
              ) : (
                displayRows.map((row, idx) => {
                  const isSelected = activeSelected === row.symbol;
                  const isPaused = row.status === "paused";
                  const change = formatChange(row.change24h);
                  const funding = formatFunding(row.funding);
                  const rowFlash = flashes[row.symbol];

                  return (
                    <tr
                      key={row.symbol}
                      className={`${styles.tr} ${animateEnter ? styles.rowEnter : ""}`}
                      style={
                        animateEnter
                          ? { animationDelay: `${Math.min(idx, 6) * 28}ms` }
                          : undefined
                      }
                      data-symbol={row.symbol}
                      data-status={row.status ?? "live"}
                      data-selected={isSelected ? "true" : "false"}
                      data-paused={isPaused ? "true" : "false"}
                      onClick={() => handleRowSelect(row.symbol)}
                    >
                      <td className={styles.td}>
                        <div className={styles.marketCell}>
                          <TokenAvatar symbol={row.symbol} icon={row.icon} />
                          <div className={styles.marketText}>
                            <div className={styles.marketNameRow}>
                              <span className={styles.marketName}>{row.name}</span>
                              <StatusChip status={row.status} note={row.statusNote} />
                            </div>
                            <span className={styles.marketSymbol}>{row.symbol}-PERP</span>
                          </div>
                        </div>
                      </td>

                      <td className={styles.tdNum + " " + styles.td}>
                        <span
                          className={styles.flashSpan}
                          data-flash={rowFlash?.mark}
                        >
                          {formatPrice(row.mark)}
                        </span>
                      </td>

                      <td className={styles.tdNum + " " + styles.td}>
                        <span
                          className={`${styles.changePill} ${
                            change.direction === "up"
                              ? styles.changeUp
                              : change.direction === "down"
                                ? styles.changeDown
                                : styles.changeFlat
                          }`}
                          data-flash={rowFlash?.change}
                          aria-label={change.ariaLabel}
                        >
                          {change.chevron && (
                            <span className={styles.chevron} aria-hidden="true">
                              {change.chevron}
                            </span>
                          )}
                          <span>{change.text}</span>
                        </span>
                      </td>

                      <td
                        className={`${styles.td} ${styles.tdNum} ${
                          row.volume24h === null ? styles.tdMuted : ""
                        }`}
                      >
                        {formatCompactUsd(row.volume24h)}
                      </td>

                      <td
                        className={`${styles.td} ${styles.tdNum} ${
                          row.openInterest === null ? styles.tdMuted : ""
                        }`}
                      >
                        {formatCompactUsd(row.openInterest)}
                      </td>

                      <td className={`${styles.td} ${styles.tdNum}`}>
                        {funding.available ? (
                          <span className={styles.fundingCell}>
                            <span
                              className={`${styles.fundingRate} ${
                                funding.direction === "up"
                                  ? styles.fundingUp
                                  : funding.direction === "down"
                                    ? styles.fundingDown
                                    : styles.tdMuted
                              }`}
                            >
                              {funding.text}
                            </span>
                            <span className={styles.fundingSub}>{funding.note}</span>
                          </span>
                        ) : (
                          <span
                            className={styles.fundingDash}
                            title={funding.note}
                            aria-label={funding.note}
                          >
                            {funding.text}
                          </span>
                        )}
                      </td>

                      <td className={styles.td}>
                        <button
                          type="button"
                          className={styles.tradeBtn}
                          disabled={isPaused}
                          title={isPaused ? (row.statusNote ?? "Market paused") : `Trade ${row.symbol}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onTrade(row.symbol);
                          }}
                        >
                          {isPaused ? "Paused" : "Trade"}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Mobile stacked card-row layout (< 640px) */}
        <div className={styles.mobileWrap}>
          {!isTeaser && !loading && displayRows.length > 0 && (
            <div className={styles.mobileSortBar} role="group" aria-label="Sort markets">
              <span className={styles.mobileSortLabel}>Sort</span>
              {SORTABLE_COLUMNS.slice(0, 4).map((col) => {
                const active = sortKey === col.key;
                return (
                  <button
                    key={col.key}
                    type="button"
                    className={styles.mobileSortChip}
                    data-active={active ? "true" : "false"}
                    aria-pressed={active}
                    onClick={() => handleSort(col.key)}
                  >
                    <span>{col.shortLabel}</span>
                    {active && <span aria-hidden="true">{sortDir === "asc" ? "▲" : "▼"}</span>}
                  </button>
                );
              })}
            </div>
          )}

          {loading ? (
            <ul className={styles.mobileList} aria-hidden="true">
              {Array.from({ length: skeletonCount }).map((_, idx) => (
                <li key={`mskel-${idx}`} className={styles.mobileCard}>
                  <div className={styles.mobileLine1}>
                    <div className={styles.marketCell}>
                      <span className={`${styles.skel} ${styles.skelCircle}`} />
                      <div className={styles.marketText}>
                        <span className={styles.skel} style={{ width: 84, height: 14 }} />
                        <span className={styles.skel} style={{ width: 44, height: 11, marginTop: 4 }} />
                      </div>
                    </div>
                    <div className={styles.mobilePriceCol}>
                      <span className={styles.skel} style={{ width: 72, height: 16 }} />
                      <span className={styles.skel} style={{ width: 58, height: 20, borderRadius: 9999 }} />
                    </div>
                  </div>
                  <div className={styles.mobileLine2}>
                    <span className={styles.skel} style={{ width: 150, height: 26 }} />
                    <span className={styles.skel} style={{ width: 84, height: 44, borderRadius: 9999 }} />
                  </div>
                </li>
              ))}
            </ul>
          ) : displayRows.length === 0 ? (
            <div className={styles.emptyState}>No markets match the current filter.</div>
          ) : (
            <ul className={styles.mobileList} aria-label={caption}>
              {displayRows.map((row, idx) => {
                const isSelected = activeSelected === row.symbol;
                const isPaused = row.status === "paused";
                const change = formatChange(row.change24h);
                const funding = formatFunding(row.funding);
                const rowFlash = flashes[row.symbol];

                return (
                  <li
                    key={row.symbol}
                    className={`${styles.mobileCard} ${animateEnter ? styles.rowEnter : ""}`}
                    style={
                      animateEnter
                        ? { animationDelay: `${Math.min(idx, 6) * 28}ms` }
                        : undefined
                    }
                    data-symbol={row.symbol}
                    data-status={row.status ?? "live"}
                    data-selected={isSelected ? "true" : "false"}
                    data-paused={isPaused ? "true" : "false"}
                    onClick={() => handleRowSelect(row.symbol)}
                  >
                    <div className={styles.mobileLine1}>
                      <div className={styles.marketCell}>
                        <TokenAvatar symbol={row.symbol} icon={row.icon} />
                        <div className={styles.marketText}>
                          <div className={styles.marketNameRow}>
                            <span className={styles.marketName}>{row.symbol}</span>
                            <StatusChip status={row.status} note={row.statusNote} />
                          </div>
                          <span className={styles.marketSymbol}>{row.name}</span>
                        </div>
                      </div>

                      <div className={styles.mobilePriceCol}>
                        <span
                          className={`${styles.mobileMark} ${styles.flashSpan}`}
                          data-flash={rowFlash?.mark}
                        >
                          {formatPrice(row.mark)}
                        </span>
                        <span
                          className={`${styles.changePill} ${
                            change.direction === "up"
                              ? styles.changeUp
                              : change.direction === "down"
                                ? styles.changeDown
                                : styles.changeFlat
                          }`}
                          data-flash={rowFlash?.change}
                          aria-label={change.ariaLabel}
                        >
                          {change.chevron && (
                            <span className={styles.chevron} aria-hidden="true">
                              {change.chevron}
                            </span>
                          )}
                          <span>{change.text}</span>
                        </span>
                      </div>
                    </div>

                    <div className={styles.mobileLine2}>
                      <div className={styles.mobileStats}>
                        <div className={styles.mobileStat}>
                          <span className={styles.mobileStatLabel}>24h Vol</span>
                          <span className={styles.mobileStatVal}>
                            {formatCompactUsd(row.volume24h)}
                          </span>
                        </div>
                        <div className={styles.mobileStat}>
                          <span className={styles.mobileStatLabel}>OI</span>
                          <span className={styles.mobileStatVal}>
                            {formatCompactUsd(row.openInterest)}
                          </span>
                        </div>
                        <div className={styles.mobileStat}>
                          <span className={styles.mobileStatLabel}>Funding</span>
                          <span
                            className={styles.mobileStatVal}
                            title={funding.note}
                            aria-label={funding.note}
                          >
                            {funding.text}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        className={`${styles.tradeBtn} ${styles.mobileTradeBtn}`}
                        disabled={isPaused}
                        title={isPaused ? (row.statusNote ?? "Market paused") : `Trade ${row.symbol}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onTrade(row.symbol);
                        }}
                      >
                        {isPaused ? "Paused" : "Trade"}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {canCollapse && !loading && (
          <div className={styles.teaserFooter}>
            <span className={styles.teaserHint}>
              Showing {displayRows.length} of {rows.length} perpetual markets
            </span>
            <button
              type="button"
              className={styles.seeAllLink}
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? "Show fewer" : `Show all ${rows.length} markets`}
            </button>
          </div>
        )}

        {/* Teaser variant footer */}
        {isTeaser && (
          <div className={styles.teaserFooter}>
            <span className={styles.teaserHint}>
              Showing {Math.min(4, rows.length)} of {rows.length} perpetual markets
            </span>
            {seeAllSlot ?? (
              <Link href={seeAllHref} className={styles.seeAllLink}>
                See all markets <span aria-hidden="true">→</span>
              </Link>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
