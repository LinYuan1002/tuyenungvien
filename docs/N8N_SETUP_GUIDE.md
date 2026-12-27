# Hướng Dẫn Cấu Hình & Tích Hợp n8n — Workflow Candidate Intake

> **Phiên bản:** 1.0  
> **Endpoint đích:** `POST /api/webhooks/n8n/candidate-intake`  
> **Execution Log API:** `GET /api/webhooks/n8n/executions`  
> **Workflow Export (không chứa secret):** `n8n/workflows/candidate-intake.json`

---

## 1. Luồng Xử Lý Candidate Intake (7 Bước)

```text
Webhook n8n (dữ liệu mẫu / nguồn ngoài)
  → 1. Xác thực Webhook (HMAC-SHA256 hoặc Header Secret)
  → 2. Validate dữ liệu đầu vào (Zod Schema)
  → 3. Kiểm tra trùng lặp (X-Idempotency-Key + email / phone / candidate_code)
  → 4. Lưu ứng viên vào Supabase (public.candidates — có retry)
  → 5. Gọi Gemini Screening AI (chấm điểm 0-100, tóm tắt VI/JA, có retry + fallback model)
  → 6. Lưu kết quả phân loại vào Supabase (stage, ai_match_score, ai_summary_vi/ja)
  → 7. Ghi Execution Log (audit_logs) & Tạo thông báo trên Dashboard (activities)
```

---

## 2. Cấu Hình Biến Môi Trường (Tuyệt Đối Không Hardcode Secret)

### 2.1. Phía Recruitment OS (`.env.local`)
Tạo một chuỗi ngẫu nhiên mạnh (ít nhất 32 ký tự), ví dụ bằng `openssl rand -hex 32`, và đặt vào `.env.local`:

```env
N8N_WEBHOOK_BASE_URL="https://your-n8n-instance.example.com/webhook"
N8N_WEBHOOK_SECRET="chuoi-bi-mat-ngau-nhien-cua-ban"
```

> **Lưu ý bảo mật:** Endpoint `/api/webhooks/n8n/candidate-intake` sẽ tự động từ chối (`401`) nếu `N8N_WEBHOOK_SECRET` chưa được đặt hoặc vẫn để giá trị mặc định `change-me-to-a-strong-random-secret`.

### 2.2. Phía n8n (Environment Variables / Credentials)
Trong máy chủ n8n (Cloud hoặc VPS), cấu hình 2 biến môi trường:
- `RECRUITMENT_OS_API_URL`: URL của Recruitment OS (VD: `https://recruitment.yourdomain.com` hoặc `http://host.docker.internal:3000` khi test local).
- `N8N_WEBHOOK_SECRET`: **Trùng khớp 100%** với `N8N_WEBHOOK_SECRET` trong `.env.local`.

---

## 3. Import Workflow Vào n8n

1. Mở giao diện n8n → **Workflows** → **Import from File**.
2. Chọn file `n8n/workflows/candidate-intake.json`.
3. Kiểm tra node **Call Recruitment OS Intake API**:
   - Đã bật sẵn **Retry On Fail** (`maxTries: 3`, `waitBetweenTries: 2000ms`).
   - Nhánh lỗi (`onError: continueErrorOutput`) nối sang node **Respond Failure & Alert**.
   - Header xác thực đọc động từ `={{ $env.N8N_WEBHOOK_SECRET }}` — hoàn toàn không có secret cứng trong JSON.
4. Bấm **Save** và bật **Active** khi sẵn sàng nhận request.

---

## 4. Cơ Chế Xác Thực, Chống Trùng Lặp & Cảnh Báo Lỗi

| Cơ chế | Cách hoạt động |
| :--- | :--- |
| **Webhook Auth** | Hỗ trợ 2 cách: (1) Chữ ký HMAC-SHA256 của raw body trong header `X-RecruitmentOS-Signature`, hoặc (2) Shared Secret timing-safe trong header `X-N8N-Webhook-Secret` / `Authorization: Bearer ...`. |
| **Validation** | Validate toàn bộ trường bằng Zod; sai định dạng trả `400` và ghi cảnh báo lỗi lên Dashboard. |
| **Chống trùng lặp** | Kiểm tra 2 lớp: (1) `X-Idempotency-Key` trong `audit_logs`, (2) Trùng `candidate_code`, `email` hoặc `phone` trong `candidates`. Nếu trùng trả `200` kèm `deduplicated: true`. |
| **Retry** | Retry 3 lần ở node HTTP Request của n8n + retry có backoff ở server khi gọi Supabase và Gemini Screening AI (kèm fallback `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite`). |
| **Execution Log & Thông báo lỗi** | Mọi lần chạy (thành công, trùng lặp, thất bại) được ghi vào `public.audit_logs` và `public.activities` (`activity_type = 'n8n_event'`), hiển thị trực tiếp tại mục **Thông báo & Nhật ký n8n** trên trang **Overview**. |

---

## 5. Kiểm Thử Nhanh Bằng Dữ Liệu Mẫu (`curl`)

```bash
curl -X POST http://localhost:3000/api/webhooks/n8n/candidate-intake \
  -H "Content-Type: application/json" \
  -H "X-N8N-Webhook-Secret: <N8N_WEBHOOK_SECRET>" \
  -H "X-Idempotency-Key: sample-intake-001" \
  -d '{
    "full_name": "Phạm Thị Thu Hà",
    "nationality": "Vietnam",
    "email": "thuha.sample@example.com",
    "phone": "+84909888777",
    "jlpt_level": "N3",
    "tokutei_sector": "food_service",
    "tokutei_cert_passed": true,
    "location_status": "vietnam",
    "notes": "Đã có chứng chỉ Tokutei Nhà hàng, sẵn sàng phỏng vấn."
  }'
```

Xem lịch sử chạy và cảnh báo lỗi:
```bash
curl http://localhost:3000/api/webhooks/n8n/executions
```


---

## 6. Webhook `/marketing-publish` & Mã Hóa HMAC (Bản vá bảo mật)

Khi bấm **Đăng bài** trong mục **Marketing** (chỉ `SUPER_ADMIN`/`ADMIN`), Recruitment OS gửi `POST` tới `${N8N_WEBHOOK_BASE_URL}/marketing-publish` với:

- Header `X-RecruitmentOS-Signature`: `HMAC-SHA256(rawBody, N8N_WEBHOOK_SECRET)` dạng hex (không còn gửi shared secret thô `x-webhook-secret`).
- Body JSON: `{ event: "marketing.post.approved", approvedAt, approvedBy, jobOrderId, jobOrderCode, language, headline, caption, hashtags, fullMessage, hasImage, imagePublicUrl, imageDataUrl, videoInteractionId }`.

Trên workflow n8n `/marketing-publish`, cần xác thực chữ ký bằng raw body trước khi đăng:

1. Bật **Raw Body** / đọc raw request body (không parse rồi `JSON.stringify` lại vì có thể đổi thứ tự/khoảng trắng).
2. Tính `hex(HMAC-SHA256(rawBody, $env.N8N_WEBHOOK_SECRET))` và so sánh timing-safe với header `X-RecruitmentOS-Signature`; nếu sai trả `401`.
3. Chỉ sau khi xác thực mới đăng lên Facebook/Instagram hoặc kênh đích.

> **Lưu ý:** `N8N_WEBHOOK_SECRET` phải ≥ 16 ký tự và không được là giá trị mẫu (`change-me-to-a-strong-random-secret`...). Nếu chưa cấu hình đủ, Recruitment OS sẽ trả trạng thái `not_configured` thay vì gửi webhook.

### 6.1. Biến môi trường bảo mật bổ sung (khuyến nghị)

```env
# Khóa riêng AES-256-GCM cho user AI keys & channel credentials (tối thiểu 32 bytes)
AI_KEY_ENCRYPTION_SECRET=""

# Meta (WhatsApp / Messenger / Instagram) — có thể cấu hình qua Settings → Kết nối Mạng xã hội
META_APP_SECRET=""
META_WEBHOOK_VERIFY_TOKEN=""
META_PAGE_ID=""
META_PAGE_ACCESS_TOKEN=""
META_INSTAGRAM_ACCOUNT_ID=""
WHATSAPP_PHONE_NUMBER_ID=""
WHATSAPP_CLOUD_ACCESS_TOKEN=""

# Zalo Official Account
ZALO_OA_APP_ID=""
ZALO_OA_SECRET_KEY=""
ZALO_OA_ACCESS_TOKEN=""
ZALO_OA_ID=""
```

- Webhook Meta/Zalo ưu tiên xác thực bằng app secret lưu mã hóa trong `channel_accounts` (Settings) và fallback về biến môi trường.
- Tin gửi ra kênh (kể cả `messages/deliver`) resolve credentials từ DB trước rồi mới fallback env.
