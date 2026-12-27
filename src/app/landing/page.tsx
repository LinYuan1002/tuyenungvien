import type { Metadata } from "next";
import { LandingPageClient } from "@/components/landing/landing-page-client";

export const metadata: Metadata = {
  title: "Recruitment OS — Tuyển dụng Tokutei không còn thủ công",
  description:
    "Hệ điều hành AI cho tuyển dụng Tokutei Ginou: hồ sơ ứng viên, Job Order, Marketing Studio đa ngôn ngữ, CSKH đa kênh qua Official API và phê duyệt Human-in-the-Loop.",
};

export default function LandingPage() {
  return <LandingPageClient />;
}
