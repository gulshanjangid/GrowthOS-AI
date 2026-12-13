import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "./globals.css";

export const metadata: Metadata = {
  title: "GrowthOS AI | Executive Command Center",
  description: "Business intelligence, growth opportunities, and governed automation in one workspace.",
  icons: { icon: "/icon.svg" },
};

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en" className="dark"><body>{children}</body></html>;
}
