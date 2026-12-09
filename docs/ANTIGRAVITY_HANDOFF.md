# Recruitment OS v2.0 — Antigravity Handoff Package

> **Mục đích:** Gói chuyển giao toàn bộ ngữ cảnh dự án để mở trên **Antigravity ở máy chính** và làm tiếp ngay lập tức mà không mất lịch sử.
> **Bảo mật:** Tài liệu này **KHÔNG chứa bất kỳ API Key, mật khẩu hay Secret nào**. Chỉ chứa tên biến môi trường và cấu trúc hệ thống.

---

## 1. Cách mở lại dự án trên máy chính (3 bước)

```bash
# Bước 1: Clone repo mới nhất (đồng bộ ở commit f0e63ee)
git clone git@github.com:LinYuan1002/tuyenungvien.git recruitment-os
# (hoặc repo phụ: git@github.com:lytrang04102001-lgtm/timungvien.git)

cd recruitment-os
npm install
```

**Bước 2:** Tạo file `.env.local` ở thư mục gốc dự án (copy giá trị thật từ Vercel → Settings → Environment Variables, không commit lên Git):
- `NEXT_PUBLIC_APP_NAME=Recruitment OS`
- `NEXT_PUBLIC_APP_URL=https://tuyenungvien.vercel.app`
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` (hoặc `NEXT_PUBLIC_SUPABASE_ANON_KEY`)
- `SUPABASE_SERVICE_ROLE_KEY` (hoặc `SUPABASE_SECRET_KEY`)
- `GEMINI_API_KEY`
- `GEMINI_MODEL=gemini-4-hydrogen`
- `N8N_WEBHOOK_BASE_URL`
- `N8N_WEBHOOK_SECRET`

**Bước 3:** Mở thư mục `recruitment-os` trong **Antigravity** trên máy chính và dán đoạn prompt ở **Mục 6** bên dưới để AI nắm toàn bộ ngữ cảnh ngay lập tức.

---

## 2. Tổng quan kiến trúc & hạ tầng đang chạy Live

- **Stack (CỐ ĐỊNH — KHÔNG thay thế):** Next.js 15.5 App Router · TypeScript (strict) · Tailwind CSS · Supabase PostgreSQL + Auth + RLS · Google Gemini API (`@google/genai` `^3.8.0`, không dùng OpenAI SDK) · n8n · Vercel.
- **Production URL:** `https://tuyenungvien.vercel.app`
- **Health Check live:** `https://tuyenungvien.vercel.app/api/health` → `supabase: true`, `gemini: true`, `n8n: true`.
- **Supabase Project:** `odkppsqdxialllbawmyb.supabase.co`
- **Git Remotes (cả 2 đều đang ở commit `f0e63ee`, nhánh `main`):**
  - `origin`: `git@github.com:LinYuan1002/tuyenungvien.git` (kết nối tự động deploy Vercel `bangtinhgia/tuyenungvien`)
  - `timungvien`: `git@github.com:lytrang04102001-lgtm/timungvien.git`
- **Kiểm thử hiện tại:** `npm run typecheck` (0 lỗi), `npm run lint` (0 lỗi), `npm run test:unit` (28/28 PASS), `npm run build` (PASS).

---

## 3. Toàn bộ Database Migrations đã chạy Live trên Supabase

| Migration | Nội dung | Trạng thái trên Supabase |
|---|---|---|
| `0001` – `0003` | Schema v1.0 (`profiles`, `candidates`, `job_orders`, `applications`, `documents`, `conversations`, `activities`, `approvals`, `audit_logs`) | Đã chạy |
| `202612080004_schema_expansion.sql` | 13 bảng v2.0 (multilingual messages, translations, channels, channel_accounts, KB, AI tasks, draft revisions, delivery logs), 6 vai trò chuẩn | Đã chạy |
| `202612080005_security_rls_grants.sql` (Rev 3) | RLS toàn bộ 22 bảng, 51 policies, 11 triggers, Hash v1 SHA-256 Approval-First, Delivery Gate chống race condition | Đã chạy |
| `202612090006_user_ai_connections.sql` | Bảng `public.user_ai_connections` lưu API Key AI riêng theo tài khoản (AES-256-GCM + RLS `auth.uid() = user_id`) | Đã chạy (`HTTP 200`) |
| `202612090007_user_ai_profiles.sql` | Bảng `public.user_ai_profiles` lưu hồ sơ cá nhân hóa AI riêng theo tài khoản (RLS `auth.uid() = user_id`) | Đã chạy (`HTTP 200`) |

---

## 4. Các tính năng đã hoàn thiện & đang chạy trên Production

1. **Auth & RBAC 6 vai trò (Phase 0):** `/login`, `src/middleware.ts`, 6 vai trò chuẩn (`SUPER_ADMIN`, `ADMIN`, `RECRUITER`, `CONSULTANT`, `DOCUMENT_STAFF`, `VIEWER`), `profiles.role` là nguồn sự thật duy nhất, đã xóa hoàn toàn fallback `server_admin`.
2. **Job Orders (`/job-orders`):**
   - Form thêm / sửa / xóa (có hộp thoại xác nhận) trực tiếp trên web (`POST /api/job-orders`, `PATCH/DELETE /api/job-orders/[id]`).
   - Đầy đủ **47 tỉnh/thành Nhật Bản** phân theo 7 vùng, chọn **Giới tính (Nam / Nữ / Cả 2)**, chọn **JLPT + tích chọn thêm JFT-Basic**.
   - Đã nạp đủ **25 đơn hàng tuyển Indonesia (ĐN: LẺ)** từ PDF (`TBINDOG160` → `TBINDOG198`) vào Supabase.
3. **Phòng Marketing AI (`/marketing`):**
   - Tạo Content đa ngôn ngữ (**Bahasa Indonesia / Tiếng Việt / Tiếng Nhật**) từ 25 đơn hàng hoặc chủ đề tự do, kèm bản tóm tắt Tiếng Việt duyệt bài, prompt ảnh, prompt video và storyboard.
   - Tạo Ảnh AI (`gemini-nano-banana-2.1`) + Tạo Video AI nền bất đồng bộ (`gemini-omni-1.2-flash`).
   - Thanh hỗ trợ tận dụng **gói Google AI cá nhân** (Copy Prompt, mở nhanh Gemini Web / Google Flow, tải ảnh & video từ máy tính lên).
   - **Approval-First Publishing:** duyệt tay trước khi đăng sang **n8n Webhook (`/marketing-publish`)**, **Facebook Page (Meta Graph API)**, **Instagram Business (Meta Graph API)**.
4. **Ban Chuyên Viên Tư Vấn & CSKH (`/inbox` — Giao diện kiểu Messenger):**
   - Danh sách đoạn chat có avatar, tên người gửi, kênh, ngôn ngữ, ô tìm kiếm.
   - Chế độ **AI trực thay khi bạn bận** + nút **`AI CSKH gợi ý trả lời`** (tự nối phiên bản `v2`, `v3`... không bị lỗi trùng `uq_draft_revisions_trigger_version`).
   - Dịch 2 chiều chuẩn: tin ứng viên hiện bản dịch Tiếng Việt nổi bật; gõ Tiếng Việt tự dịch sang Bahasa Indonesia/Nhật (đã khóa chặt không lọt ngoặc đơn Tiếng Việt như `(Điều dưỡng)` vào tin gửi ứng viên).
   - Bắt buộc duyệt (`Duyệt & Gửi ngay`) có xác minh SHA-256 trước khi gửi.
5. **Cài đặt (`/settings`):**
   - **API Key AI riêng theo tài khoản (BYOK):** mỗi tài khoản tự thêm key **Google Gemini** hoặc **OpenRouter (DeepSeek, Claude, Llama, Qwen...)**, mã hóa AES-256-GCM, test kết nối trực tiếp, chọn làm mặc định.
   - **Cá nhân hóa AI theo tài khoản:** tên trợ lý, phong cách, ngôn ngữ mặc định, chữ ký liên hệ, hướng dẫn kịch bản riêng (áp dụng cho cả Marketing và CSKH AI).
   - **Kết nối Mạng xã hội trực tiếp trên web:** gắn **Facebook Page / Messenger**, **Instagram Business**, **WhatsApp Business**, **Zalo OA** trực tiếp trong `/settings` (mã hóa AES-256-GCM vào `channel_accounts`, có nút Test live với Meta Graph API / Zalo Open API và tự liên thông với Phòng Marketing).

---

## 5. Việc tiếp theo gợi ý trên máy chính

1. Kết nối thực tế 1 tài khoản **Facebook Page / WhatsApp Business / Zalo OA** tại `/settings` → bấm **Test** và dán Webhook URL vào Meta Developers / Zalo Developers để nhận tin nhắn thật vào `/inbox`.
2. Trên **n8n**, tạo workflow lắng nghe `POST /marketing-publish` để tự động đăng bài + ảnh/video từ Phòng Marketing lên Facebook, Instagram, TikTok, Zalo.
3. Nạp thêm tài liệu FAQ / quy trình công ty vào bảng `knowledge_documents` (hoặc xây UI quản lý Kho tri thức trên web) để Ban CSKH AI tư vấn sâu hơn theo đúng quy định nội bộ.

---

## 6. Prompt dán vào Antigravity trên máy chính để tiếp tục ngay

```text
Hãy đọc file docs/ANTIGRAVITY_HANDOFF.md trong workspace recruitment-os để nắm toàn bộ ngữ cảnh dự án Recruitment OS v2.0 (đã triển khai live trên https://tuyenungvien.vercel.app và đồng bộ Git commit f0e63ee).

Quy tắc bắt buộc giữ nguyên:
- Stack: Next.js App Router, TypeScript, Supabase PostgreSQL + Auth + RLS, @google/genai, n8n, Vercel.
- Hệ thống Approval-First: AI tuyệt đối không tự gửi tin nhắn cho ứng viên hay tự đăng bài khi chưa có nhân sự duyệt; không cam kết đậu visa/lương.
- Không lộ API key / secret trong log hay chat; không chạy SQL phá hủy dữ liệu production Supabase.

Sau khi đọc xong, xác nhận bạn đã nắm ngữ cảnh và sẵn sàng làm tiếp yêu cầu tiếp theo của tôi.
```
