```tsx
// Copy to video/src/RecruitmentPromo.tsx (Remotion project riêng, KHÔNG import vào Next.js app).
import React from "react";
import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { z } from "zod";

export const recruitmentPromoSchema = z.object({
  title: z.string(),
  companyName: z.string(),
  orderCode: z.string(),
  sectorLabel: z.string(),
  prefecture: z.string(),
  city: z.string().nullable().optional(),
  requiredJlpt: z.string(),
  headcount: z.number().int().min(1),
  salaryJpy: z.number().nullable(),
  housingSupport: z.boolean(),
  language: z.enum(["vi", "id", "ja"]).default("vi"),
  contactLine: z.string().default(""),
  accent: z.string().default("#0f766e"),
});

export type RecruitmentPromoProps = z.infer<typeof recruitmentPromoSchema>;

const LABELS: Record<
  RecruitmentPromoProps["language"],
  { salary: string; jlpt: string; headcount: string; housing: string; yes: string; no: string; negotiate: string; location: string }
> = {
  vi: { salary: "Lương cơ bản", jlpt: "Yêu cầu JLPT", headcount: "Chỉ tiêu", housing: "Hỗ trợ nhà ở", yes: "Có", no: "Không", negotiate: "Thương lượng", location: "Địa điểm" },
  id: { salary: "Gaji pokok", jlpt: "Syarat JLPT", headcount: "Kuota", housing: "Bantuan tempat tinggal", yes: "Ya", no: "Tidak", negotiate: "Nego", location: "Lokasi" },
  ja: { salary: "基本給", jlpt: "JLPT要件", headcount: "募集人数", housing: "住居サポート", yes: "あり", no: "なし", negotiate: "応相談", location: "勤務地" },
};

const FONT = '"Segoe UI", "Noto Sans", "Hiragino Sans", Arial, sans-serif';

export const RecruitmentPromo: React.FC<RecruitmentPromoProps> = (props) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const L = LABELS[props.language];
  const clamp = { extrapolateLeft: "clamp" as const, extrapolateRight: "clamp" as const };

  const enter = spring({ frame, fps, config: { damping: 200, mass: 1, stiffness: 110 } });
  const slide = interpolate(frame, [0, fps * 0.7], [48, 0], clamp);
  const fade = interpolate(frame, [0, fps * 0.5], [0, 1], clamp);
  const bar = interpolate(frame, [fps * 0.35, fps * 1.35], [0, 1], clamp);
  const salaryCount = props.salaryJpy
    ? Math.round(interpolate(frame, [fps * 0.4, fps * 1.4], [0, props.salaryJpy], clamp) / 1000) * 1000
    : null;
  const safeX = Math.round(width * 0.067);
  const safeY = Math.round(height * 0.094);
  const titleSize = Math.min(92, Math.max(48, Math.round((width - safeX * 2) / Math.max(8, props.title.length * 0.52))));

  return (
    <AbsoluteFill style={{ backgroundColor: "#f7f4ee", fontFamily: FONT, color: "#16211f" }}>
      {/* Accent band chạy từ trái sang, giữ chuyển động đến hết video */}
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          height: Math.round(height * 0.016),
          width: `${interpolate(frame, [0, fps * 1.2], [8, 100], clamp)}%`,
          backgroundColor: props.accent,
        }}
      />
      <div
        style={{
          position: "absolute",
          inset: 0,
          padding: `${safeY}px ${safeX}px`,
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
        }}
      >
        <div style={{ opacity: fade, transform: `translateY(${slide}px)` }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 28, fontWeight: 700 }}>
            <span style={{ color: props.accent, letterSpacing: 1 }}>{props.companyName}</span>
            <span style={{ color: "#5b6b67", fontWeight: 600 }}>{props.orderCode}</span>
          </div>
          <div style={{ marginTop: 14, height: 2, backgroundColor: "#d9d3c7", width: `${bar * 100}%` }} />
        </div>

        <div style={{ transform: `scale(${0.92 + enter * 0.08})`, transformOrigin: "left center" }}>
          <div
            style={{
              display: "inline-block",
              backgroundColor: props.accent,
              color: "#fff",
              fontSize: 30,
              fontWeight: 700,
              padding: "10px 20px",
              borderRadius: 999,
              marginBottom: 24,
            }}
          >
            {props.sectorLabel}
          </div>
          <h1 style={{ margin: 0, fontSize: titleSize, lineHeight: 1.08, fontWeight: 800, letterSpacing: -1 }}>
            {props.title}
          </h1>
          <p style={{ margin: "22px 0 0", fontSize: 36, fontWeight: 600, color: "#41524e" }}>
            {L.location}: {props.prefecture}
            {props.city ? ` · ${props.city}` : ""}
          </p>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
          {[
            {
              label: L.salary,
              value: salaryCount ? `¥${salaryCount.toLocaleString("en-US")}` : L.negotiate,
              big: true,
            },
            { label: L.jlpt, value: props.requiredJlpt },
            { label: L.headcount, value: String(props.headcount) },
            { label: L.housing, value: props.housingSupport ? L.yes : L.no },
          ].map((item, idx) => {
            const cardIn = interpolate(frame, [fps * 0.25 + idx * 5, fps * 0.6 + idx * 5], [0, 1], clamp);
            return (
              <div
                key={item.label}
                style={{
                  opacity: cardIn,
                  transform: `translateY(${(1 - cardIn) * 24}px)`,
                  backgroundColor: "#fffdf8",
                  border: "2px solid #e6dfd2",
                  borderRadius: 24,
                  padding: "22px 24px",
                }}
              >
                <div style={{ fontSize: 24, fontWeight: 600, color: "#64746f" }}>{item.label}</div>
                <div
                  style={{
                    marginTop: 6,
                    fontSize: item.big ? 54 : 44,
                    fontWeight: 800,
                    color: item.big ? props.accent : "#16211f",
                  }}
                >
                  {item.value}
                </div>
              </div>
            );
          })}
        </div>

        <div style={{ opacity: fade, textAlign: "center", fontSize: 32, fontWeight: 700, color: "#16211f" }}>
          {props.contactLine}
        </div>
      </div>
    </AbsoluteFill>
  );
};

// video/src/Root.tsx
/*
import { Composition } from "remotion";
import { RecruitmentPromo, recruitmentPromoSchema } from "./RecruitmentPromo";

export const RemotionRoot = () => (
  <Composition
    id="RecruitmentPromo"
    component={RecruitmentPromo}
    schema={recruitmentPromoSchema}
    durationInFrames={180}
    fps={30}
    width={1080}
    height={1920}
    defaultProps={{
      title: "Điều dưỡng Tokutei Kaigo",
      companyName: "Công ty ABC",
      orderCode: "JO-2026-001",
      sectorLabel: "Kaigo · Japan",
      prefecture: "Tokyo",
      city: "Shinjuku",
      requiredJlpt: "N4",
      headcount: 10,
      salaryJpy: 185000,
      housingSupport: true,
      language: "vi",
      contactLine: "Hotline: 0123 456 789",
      accent: "#0f766e",
    }}
  />
);
*/
```
