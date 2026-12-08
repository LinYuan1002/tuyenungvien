# Kế Hoạch Triển Khai — Recruitment OS (Tokutei Ginou)

> **Phiên bản:** 0.1.0 (Draft — Chờ phê duyệt)  
> **Ngày tạo:** 2026-12-08  
> **Tham chiếu kiến trúc:** `docs/ARCHITECTURE.md`

---

## 1. Chiến Lược Triển Khai

Dự án được chia thành **6 giai đoạn (Phases)** tăng tiến theo nguyên tắc **Vertical Slice** — mỗi giai đoạn kết thúc bằng một phiên bản chạy được, kiểm thử được và có tiêu chí nghiệm thu (Definition of Done) rõ ràng.

```mermaid
flowchart LR
    P1["Phase 1\nFoundation & Setup"] --> P2["Phase 2\nDatabase, Auth & Core CRUD"]
    P2 --> P3["Phase 3\nTokutei Pipeline & Visa Tracking"]
    P3 --> P4["Phase 4\nGemini AI Engine"]
    P4 --> P5["Phase 5\nn8n Automation & Omnichannel"]
    P5 --> P6["Phase 6\nHardening, Analytics & Go-Live"]
```

---

## 2. Chi Tiết Các Giai Đoạn Triển Khai

### Phase 1: Khởi tạo nền tảng (Foundation & Project Setup)
**Mục tiêu:** Dựng bộ khung Next.js + TypeScript sạch sẽ, chuẩn hóa công cụ phát triển và kết nối thử thành công với Supabase.

- **Công việc chính:**
  1. Khởi tạo Git repository, `.gitignore`, cấu trúc thư mục theo `docs/ARCHITECTURE.md`.
  2. Khởi tạo Next.js (App Router, TypeScript strict, Tailwind CSS, ESLint) bằng `npm`.
  3. Cài đặt và cấu hình `shadcn/ui`, `zod`, `@supabase/supabase-js`, `@supabase/ssr`, `@google/genai`.
  4. Tạo `src/lib/env.ts` kiểm tra biến môi trường và file `.env.example`.
  5. Tạo layout khung Dashboard cơ bản (Sidebar, Header, Navigation) + endpoint `GET /api/health`.
- **Tiêu chí nghiệm thu (DoD):**
  - `npm run dev`, `npm run lint`, `npm run build` chạy không lỗi.
  - Truy cập được trang khung ứng dụng và `/api/health` trả về `200 OK`.

---

### Phase 2: Cơ sở dữ liệu, Xác thực & Nghiệp vụ cốt lõi (Database, Auth & Core CRUD)
**Mục tiêu:** Hoàn thiện schema PostgreSQL trên Supabase, đăng nhập/phân quyền RBAC và quản lý dữ liệu nền tảng (Ứng viên, Doanh nghiệp, Đơn tuyển).

- **Công việc chính:**
  1. Thiết kế và viết SQL Migrations cho các bảng cốt lõi (`profiles`, `candidates`, `candidate_documents`, `companies`, `jobs`, `applications`, `application_events`, `visa_checklists`, `ai_runs`, `automation_events`).
  2. Thiết lập Row Level Security (RLS) theo vai trò (`admin`, `manager`, `recruiter`, `doc_specialist`).
  3. Tạo dữ liệu danh mục chuẩn Tokutei (16 ngành nghề, 47 tỉnh thành Nhật Bản, cấp độ JLPT/JFT-Basic).
  4. Xây dựng luồng Supabase Auth (Đăng nhập, Middleware bảo vệ route, quản lý phiên).
  5. Xây dựng CRUD + tìm kiếm/lọc cho:
     - **Ứng viên (Candidates)** + upload tài liệu lên Private Storage Bucket (Signed URL).
     - **Doanh nghiệp tiếp nhận (Companies)** & **Đơn tuyển (Jobs / Kyujinhyo)**.
- **Tiêu chí nghiệm thu (DoD):**
  - Nhân sự đăng nhập theo vai trò, tạo/sửa/lọc được ứng viên, doanh nghiệp, đơn tuyển.
  - Upload và xem lại file CV/giấy tờ qua Signed URL an toàn; người dùng chưa đăng nhập bị chặn hoàn toàn.

---

### Phase 3: Quy trình tuyển dụng Tokutei & Theo dõi COE/Visa (Pipeline & Operations)
**Mục tiêu:** Số hóa toàn bộ vòng đời tuyển dụng từ lúc ứng viên nộp đơn đến khi nhận Naitei và xử lý hồ sơ COE/Visa.

- **Công việc chính:**
  1. Xây dựng bảng **Pipeline Kanban** kéo-thả theo các chặng Tokutei (`Sourcing` → `Screening` → `Rirekisho` → `Employer Review` → `Interview` → `Naitei` → `COE/Visa` → `Onboarded`).
  2. Ghi nhận `application_events` (audit trail tự động mỗi khi đổi trạng thái, thêm ghi chú phỏng vấn, đánh giá).
  3. Xây dựng module **COE / Visa Checklist** theo từng ứng viên đã có Naitei (theo dõi giấy tờ thiếu, ngày nộp Cục XNC, ngày hết hạn visa).
  4. Xây dựng **Executive Dashboard** hiển thị KPI phễu tuyển dụng, tỷ lệ chuyển đổi theo ngành, danh sách cảnh báo hạn visa/hồ sơ trễ.
- **Tiêu chí nghiệm thu (DoD):**
  - Kéo-thả ứng viên giữa các bước pipeline cập nhật DB tức thì và lưu lịch sử đầy đủ.
  - Dashboard hiển thị chính xác số liệu tổng hợp và danh sách cảnh báo quá hạn.

---

### Phase 4: Tích hợp AI Engine với Google Gemini API
**Mục tiêu:** Đưa AI vào hỗ trợ các tác vụ tốn thời gian nhất của đội tuyển dụng Tokutei, kèm kiểm soát chi phí và Human-in-the-Loop.

- **Công việc chính:**
  1. Xây dựng lớp `src/lib/ai/` dùng `@google/genai` với Structured Outputs (Zod/JSON Schema) và ghi log vào bảng `ai_runs`.
  2. **Tính năng AI #1 — Document & CV Extraction (Multimodal):** Upload ảnh/PDF CV, thẻ ngoại kiều, chứng chỉ JLPT/Tokutei → AI tự động trích xuất trường dữ liệu để Recruiter kiểm tra và bấm lưu.
  3. **Tính năng AI #2 — Candidate-Job Matching:** Chấm điểm phù hợp (0–100) giữa ứng viên và đơn tuyển kèm giải thích chi tiết (điểm mạnh, điểm thiếu, rủi ro điều kiện Tokutei).
  4. **Tính năng AI #3 — Bilingual Profile Generator (VI ↔ JA):** Tự động tạo bản tóm tắt hồ sơ ứng viên tiếng Nhật chuẩn kính ngữ (Keigo) để gửi doanh nghiệp Nhật.
  5. **Tính năng AI #4 — AI Operations Copilot:** Khung hỏi đáp vận hành cho quản lý (tra cứu nhanh ứng viên đạt chuẩn, đơn tuyển tồn đọng, ưu tiên xử lý trong ngày).
- **Tiêu chí nghiệm thu (DoD):**
  - Upload CV/chứng chỉ mẫu bóc tách được JSON hợp lệ và điền tự động vào form xác nhận.
  - Matching trả về điểm số + lý do rõ ràng, toàn bộ lệnh gọi AI được ghi log đầy đủ vào `ai_runs`.

---

### Phase 5: Tự động hóa quy trình với n8n (Workflow Automation)
**Mục tiêu:** Kết nối Recruitment OS với các kênh bên ngoài và tự động hóa các tác vụ lặp lại.

- **Công việc chính:**
  1. Xây dựng hệ thống Webhook hai chiều:
     - Outbound: Next.js phát sự kiện có chữ ký HMAC + `event_id` sang n8n (`src/lib/n8n/client.ts`).
     - Inbound: Endpoint `/api/webhooks/n8n/*` xác thực chữ ký + kiểm tra `idempotency_key` trong bảng `automation_events`.
  2. Thiết kế và export JSON (lưu vào `n8n/workflows/`) cho 4 workflow cốt lõi:
     - **Lead Intake:** Thu thập ứng viên tự động từ Form / nguồn ngoài → tạo hồ sơ trong Recruitment OS.
     - **Interview Reminder:** Tự động nhắc lịch phỏng vấn trước 24h & 2h.
     - **Visa Expiry & Missing Docs Alert:** Quét hàng ngày và gửi cảnh báo cho nhân sự phụ trách.
     - **Candidate Status Notification:** Gửi thông báo cập nhật trạng thái khi có sự kiện quan trọng.
  3. Xây dựng màn hình **Automation Monitor** trong Dashboard để xem lịch sử sự kiện n8n và retry khi lỗi.
- **Tiêu chí nghiệm thu (DoD):**
  - Test end-to-end thành công ít nhất 2 workflow (Lead Intake & Interview/Visa Alert).
  - Gửi trùng webhook với cùng `idempotency_key` không tạo dữ liệu trùng lặp.

---

### Phase 6: Hoàn thiện, Kiểm thử & Triển khai Production (Hardening & Go-Live)
**Mục tiêu:** Đảm bảo hệ thống ổn định, bảo mật, dễ vận hành và sẵn sàng cho người dùng thật.

- **Công việc chính:**
  1. Kiểm thử toàn diện: Unit test cho Domain Services & AI Schemas, Integration test cho API & RLS, E2E test cho luồng chính (tạo ứng viên → AI bóc tách → matching → chuyển pipeline).
  2. Rà soát bảo mật: Kiểm tra lại RLS policies, Signed URL expiration, rate limiting cho API AI, ẩn thông tin nhạy cảm trong log.
  3. Tối ưu hiệu năng: Đánh index PostgreSQL cho các truy vấn lọc phổ biến, tối ưu caching và phân trang.
  4. Thiết lập CI/CD (GitHub Actions: lint + typecheck + test + build) và triển khai lên Production (Vercel + Supabase Cloud + n8n Cloud/VPS).
  5. Viết tài liệu hướng dẫn vận hành & bàn giao (`docs/RUNBOOK.md`).
- **Tiêu chí nghiệm thu (DoD):**
  - Toàn bộ bộ test pass, không còn cảnh báo bảo mật nghiêm trọng.
  - Hệ thống chạy ổn định trên môi trường Production với quy trình backup DB và giám sát lỗi.

---

## 3. Rủi Ro Kỹ Thuật & Phương Án Giảm Thiểu

| Rủi ro | Mức độ | Phương án xử lý |
| :--- | :--- | :--- |
| **AI bóc tách sai thông tin giấy tờ / ngày hết hạn visa** | Cao | Bắt buộc Human-in-the-Loop (màn hình duyệt/sửa trước khi lưu), hiển thị độ tin cậy và ảnh gốc song song |
| **Chi phí Gemini API tăng khi upload nhiều tài liệu lớn** | Trung bình | Routing theo tác vụ (Flash cho OCR/sàng lọc, Pro cho matching sâu), nén ảnh trước khi gửi, theo dõi token trong `ai_runs` |
| **Lộ dữ liệu cá nhân (CCCD, hộ chiếu, thẻ ngoại kiều)** | Cao | Private Storage Bucket + Signed URL ngắn hạn + RLS chặt chẽ + không log dữ liệu PII |
| **Webhook n8n bị gọi lặp hoặc mất kết nối** | Trung bình | Dùng bảng `automation_events` làm Outbox/Inbox với `idempotency_key` và cơ chế retry |

---

## 4. Bước Tiếp Theo Sau Khi Phê Duyệt

Sau khi bạn xem xét và phê duyệt tài liệu kiến trúc (`docs/ARCHITECTURE.md`) và kế hoạch triển khai (`docs/IMPLEMENTATION_PLAN.md`), tôi sẽ bắt đầu **Phase 1: Khởi tạo nền tảng** với cấu trúc thư mục đã chốt.
