"use client";

import { useEffect, useRef } from "react";

export function LandingEffects() {
  const glowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const isTouch = window.matchMedia("(pointer: coarse)").matches;

    // 1. Scroll reveals via IntersectionObserver
    const revealEls = Array.from(document.querySelectorAll<HTMLElement>(".holo .holo-reveal"));
    let io: IntersectionObserver | null = null;

    if (reducedMotion || typeof IntersectionObserver === "undefined") {
      revealEls.forEach((el) => el.classList.add("is-revealed"));
    } else {
      io = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add("is-revealed");
              io?.unobserve(entry.target);
            }
          });
        },
        { rootMargin: "240px 0px 240px 0px", threshold: 0.01 }
      );
      revealEls.forEach((el) => io?.observe(el));
    }

    if (reducedMotion || isTouch) {
      return () => io?.disconnect();
    }

    // 2. Ambient cursor glow
    const glow = glowRef.current;
    let glowVisible = false;

    const onWindowPointerMove = (e: PointerEvent) => {
      if (e.pointerType === "touch" || !glow) return;
      glow.style.transform = `translate3d(${e.clientX}px, ${e.clientY}px, 0) translate(-50%, -50%)`;
      if (!glowVisible) {
        glowVisible = true;
        glow.style.opacity = "1";
      }
    };

    window.addEventListener("pointermove", onWindowPointerMove, { passive: true });

    // 3. 3D hover tilt on .tilt-card (desktop pointer only)
    const cards = Array.from(document.querySelectorAll<HTMLElement>(".holo .tilt-card"));
    const cleanups: (() => void)[] = [];

    cards.forEach((card) => {
      const onMove = (e: PointerEvent) => {
        if (e.pointerType === "touch") return;
        const r = card.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width;
        const py = (e.clientY - r.top) / r.height;
        const rx = (0.5 - py) * 6;
        const ry = (px - 0.5) * 7;
        card.style.setProperty("--gx", `${(px * 100).toFixed(1)}%`);
        card.style.setProperty("--gy", `${(py * 100).toFixed(1)}%`);
        card.style.transform = `perspective(900px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
      };
      const onLeave = () => {
        card.style.transform = "";
      };
      card.addEventListener("pointermove", onMove, { passive: true });
      card.addEventListener("pointerleave", onLeave, { passive: true });
      cleanups.push(() => {
        card.removeEventListener("pointermove", onMove);
        card.removeEventListener("pointerleave", onLeave);
      });
    });

    return () => {
      io?.disconnect();
      window.removeEventListener("pointermove", onWindowPointerMove);
      cleanups.forEach((fn) => fn());
    };
  }, []);

  return <div ref={glowRef} className="cursor-glow" aria-hidden="true" />;
}
