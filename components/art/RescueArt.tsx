/** Backup-wallet rescue: a position card flies from the compromised wallet to the backup. */
const P = "#7C5CFF", PL = "#B8A6FF", INK = "var(--color-ink)", LINE = "var(--color-line)", CARD = "var(--color-panel)";
const T = { fontFamily: "var(--font-jakarta), sans-serif" };

export function RescueArt({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 25 320 265" aria-hidden="true" className={`rescue-art ${className}`}>
      <rect x="10" y="40" width="130" height="92" rx="16" fill={CARD} stroke={LINE} strokeWidth="3" />
      <text x="26" y="70" fill={INK} style={{ ...T, fontSize: 15, fontWeight: 700 }}>Main wallet</text>
      <rect x="26" y="84" width="60" height="9" rx="4.5" fill={LINE} />
      <text x="26" y="118" fill="var(--color-down)" style={{ ...T, fontSize: 12 }}>Key stolen?</text>
      <g className="rescue-alert">
        <circle cx="136" cy="44" r="12" fill="#FF6B6B" />
        <path d="M136 37 V45 M136 50 V51" stroke="#fff" strokeWidth="3" strokeLinecap="round" />
      </g>

      <rect x="180" y="188" width="130" height="92" rx="16" fill={CARD} stroke={P} strokeWidth="3" />
      <text x="196" y="218" fill={INK} style={{ ...T, fontSize: 15, fontWeight: 700 }}>Backup</text>
      <path className="rescue-shield" d="M286 206 L298 210 V220 C298 228 292 232 286 235 C280 232 274 228 274 220 V210Z" fill="#2FBF8A" />
      <rect x="196" y="232" width="60" height="9" rx="4.5" fill={LINE} />
      <text x="196" y="266" fill="var(--color-up)" style={{ ...T, fontSize: 12 }}>Rescued</text>

      <path d="M80 140 C80 210 130 236 172 236" stroke={PL} strokeWidth="4" strokeDasharray="2 10" strokeLinecap="round" fill="none" />
      <path d="M164 228 L176 236 L164 244" stroke={PL} strokeWidth="4" fill="none" strokeLinecap="round" strokeLinejoin="round" />

      <g className="rescue-card">
        <g transform="translate(104 168) rotate(-8)">
          <rect width="64" height="42" rx="9" fill={P} />
          <text x="10" y="18" fill="#fff" style={{ ...T, fontSize: 11, fontWeight: 700 }}>SOL 5x</text>
          <rect x="10" y="26" width="38" height="6" rx="3" fill={PL} />
        </g>
      </g>
    </svg>
  );
}
