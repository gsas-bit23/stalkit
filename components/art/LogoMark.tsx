/** Stalkit's mark: a side-eye. Glances when its link (a `group`) is hovered. Same drawing as app/icon.png. */
export function LogoMark({ className = "size-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 96 96" aria-hidden="true" className={`logo-mark shrink-0 ${className}`}>
      <rect width="96" height="96" rx="24" fill="#7C5CFF" />
      <path d="M18 50 Q48 24 78 50 Q48 76 18 50Z" fill="#fff" />
      <circle className="logo-pupil" cx="57" cy="54" r="10" fill="#19143A" />
      <path className="logo-lid" d="M17 50 Q48 22 79 50 Q48 40 17 50Z" fill="#6240EB" />
    </svg>
  );
}
