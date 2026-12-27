import type { Metadata, Viewport } from "next";
import { Be_Vietnam_Pro, Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin", "vietnamese"],
  variable: "--font-inter",
});

const beVietnam = Be_Vietnam_Pro({
  subsets: ["latin", "vietnamese"],
  weight: ["500", "600", "700", "800"],
  variable: "--font-be-vietnam",
});

export const metadata: Metadata = {
  title: "Recruitment OS — Hệ thống AI điều hành tuyển dụng Tokutei",
  description:
    "Nền tảng AI quản trị tuyển dụng Kỹ năng đặc định Nhật Bản (Tokutei Ginou) tích hợp Supabase, Google Gemini API và n8n.",
};

export const viewport: Viewport = {
  themeColor: "#12211e",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="vi" className={`${inter.variable} ${beVietnam.variable}`}>
      <body className="min-h-screen bg-[#f5f1e8] text-slate-900 antialiased">
        {children}
      </body>
    </html>
  );
}
