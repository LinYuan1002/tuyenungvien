# Kiến Trúc Hệ Thống — Recruitment OS (Tokutei Ginou AI Operating System)

> **Phiên bản:** 0.1.0 (Draft — Chờ phê duyệt)  
> **Ngày tạo:** 2026-12-08  
> **Vai trò:** Senior Software Architect  
> **Tech Stack:** Next.js (App Router) · TypeScript · Supabase · Google Gemini API · n8n

---

## 1. Tổng Quan & Mục Tiêu Kiến Trúc

**Recruitment OS** là hệ thống AI điều hành tuyển dụng chuyên biệt cho thị trường lao động **Kỹ năng đặc định Nhật Bản (Tokutei Ginou / 特定技能)**. Khác với ATS truyền thống, hệ thống được thiết kế xoay quanh đặc thù vận hành Tokutei:

- Quản lý hồ sơ đa chiều: trình độ tiếng Nhật (JLPT/JFT-Basic), chứng chỉ tay nghề theo 16 ngành Tokutei, tình trạng lưu trú (Việt Nam / Nhật Bản — Zairyu Card, hạn visa).
- Quy trình tuyển dụng nhiều chặng: Thu thập ứng viên → Sàng lọc AI → Chuẩn hóa hồ sơ tiếng Nhật (Rirekisho) → Ghép đơn tuyển (Matching) → Phỏng vấn → Naitei (内定) → Xử lý hồ sơ COE/Visa → Nhập cảnh & bàn giao hỗ trợ.
- Tích hợp **AI (Google Gemini API)** theo nguyên tắc **Human-in-the-Loop (HITL)**: AI tự động trích xuất tài liệu, chấm điểm phù hợp, dịch/chuẩn hóa hồ sơ song ngữ Việt–Nhật và gợi ý hành động; nhân sự tuyển dụng là người duyệt quyết định cuối cùng.
- Tích hợp **n8n** làm lớp điều phối quy trình tự động hóa (workflow automation) kết nối đa kênh (Zalo, Facebook, LINE, Email, Google Calendar/Sheets) và các tác vụ nền theo lịch (nhắc phỏng vấn, cảnh báo hạn visa/hồ sơ).

### Nguyên tắc thiết kế cốt lõi
1. **Modular Monolith trước, tách dịch vụ sau:** Khởi đầu gọn gàng với Next.js App Router + Service Layer phân tách rõ theo domain, tránh over-engineering microservices ở giai đoạn đầu.
2. **Type-safe End-to-End:** TypeScript `strict` + Zod schema validation + kiểu dữ liệu sinh tự động từ PostgreSQL (Supabase).
3. **Bảo mật dữ liệu cá nhân (PII-first):** Hồ sơ ứng viên Tokutei chứa CCCD, hộ chiếu, thẻ ngoại kiều — bắt buộc áp dụng Supabase RLS, Private Storage Bucket với Signed URL, RBAC và Audit Log.
4. **AI có kiểm soát & đo lường được:** Mọi lời gọi Gemini API đều đi qua lớp `src/lib/ai/` ở phía server, sử dụng Structured Outputs (JSON Schema), có retry/fallback và lưu `ai_runs` (model, token, latency, chi phí).
5. **Tích hợp n8n bền vững (Idempotent & Signed):** Giao tiếp giữa Next.js ↔ n8n dùng Webhook có ký chữ ký bí mật (HMAC/Secret Header) và `idempotency_key` để tránh xử lý trùng lặp.

---

## 2. Phân Tích Môi Trường Phát Triển Hiện Tại

Kết quả khảo sát thực tế tại `/Users/tranquyet/Projects/recruitment-os`:

| Thành phần | Trạng thái hiện tại | Đánh giá & Khuyến nghị |
| :--- | :--- | :--- |
| **Thư mục dự án** | Trống hoàn toàn (`0` file) | Sạch, sẵn sàng khởi tạo dự án mới |
| **Hệ điều hành** | macOS 26.7.3 (`x86_64`) | Phù hợp phát triển web/Node.js |
| **Node.js** | `v22.14.0` (LTS) | Đạt chuẩn cho Next.js 15+, TypeScript 5, `@google/genai` |
| **npm** | `10.9.2` | Đạt chuẩn, khuyến nghị dùng `npm` thống nhất để tránh lệch lockfile |
| **Git** | Đã cài (`/usr/bin/git`), chưa `git init` | Khởi tạo Git + `.gitignore` chuẩn ở Phase 1 |
| **Docker / Supabase CLI / n8n local** | Chưa cài sẵn trong PATH mặc định | Giai đoạn đầu nên dùng **Supabase Cloud** + **n8n Cloud / VPS**, kết hợp `npx supabase` để sinh types & chạy migration |

---

## 3. Kiến Trúc Tổng Thể (High-Level Architecture)

```mermaid
flowchart TB
    subgraph Clients["1. Presentation Layer (Browser / Mobile Web)"]
        UI["Next.js App Router UI\n(Dashboard, Pipeline, Candidates, Jobs, AI Copilot)"]
    end

    subgraph App["2. Application Layer (Next.js Server — TypeScript)"]
        MW["Middleware (Auth Session & RBAC Guard)"]
        SA["Server Actions & Route Handlers (/api/v1/*)"]
        SVC["Domain Services\n(Candidate, Job, Matching, Pipeline, Document, Visa)"]
        AI_MOD["AI Orchestration Module\n(@google/genai — Extraction, Matching, Translation)"]
        WH_IN["Webhook Receiver (/api/webhooks/n8n)\n(HMAC Verify + Idempotency)"]
    end

    subgraph Data["3. Data & Storage Layer (Supabase)"]
        AUTH["Supabase Auth (JWT + RBAC Claims)"]
        PG["PostgreSQL + pgvector\n(RLS Enabled + Audit Logs)"]
        ST["Supabase Storage\n(Private Buckets: CV, Zairyu, COE Docs)"]
    end

    subgraph External["4. External AI & Automation"]
        GEMINI["Google Gemini API\n(Flash cho tác vụ nhanh/rẻ, Pro cho phân tích sâu)"]
        N8N["n8n Automation Engine\n(Lead Intake, Reminders, Alerts, LINE/Zalo/Email)"]
        CHANNELS["Kênh ngoài\n(Email, Zalo OA, LINE, Google Calendar, Forms)"]
    end

    UI --> MW --> SA
    SA --> SVC
    SVC --> AUTH
    SVC --> PG
    SVC --> ST
    SVC --> AI_MOD --> GEMINI
    SVC -- "Outbound Event Webhook\n(Signed + Event ID)" --> N8N
    N8N -- "Inbound Callback\n(Signed + Idempotency Key)" --> WH_IN --> SVC
    N8N <--> CHANNELS
```

---

## 4. Phân Rã Các Lớp Kiến Trúc (Layered Architecture)

### 4.1. Presentation Layer (Next.js App Router + Tailwind + shadcn/ui)
- **Server Components mặc định** cho trang danh sách, chi tiết hồ sơ, báo cáo thống kê (giảm JS gửi xuống client, tối ưu tốc độ tải).
- **Client Components** chỉ dùng cho tương tác phong phú: Kanban Pipeline kéo-thả, bộ lọc động, form upload tài liệu, khung chat AI Copilot.
- **Nhóm màn hình chính:**
  - `Dashboard Điều hành`: KPI phễu tuyển dụng, cảnh báo hồ sơ tắc nghẽn, cảnh báo sắp hết hạn visa/COE.
  - `Ứng viên (Candidates)`: Danh sách, bộ lọc theo ngành Tokutei / JLPT / vị trí hiện tại (VN/JP), hồ sơ 360°, upload giấy tờ để AI bóc tách.
  - `Doanh nghiệp & Đơn tuyển (Companies & Jobs)`: Quản lý đối tác Nhật, yêu cầu đơn tuyển (Kyujinhyo), danh sách ứng viên gợi ý bởi AI.
  - `Pipeline Tuyển dụng`: Bảng Kanban theo từng giai đoạn từ Sourcing → Naitei → COE/Visa → Nhập cảnh.
  - `AI Copilot & Automation Monitor`: Lịch sử chạy AI, trạng thái workflow n8n, phê duyệt đề xuất của AI.

### 4.2. Application & Domain Layer (Next.js Server + TypeScript)
- Tách bạch rõ ràng giữa **Transport Layer** (Route Handlers / Server Actions chỉ lo parse input bằng Zod, kiểm tra quyền và trả response) và **Domain Service Layer** (`src/modules/<domain>/service.ts` chứa toàn bộ business logic).
- **Repository / Data Access Layer**: Gọi Supabase client đã định kiểu (`Database` types sinh từ Supabase CLI), tách biệt truy vấn SQL khỏi logic nghiệp vụ.

### 4.3. Data Layer (Supabase PostgreSQL + Storage + Auth)
Các thực thể dữ liệu cốt lõi (Core Domain Model):

| Bảng | Vai trò chính |
| :--- | :--- |
| `profiles` | Thông tin nhân sự nội bộ & vai trò (`admin`, `manager`, `recruiter`, `doc_specialist`) |
| `candidates` | Hồ sơ ứng viên Tokutei (thông tin cá nhân, JLPT/JFT, ngành nghề, nơi ở hiện tại, ngày hết hạn visa, nguồn lead, trạng thái) |
| `candidate_documents` | Metadata giấy tờ (CV, CCCD, hộ chiếu, Zairyu Card, bằng JLPT, chứng chỉ Tokutei), đường dẫn Storage & kết quả AI OCR |
| `companies` | Doanh nghiệp tiếp nhận tại Nhật & Tổ chức hỗ trợ đăng ký (RSO) |
| `jobs` | Đơn tuyển dụng (ngành Tokutei, tỉnh/thành phố, số lượng, lương cơ bản, yêu cầu tiếng Nhật, hạn tuyển) |
| `applications` | Mối liên kết Ứng viên ↔ Đơn tuyển, giai đoạn pipeline hiện tại, điểm AI Matching, kết quả phỏng vấn |
| `application_events` | Lịch sử chuyển giai đoạn, ghi chú phỏng vấn, mốc Naitei/COE |
| `visa_checklists` | Theo dõi tiến độ giấy tờ COE / chuyển đổi tư cách lưu trú theo từng ứng viên trúng tuyển |
| `ai_runs` | Log mọi lần gọi Gemini (task_type, model, input_ref, output_json, tokens, latency_ms, status) |
| `automation_events` | Outbox/Inbox log cho sự kiện gửi đi và nhận về từ n8n (hỗ trợ retry & chống trùng lặp) |

### 4.4. AI Layer (Google Gemini API — `@google/genai` >= 3.8.0, Interactions API)
Thiết kế theo mô hình **Task-based Model Routing** (sử dụng các model hiện hành được hỗ trợ chính thức):
- **Tác vụ tốc độ cao / cân bằng (`gemini-4-hydrogen`, hoặc `gemini-3.5-flash-lite` cho thông lượng lớn):**
  - Bóc tách thông tin từ ảnh/PDF giấy tờ & CV sang JSON chuẩn hóa (Multimodal + Structured Output).
  - Sàng lọc nhanh điều kiện cơ bản Tokutei (độ tuổi, chứng chỉ, tiếng Nhật).
  - Soạn tin nhắn nhắc lịch, tóm tắt ghi chú cuộc gọi.
- **Tác vụ suy luận sâu / chất lượng cao (`gemini-4-neon` hoặc `gemini-4-argon` / `gemini-4-carbon`):**
  - Chấm điểm & giải thích chi tiết mức độ phù hợp Ứng viên ↔ Đơn tuyển (Explainable Matching).
  - Chuyển đổi & hiệu đính hồ sơ Rirekisho tiếng Nhật chuẩn văn phong doanh nghiệp Nhật.
  - AI Copilot phân tích dữ liệu vận hành và đề xuất hành động ưu tiên.

### 4.5. Automation Layer (n8n)
Phân định ranh giới trách nhiệm rõ ràng giữa **Next.js** và **n8n**:
- **Next.js chịu trách nhiệm:** Source of truth về dữ liệu, nghiệp vụ cốt lõi, phân quyền, giao diện người dùng và gọi AI tương tác trực tiếp.
- **n8n chịu trách nhiệm:** Kết nối kênh ngoài, lịch trình định kỳ (Cron), chuỗi thông báo nhiều bước và tích hợp bên thứ ba.

Các workflow n8n trọng tâm:
1. **Lead Intake Workflow:** Nhận dữ liệu từ Facebook Lead Ads / Landing Page / Google Form / Zalo → chuẩn hóa → gọi `POST /api/webhooks/n8n/leads` tạo ứng viên mới và kích hoạt AI sàng lọc.
2. **Interview Reminder Workflow:** Khi Next.js bắn sự kiện `interview.scheduled` → n8n tạo lịch Google Calendar và gửi nhắc nhở trước 24h & 2h qua Email/Zalo/LINE.
3. **Visa & Document Alert Workflow (Cron hàng ngày):** Truy vấn danh sách ứng viên sắp hết hạn visa (< 60 ngày) hoặc thiếu giấy tờ COE quá hạn → gửi cảnh báo cho Recruiter/Document Specialist.
4. **Employer Update Workflow:** Khi ứng viên chuyển sang trạng thái `employer_review` (đã được Recruiter duyệt) → gửi gói hồ sơ tiếng Nhật tới doanh nghiệp đối tác.

---

## 5. Bảo Mật, Phân Quyền & Vận Hành

1. **Xác thực & Phân quyền (AuthN / AuthZ):**
   - Dùng Supabase Auth (Email/Password + hỗ trợ Magic Link / SSO sau này).
   - 4 vai trò nội bộ: `admin`, `manager`, `recruiter`, `doc_specialist`.
   - Áp dụng **Row Level Security (RLS)** ở tầng PostgreSQL kết hợp kiểm tra quyền ở tầng Server Actions / API Routes.
2. **Bảo vệ dữ liệu nhạy cảm (PII):**
   - Toàn bộ file CV, hộ chiếu, thẻ ngoại kiều nằm trong **Private Bucket** của Supabase Storage; chỉ truy cập qua Signed URL có thời hạn ngắn (60–300 giây).
   - Không lưu khóa bí mật (`GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `N8N_WEBHOOK_SECRET`) trong code hoặc biến `NEXT_PUBLIC_*`.
3. **Độ tin cậy & Giám sát:**
   - Validate tất cả biến môi trường khi khởi động bằng `@t3-oss/env-nextjs` hoặc Zod (`src/lib/env.ts`).
   - Ghi nhận lỗi có cấu trúc (structured logging), audit log cho thao tác thay đổi trạng thái hồ sơ.
   - Cơ chế `idempotency_key` cho mọi webhook từ n8n.

---

## 6. Đề Xuất Cấu Trúc Thư Mục Dự Án

```text
recruitment-os/
├── docs/
│   ├── ARCHITECTURE.md               # Kiến trúc hệ thống (file này)
│   ├── IMPLEMENTATION_PLAN.md        # Kế hoạch triển khai chi tiết theo giai đoạn
│   ├── DATABASE_SCHEMA.md            # (Phase 2) Thiết kế bảng, index & RLS chi tiết
│   └── N8N_WORKFLOWS.md              # (Phase 5) Đặc tả webhook & workflow n8n
├── supabase/
│   ├── migrations/                   # SQL migrations được quản lý theo version
│   └── seed.sql                      # Dữ liệu mẫu ngành Tokutei, công ty, đơn tuyển
├── n8n/
│   └── workflows/                    # File JSON export các workflow n8n để quản lý bằng Git
├── src/
│   ├── app/                          # Next.js App Router
│   │   ├── (auth)/                   # Trang đăng nhập, quên mật khẩu
│   │   ├── (dashboard)/              # Khu vực điều hành sau đăng nhập
│   │   │   ├── layout.tsx            # Sidebar, Header, Auth Guard
│   │   │   ├── page.tsx              # Executive Dashboard (KPI & Cảnh báo)
│   │   │   ├── candidates/           # Quản lý ứng viên & hồ sơ 360°
│   │   │   ├── companies/            # Doanh nghiệp tiếp nhận & RSO
│   │   │   ├── jobs/                 # Đơn tuyển dụng (Kyujinhyo)
│   │   │   ├── pipeline/             # Kanban tuyển dụng & theo dõi COE/Visa
│   │   │   └── copilot/              # AI Copilot & giám sát Automation
│   │   └── api/
│   │       ├── health/               # Health check endpoint
│   │       ├── ai/                   # Endpoints cho tác vụ AI (extract, match, translate)
│   │       └── webhooks/
│   │           └── n8n/              # Webhook nhận sự kiện từ n8n (có xác thực chữ ký)
│   ├── components/
│   │   ├── ui/                       # Base UI components (shadcn/ui)
│   │   ├── layout/                   # Sidebar, Topbar, Navigation
│   │   └── shared/                   # StatusBadge, DataTable, FileUploader, EmptyState
│   ├── modules/                      # Domain-driven modules (Service + Schema + Actions)
│   │   ├── candidates/               # schema.ts, service.ts, actions.ts, components/
│   │   ├── companies/
│   │   ├── jobs/
│   │   ├── pipeline/
│   │   ├── visa/
│   │   └── ai-copilot/
│   ├── lib/
│   │   ├── env.ts                    # Zod validation cho biến môi trường
│   │   ├── supabase/                 # client.ts, server.ts, admin.ts, middleware.ts
│   │   ├── ai/                       # gemini.ts, prompts/, schemas/, logger.ts
│   │   ├── n8n/                      # client.ts (gửi webhook), verify.ts (HMAC)
│   │   └── utils/                    # Format ngày, tiền tệ JPY/VND, hằng số ngành Tokutei
│   └── types/
│       ├── database.types.ts         # Auto-generated từ Supabase CLI
│       └── domain.ts                 # Kiểu dữ liệu nghiệp vụ dùng chung
├── .env.example                      # Mẫu biến môi trường (không chứa secret thật)
├── next.config.ts
├── tsconfig.json
└── package.json
```

---

## 7. Các Quyết Định Kiến Trúc Cần Xác Nhận Trước Khi Triển Khai

Trước khi bắt đầu Phase 1, cần chốt 4 điểm sau:
1. **Hạ tầng Supabase & n8n:** Dùng Supabase Cloud + n8n Cloud/VPS ngay từ đầu, hay cần cài Docker để chạy local?
2. **Ngôn ngữ giao diện (UI):** Tiếng Việt là chính (kèm thuật ngữ Tokutei Nhật–Việt) hay đa ngôn ngữ Việt–Nhật ngay từ MVP?
3. **Kênh giao tiếp ưu tiên cho n8n ở giai đoạn đầu:** Email + Google Calendar trước, hay tích hợp ngay Zalo OA / Facebook / LINE?
4. **Quy mô người dùng giai đoạn MVP:** Nội bộ đội tuyển dụng (Internal Ops) trước, hay cần ngay cổng đăng nhập riêng cho doanh nghiệp Nhật (Employer Portal)?
