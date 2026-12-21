import "./gate.css";
import type { ReactNode } from "react";
export const metadata = {
  title: "BillKart | Admin access",
  robots: { index: false, follow: false },
};
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          background: "#f2f7f6",
          color: "#10233b",
          fontFamily: "system-ui",
        }}
      >
        {children}
      </body>
    </html>
  );
}
