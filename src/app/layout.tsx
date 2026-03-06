import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "WinGraph - Windows System32 Binary Dependency Visualizer",
    template: "%s | WinGraph",
  },
  description:
    "Interactive graph visualization of Windows System32 binary dependencies. Explore DLL, EXE, SYS and OCX imports, exports, and shared functions with a BloodHound-style interface.",
  keywords: [
    "Windows",
    "System32",
    "binary",
    "dependency",
    "graph",
    "visualizer",
    "DLL",
    "EXE",
    "SYS",
    "imports",
    "exports",
    "BloodHound",
    "WinGraph",
    "PE analysis",
    "reverse engineering",
    "malware analysis",
  ],
  authors: [{ name: "WinGraph" }],
  creator: "WinGraph",
  metadataBase: new URL("https://wingraph.m0n1x90.dev"),
  openGraph: {
    type: "website",
    locale: "en_US",
    title: "WinGraph - Windows System32 Binary Dependency Visualizer",
    description:
      "Explore Windows binary dependencies interactively. Visualize DLL/EXE imports, exports, and shared functions with a BloodHound-style graph.",
    siteName: "WinGraph",
  },
  twitter: {
    card: "summary_large_image",
    title: "WinGraph - Windows Binary Dependency Visualizer",
    description:
      "Interactive graph visualization of Windows System32 binary dependencies. DLL, EXE, SYS imports & exports explorer.",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
    },
  },
  icons: {
    icon: [
      { url: "/favicon/favicon.ico", sizes: "any" },
      { url: "/favicon/favicon.svg", type: "image/svg+xml" },
      { url: "/favicon/favicon-96x96.png", sizes: "96x96", type: "image/png" },
    ],
    apple: "/favicon/apple-touch-icon.png",
  },
  manifest: "/favicon/site.webmanifest",
};

import { TooltipProvider } from "@/components/ui/tooltip";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <head>
        <meta name="theme-color" content="#0f1117" />
        <meta name="application-name" content="WinGraph" />
        <meta name="apple-mobile-web-app-title" content="WinGraph" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <link rel="canonical" href="https://wingraph.m0n1x90.dev" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "WebApplication",
              name: "WinGraph",
              description:
                "Interactive graph visualization of Windows System32 binary dependencies. Explore DLL, EXE, SYS and OCX imports, exports, and shared functions.",
              applicationCategory: "DeveloperApplication",
              operatingSystem: "Web",
              url: "https://wingraph.m0n1x90.dev",
              offers: {
                "@type": "Offer",
                price: "0",
                priceCurrency: "USD",
              },
            }),
          }}
        />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} antialiased h-screen overflow-hidden`}
      >
        <TooltipProvider>{children}</TooltipProvider>
      </body>
    </html>
  );
}
