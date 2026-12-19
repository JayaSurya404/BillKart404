"use client";
import { useEffect } from "react";
export function Install() {
  useEffect(() => {
    if ("serviceWorker" in navigator && window.isSecureContext)
      navigator.serviceWorker
        .register("/sw.js", { updateViaCache: "none" })
        .catch(() => {
          /* Online use remains available. */
        });
  }, []);
  return null;
}
