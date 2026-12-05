"use client";

import { useEffect } from "react";

export function BurnerRedirect() {
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has("burner")) {
      window.location.replace("/trade" + window.location.search);
    }
  }, []);

  return null;
}
