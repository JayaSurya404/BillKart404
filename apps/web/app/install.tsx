"use client";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Download } from "lucide-react";

type InstallEvent = Event & { prompt: () => Promise<unknown> };
const MerchantInstall = createContext<{
  offer?: InstallEvent;
  update: boolean;
  clear: () => void;
}>({ update: false, clear: () => {} });
export function Install({ children }: { children: ReactNode }) {
  const [offer, setOffer] = useState<InstallEvent>();
  const [update, setUpdate] = useState(false);
  useEffect(() => {
    if (!("serviceWorker" in navigator) || !window.isSecureContext) return;
    let active = true;
    let registration: ServiceWorkerRegistration | undefined;
    let worker: ServiceWorker | null = null;
    function status() {
      if (active && registration)
        setUpdate(
          !!registration.waiting && !!navigator.serviceWorker.controller,
        );
    }
    function track() {
      worker?.removeEventListener("statechange", status);
      worker = registration?.installing ?? null;
      worker?.addEventListener("statechange", status);
      status();
    }
    function ready(e: Event) {
      if (!("prompt" in e) || typeof e.prompt !== "function") return;
      if (location.pathname === "/shops") e.preventDefault();
      setOffer(e as InstallEvent);
    }
    function installed() {
      setOffer(undefined);
    }
    window.addEventListener("beforeinstallprompt", ready);
    window.addEventListener("appinstalled", installed);
    navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then((reg) => {
        if (!active) return;
        registration = reg;
        reg.addEventListener("updatefound", track);
        navigator.serviceWorker.addEventListener("controllerchange", status);
        track();
      })
      .catch(() => {
        /* Online use remains available. */
      });
    return () => {
      active = false;
      window.removeEventListener("beforeinstallprompt", ready);
      window.removeEventListener("appinstalled", installed);
      registration?.removeEventListener("updatefound", track);
      worker?.removeEventListener("statechange", status);
      navigator.serviceWorker.removeEventListener("controllerchange", status);
    };
  }, []);
  return (
    <MerchantInstall.Provider
      value={{ offer, update, clear: () => setOffer(undefined) }}
    >
      {children}
    </MerchantInstall.Provider>
  );
}
export function InstallAction() {
  const { offer, update, clear } = useContext(MerchantInstall);
  const [failed, fail] = useState(false);
  return (
    <>
      {offer && (
        <button
          type="button"
          onClick={async () => {
            clear();
            try {
              await offer.prompt();
            } catch {
              fail(true);
            }
          }}
        >
          <Download size={19} />
          Install BillKart
        </button>
      )}
      {failed && (
        <p role="status">Check your browser menu for installation options.</p>
      )}
      {update && (
        <p role="status">
          Update ready. Finish current orders, then close all BillKart windows
          and reopen.
        </p>
      )}
    </>
  );
}
