import type { Metadata } from "next";
import { Geist, Geist_Mono, Instrument_Serif } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "./components/ThemeProvider";

const geist = Geist({
  subsets: ["latin"],
  variable: "--font-geist-sans",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-geist-mono",
});

const instrumentSerif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  variable: "--font-instrument-serif",
});

export const metadata: Metadata = {
  title: "ELIO | Your Personal API Reliability Agent",
  description:
    "ELIO is your personal AI reliability agent. Monitor API endpoints, investigate incidents, track recovery and receive important updates.",
  icons: {
    icon: [
      { url: "/brand/elio-mark.svg?v=elio3", type: "image/svg+xml" },
      { url: "/favicon.ico?v=elio3", type: "image/x-icon" },
    ],
    apple: "/apple-icon.png?v=elio3",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: "document.documentElement.dataset.theme='light';document.documentElement.style.colorScheme='light';",
          }}
        />
      </head>
      <body className={`${geist.variable} ${geistMono.variable} ${instrumentSerif.variable}`}><ThemeProvider>{children}</ThemeProvider></body>
    </html>
  );
}
