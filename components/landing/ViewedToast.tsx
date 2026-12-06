"use client";

import { useEffect, useState } from "react";

const VIEWERS = ["0x7a…c3", "4mKp…9eVx", "9rTz…2bWq"];

export function ViewedToast() {
  const [index, setIndex] = useState(0);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let hideTimer: number | undefined;
    const cycle = () => {
      if (document.hidden) return;
      setVisible(false);
      hideTimer = window.setTimeout(() => {
        setIndex((prev) => (prev + 1) % VIEWERS.length);
        setVisible(true);
      }, 450);
    };

    const interval = window.setInterval(cycle, 5200);
    return () => {
      window.clearInterval(interval);
      if (hideTimer !== undefined) window.clearTimeout(hideTimer);
    };
  }, []);

  return (
    <div
      className={visible ? "viewed-toast" : "viewed-toast is-hidden"}
      role="status"
      aria-live="polite"
    >
      <span className="avatar-dot" aria-hidden="true">
        !
      </span>
      <div>
        <div className="viewed-toast-title">
          <span>{VIEWERS[index]}</span> viewed your profile
        </div>
        <div className="viewed-toast-sub">Signed to view · Free, no gas</div>
      </div>
    </div>
  );
}
