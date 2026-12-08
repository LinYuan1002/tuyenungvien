import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin", "vietnamese"],
  variable: "--font-inter",
});

export const metadata: Metadata = {
  title: "Recruitment OS — Hệ thống AI điều hành tuyển dụng Tokutei",
  description:
    "Nền tảng AI quản trị tuyển dụng Kỹ năng đặc định Nhật Bản (Tokutei Ginou) tích hợp Supabase, Google Gemini API và n8n.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="vi" className={inter.variable}>
      <body className="min-h-screen bg-slate-50 text-slate-900">
        {children}
      </body>
    </html>
  );
}
