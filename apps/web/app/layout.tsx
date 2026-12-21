import type { ReactNode } from "react";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/noto-sans-tamil";
import "./style.css";
import "./surfaces.css";
import { Install } from "./install";
export const viewport = { themeColor: "#006950" };
export const metadata = {
  manifest: "/merchant.webmanifest",
  icons: { apple: "/merchant-192.png" },
  title: "BillKart | QR ordering for local shops",
  robots: { index: false, follow: false },
};
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Install />
        {children}
      </body>
    </html>
  );
}
