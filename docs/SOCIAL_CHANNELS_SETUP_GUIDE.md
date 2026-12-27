# Hướng dẫn Kết nối Mạng xã hội Chính thức vào Recruitment OS

> **Nguyên tắc bảo mật:** Chỉ dùng **Official API** (không dùng tài khoản cá nhân / tool tự động hóa dễ bị khóa nick). Token được mã hóa AES-256-GCM khi lưu trong `channel_accounts` hoặc đặt trong **Environment Variables** của Vercel / `.env.local` (tuyệt đối không lưu raw token vào database hay đẩy lên GitHub). Mọi tin nhắn ứng viên gửi tới đều tự động dịch sang **Tiếng Việt** trong `/inbox` và **chỉ gửi đi sau khi nhân sự bấm Duyệt**.

---

## 0. Kết nối nhanh 1 bước (khuyên dùng — trong `/settings`)

1. Vào **Settings → Kết nối Mạng xã hội → Kết nối nhanh 1 bước**.
2. Chọn nhà cung cấp: **Meta (FB + IG + WhatsApp)** hoặc **Zalo Official Account**.
3. Chỉ cần dán **một Access Token** (Page Access Token / User Token / System User Token của Meta, hoặc OA Access Token của Zalo) rồi bấm **Tự động nhận diện**.
   - Hệ thống tự gọi Graph API / Zalo Open API để tìm đúng **Fanpage ID + tên**, **Instagram Business ID**, **WhatsApp Phone Number ID**, hoặc **Zalo OA ID** — không phải copy ID thủ công.
   - Nếu token là User/System User token, hệ thống tự lấy Page Access Token riêng cho từng Fanpage.
   - Token luôn được gửi trong header `Authorization` (không nằm trên URL/query string).
4. Bỏ tick tài khoản không muốn kết nối → bấm **Lưu & bật kênh**. Token được mã hóa AES-256-GCM trong `channel_accounts` và kênh tự bật.
5. (Tùy chọn) Mở **Tùy chọn: App Secret & Verify Token cho Webhook** để dán Meta App Secret và bấm **Tạo mã** cho Verify Token (dùng khi cấu hình webhook Meta).
6. Nếu token thiếu quyền khiến không tự nhận diện được (đặc biệt WhatsApp), bấm **Kết nối thủ công** trên từng kênh để nhập ID + token như trước.

> **Quyền token gợi ý cho Meta:** `pages_show_list`, `pages_messaging`, `instagram_basic`, `instagram_manage_messages`, `whatsapp_business_messaging`, `business_management` (tùy kênh dùng).

---

## 1. Kết nối Meta (WhatsApp Business + Facebook Messenger + Instagram) — 1 App duy nhất

### Bước 1: Tạo Meta Developer App
1. Vào https://developers.facebook.com/apps → **Create App** → chọn loại **Business**.
2. Thêm các sản phẩm (Products) bạn dùng:
   - **WhatsApp** *(chủ lực cho ứng viên Indonesia)*
   - **Messenger** *(cho Fanpage tuyển dụng)*
   - **Instagram** *(nếu nhận inbox từ IG Business)*
3. Vào **App Settings → Basic**, copy **App Secret** → lưu vào biến `META_APP_SECRET`.
4. Tự đặt 1 chuỗi bí mật bất kỳ (ví dụ `recos_meta_verify_2026_...`) → lưu vào biến `META_WEBHOOK_VERIFY_TOKEN`.

### Bước 2: Lấy Access Token cho từng kênh
- **WhatsApp Business Cloud API:**
  - Vào **WhatsApp → API Setup** → copy **Phone Number ID** → `WHATSAPP_PHONE_NUMBER_ID`.
  - Tạo **System User Permanent Token** trong Meta Business Settings (quyền `whatsapp_business_messaging`) → `WHATSAPP_CLOUD_ACCESS_TOKEN`.
- **Facebook Messenger:**
  - Vào **Messenger → API Setup** → gắn Fanpage → tạo **Page Access Token** → `META_PAGE_ACCESS_TOKEN`.
- **Instagram Messaging:**
  - Gắn tài khoản Instagram Business với Fanpage → dùng **Page/IG Access Token** → `INSTAGRAM_PAGE_ACCESS_TOKEN`.

### Bước 3: Điền biến môi trường & Gắn Webhook
1. Dán các biến trên vào **Vercel → Project Settings → Environment Variables** (và `.env.local` khi chạy local) rồi **Redeploy** Vercel.
2. Trong Meta App → **Webhooks**, điền:
   - **Callback URL:** `https://<domain-vercel-cua-ban>/api/webhooks/meta`
   - **Verify Token:** đúng giá trị `META_WEBHOOK_VERIFY_TOKEN`
3. Bấm **Verify and Save**, sau đó đăng ký (Subscribe) sự kiện **`messages`** (cho WhatsApp / Messenger / Instagram).
4. Vào trang **`/settings`** trên Recruitment OS → bấm **Bật kênh** tương ứng (`whatsapp`, `messenger`, `instagram`).

---

## 2. Kết nối Zalo Official Account (Zalo OA — Ứng viên Việt Nam)

### Bước 1: Tạo ứng dụng trên Zalo Developers
1. Vào https://developers.zalo.me → tạo App và liên kết với **Zalo Official Account (OA)** đã xác thực của công ty.
2. Copy **App ID** → `ZALO_OA_APP_ID`.
3. Copy **OA Secret Key** (trong mục Webhook) → `ZALO_OA_SECRET_KEY`.
4. Cấp quyền OA và lấy **OA Access Token** → `ZALO_OA_ACCESS_TOKEN`.

### Bước 2: Điền biến môi trường & Gắn Webhook
1. Thêm `ZALO_OA_APP_ID`, `ZALO_OA_SECRET_KEY`, `ZALO_OA_ACCESS_TOKEN` vào **Vercel Environment Variables** (và `.env.local`) rồi **Redeploy**.
2. Trong **Zalo Developers → Webhook**, dán:
   - **Webhook URL:** `https://<domain-vercel-cua-ban>/api/webhooks/zalo-oa`
   - Bật sự kiện **`user_send_text`**.
3. Vào trang **`/settings`** trên Recruitment OS → bấm **Bật kênh `zalo_oa`**.

---

## 3. Luồng hoạt động sau khi kết nối

1. Ứng viên Indonesia nhắn WhatsApp/Messenger: *"Halo Kak, saya mau daftar Tokutei Ginou Kaigo."*
2. Webhook `/api/webhooks/meta` xác thực chữ ký `X-Hub-Signature-256`, chống trùng qua `channel_webhook_events`, tự tạo hồ sơ lead (nếu ứng viên mới), lưu nguyên văn tiếng Indonesia, dịch sang **Tiếng Việt** và tạo sẵn bản nháp trả lời tiếng Indonesia chờ duyệt.
3. Bạn mở **`/inbox`** trên Recruitment OS → đọc bằng **Tiếng Việt**, gõ trả lời bằng **Tiếng Việt** (hoặc dùng bản nháp AI), kiểm tra bản dịch tiếng Indonesia → bấm **Duyệt & Gửi ngay** → tin nhắn bay thẳng về WhatsApp/Messenger của ứng viên!


---

## 4. Kết nối WhatsApp Web bằng mã QR (tùy chọn, KHÔNG chính thức)

Ngoài WhatsApp Business Cloud API chính thức ở trên, Recruitment OS còn hỗ trợ cầu nối tự vận hành (`npm run wa:bridge`) để liên kết thiết bị WhatsApp Web bằng mã QR trong **Settings → WhatsApp Web — Quét mã QR** (chỉ `SUPER_ADMIN` / `ADMIN`), tự đồng bộ tin vào `/inbox`, tự dịch Tiếng Việt và giữ nguyên nguyên tắc **Duyệt trước khi gửi**.

- Hướng dẫn đầy đủ, cảnh báo rủi ro khóa số, giới hạn serverless và xử lý sự cố: [`docs/WHATSAPP_WEB_QR_BRIDGE.md`](./WHATSAPP_WEB_QR_BRIDGE.md).
- Đây là giao thức **không chính thức** (Baileys), không thay thế Cloud API cho hotline doanh nghiệp; chỉ dùng thử nghiệm với số phụ, không gửi hàng loạt.
