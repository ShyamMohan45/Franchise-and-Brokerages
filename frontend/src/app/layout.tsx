import type { Metadata } from "next";
import "./globals.css";
import { QueryProvider } from "@/providers/QueryProvider";
import { AuthProvider } from "@/providers/AuthProvider";
import { ThemeProvider } from "@/providers/ThemeProvider";
import { LiveProvider } from "@/providers/LiveProvider";
import { Navbar } from "@/components/Navbar";
import { Footer } from "@/components/Footer";
import AiChatbot from "@/components/AiChatbot";

export const metadata: Metadata = {
  metadataBase: new URL("https://www.dealbranzo.cv"),
  title: "Dealbranzo | Franchise Development & Expansion Brokerage Platform",
  description:
    "Dealbranzo connects proven franchise brands with vetted multi-unit investors through standardized SOPs, encrypted Deal Rooms, and institutional brokerage.",
  openGraph: {
    title: "Dealbranzo | Franchise Development & Expansion Brokerage Platform",
    description:
      "Connect proven franchise brands with vetted multi-unit investors through encrypted Deal Rooms and transparent brokerage.",
    url: "https://www.dealbranzo.cv",
    siteName: "Dealbranzo",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Dealbranzo | Franchise Development & Expansion Brokerage Platform",
    description:
      "Connect proven franchise brands with vetted multi-unit investors through encrypted Deal Rooms.",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="h-full" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  var stored = localStorage.getItem('fb_theme');
                  var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
                  var isDark = stored === 'dark' || ((!stored || stored === 'system') && prefersDark);
                  if (isDark) {
                    document.documentElement.classList.add('dark');
                    document.documentElement.style.colorScheme = 'dark';
                  } else {
                    document.documentElement.classList.remove('dark');
                    document.documentElement.style.colorScheme = 'light';
                  }
                } catch(e) {}
              })();
            `,
          }}
        />
      </head>
      <body className="flex flex-col min-h-screen bg-[var(--bg-main)] text-[var(--text-primary)] antialiased transition-colors duration-200">
        <QueryProvider>
          <ThemeProvider>
            <AuthProvider>
              <LiveProvider>
              <Navbar />
              <main className="flex-1">{children}</main>
              <Footer />
              <AiChatbot />
              </LiveProvider>
            </AuthProvider>
          </ThemeProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
