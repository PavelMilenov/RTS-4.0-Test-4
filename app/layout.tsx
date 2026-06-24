import type { Metadata } from "next";
import "./globals.css";
import { AuthProvider } from "@/components/AuthProvider";
import { FeedbackProvider } from "@/components/FeedbackProvider";
import { Nav } from "@/components/Nav";

export const metadata: Metadata = {
  title: "RTS Command",
  description: "Browser strategy RTS MVP"
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="min-h-full bg-coal">
      <body className="min-h-screen bg-coal text-zinc-100 antialiased selection:bg-amber-500/30 selection:text-white">
        <AuthProvider>
          <FeedbackProvider>
            <div className="min-h-screen bg-[radial-gradient(circle_at_20%_0%,rgba(245,158,11,0.13),transparent_30rem),radial-gradient(circle_at_88%_8%,rgba(239,68,68,0.09),transparent_24rem),linear-gradient(rgba(7,10,8,0.94),rgba(7,10,8,0.98))]">
              <Nav />
              {children}
            </div>
          </FeedbackProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
