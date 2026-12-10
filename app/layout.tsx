import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Token Due-Diligence Agent · Solana",
  description: "AI agent that writes a sourced due-diligence memo for any Solana token. Data by CoinGecko.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
