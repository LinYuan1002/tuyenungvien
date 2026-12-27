---
name: recruitment-video-code
description: Tạo video quảng cáo tuyển dụng (MP4 9:16 / 16:9) bằng code từ dữ liệu Job Order trong Recruitment OS — không cần API video trả phí. Dùng khi user yêu cầu "tạo video bằng code", "video từ job order", "render video tuyển dụng", làm clip tuyển dụng từ dữ liệu đơn hàng cho TikTok/Reels/Facebook, hoặc thay thế Gemini Omni video khi hết quota. Kết hợp skill remotion-video.
---

# Recruitment OS — Code-Driven Marketing Video (Remotion)

Skill này biến dữ liệu **Job Order** của Recruitment OS thành video tuyển dụng MP4 có thể render lặp lại (deterministic) hoàn toàn bằng code, không gọi API AI trả phí. Dùng chung với skill `remotion-video` (đã copy trong `.agents/skills/remotion-video`) để biết API Remotion, `interpolate`, `spring`, `Sequence`, `calculateMetadata`.

## Khi nào dùng

- User cần video tuyển dụng từ một Job Order (Tokutei Ginou / Kaigo / Food Service...) mà không muốn phụ thuộc Gemini video quota/billing.
- Cần render hàng loạt clip cho nhiều đơn hàng / nhiều ngôn ngữ (vi / id / ja) từ cùng một template.
- Cần video dạng motion-graphic chữ + số liệu (lương, JLPT, số lượng, địa điểm) thay vì video AI.
- Vẫn giữ **Approval-First**: video tạo xong phải để nhân sự duyệt trước khi đăng.

## Quy trình

1. **Lấy dữ liệu Job Order** từ `job_orders` (Supabase) hoặc `JobOrderRow` trong `src/lib/dashboard/queries.ts`. Chỉ dùng trường có thật, không bịa số liệu.
2. **Chọn props** theo schema bên dưới và ghi ra `props.json` (một file cho một video) hoặc truyền thẳng JSON.
3. **Tạo project Remotion con** trong `video/` (không trộn dependency Remotion vào Next.js app):
   ```bash
   mkdir -p video/src video/out
   cd video
   npm init -y
   npm i remotion @remotion/cli react react-dom
   ```
   Copy template từ `.agents/skills/recruitment-video-code/templates/RecruitmentPromo.tsx.md` vào `video/src/RecruitmentPromo.tsx`, tạo `video/src/Root.tsx` đăng ký `<Composition id="RecruitmentPromo" ... />`.
   > Không commit `video/node_modules`, `video/out` và không đưa secret vào props.
4. **Kiểm tra still trước khi encode** (bắt buộc):
   ```bash
   npx remotion still RecruitmentPromo out/f-start.png --frame=0   --props=props.json
   npx remotion still RecruitmentPromo out/f-mid.png   --frame=60  --props=props.json
   npx remotion still RecruitmentPromo out/f-end.png   --frame=119 --props=props.json
   ```
   Xem từng PNG: chữ không tràn, số liệu đúng, nằm trong safe-area.
5. **Render MP4**:
   ```bash
   npx remotion render RecruitmentPromo out/promo.mp4 --props=props.json
   npx ffprobe -v error -show_entries format=duration,size -show_entries stream=width,height,r_frame_rate -of default=nw=1 out/promo.mp4
   ```
   (hoặc `ffprobe` hệ thống nếu đã cài; ffmpeg có sẵn tại máy Windows này.)
6. **Gắn vào bài đăng**: tải MP4 lên ở tab Video của Phòng Marketing (`Tải video từ máy`) hoặc đưa URL công khai vào `POST /api/marketing/publish` khi đã tick duyệt.

## Props schema (`RecruitmentPromoProps`)

| Prop | Kiểu | Nguồn từ `job_orders` |
|---|---|---|
| `title` | string | `title` (rút gọn <= 60 ký tự) |
| `companyName` | string | `company_name` |
| `orderCode` | string | `order_code` |
| `sectorLabel` | string | `tokutei_sector` / `requirements_json.sub_sector` |
| `prefecture`, `city` | string | `prefecture`, `city` |
| `requiredJlpt` | string | `required_jlpt` |
| `headcount` | number | `headcount` |
| `salaryJpy` | number \| null | `base_salary_jpy` (null → hiển thị "Thương lượng", không bịa số) |
| `housingSupport` | boolean | `housing_support` |
| `language` | `"vi" \| "id" \| "ja"` | ngôn ngữ đích |
| `contactLine` | string | Chỉ dùng hotline/Zalo/website thật do nhân sự cung cấp |
| `accent` | string (hex) | Màu thương hiệu; mặc định `#0f766e` (teal) |

## Quy tắc nội dung & thiết kế

- **Không bịa**: không cam kết visa/COE/đậu 100%, không tự thêm mức lương/thưởng/phí chưa có trong đơn hàng. Dùng đúng số liệu props.
- **Ngôn ngữ**: mọi text lấy từ props/biến thể trong template; không hardcode tiếng Việt làm chữ hiển thị cho video tiếng Indonesia/Nhật.
- **Thiết kế**: nền sáng/tối lấy từ chủ thể (mặc định nền kem `#f7f4ee`, mực `#16211f`, accent teal), chữ lớn chiếm khung, tối đa ~6 từ/dòng, không neon/glow, không số thứ tự kiểu "01/05".
- **An toàn khung hình**: 9:16 1080×1920, safe-area trên/dưới 180px (UI TikTok/Reels che), lề hai bên 72px.
- **Frame-driven**: chỉ dùng `useCurrentFrame()`, `interpolate` (clamp), `spring`; không `Date.now()`, `Math.random()`, `setState`/timer.
- **Thời lượng**: mặc định 5–8s (30fps → 150–240 frames). Nếu số phần tử thay đổi, dùng `calculateMetadata` để tính `durationInFrames`.

## Đầu ra

- `video/src/RecruitmentPromo.tsx` (composition có zod schema + defaultProps)
- `props.json` cho từng job
- `video/out/promo.mp4` đã được kiểm tra bằng still ở frame đầu/giữa/cuối
