# WhatsApp Web (QR Linked-Device) Bridge

> **Cảnh báo:** Đây là cầu nối **không chính thức** dùng giao thức "thiết bị liên kết" của WhatsApp Web (thư viện [Baileys](https://github.com/WhiskeySockets/Baileys)), **không phải** WhatsApp Business Cloud API chính thức của Meta. Meta không cung cấp API QR liên kết thiết bị cho Cloud API. Việc dùng có thể khiến số WhatsApp bị hạn chế hoặc khóa (đặc biệt khi gửi hàng loạt hoặc dùng số cá nhân quan trọng). Với hotline doanh nghiệp, hãy ưu tiên **WhatsApp Business Cloud API chính thức** trong Settings → Kênh mạng xã hội.

## Vì sao cần bridge chạy thường trực?

WhatsApp Web giữ một kết nối WebSocket liên tục với máy chủ WhatsApp. Next.js trên Vercel serverless **không thể** duy trì kết nối này. Kiến trúc:

```
Điện thoại WhatsApp (ứng viên)
        │  (WhatsApp Web multi-device)
        ▼
scripts/wa-web-bridge.mjs  (Node process thường trực: máy cá nhân hoặc VPS)
   • Baileys socket + .wa-web-auth/ (phiên đăng nhập, đã gitignore)
   • HTTP control API riêng tư: 127.0.0.1:4311 (x-bridge-secret)
   • Inbound queue + HMAC-SHA256 (x-wa-bridge-signature)
        │  POST /api/whatsapp-web/inbound
        ▼
Next.js (Recruitment OS)
   • ingestVerifiedWebhookMessage → conversations (metadata.transport="wa_web", external_thread_id="waweb:<jid>")
   • Tự dịch Tiếng Việt (Gemini) + tạo bản nháp AI + approval "pending"
   • Trả lời/gửi đi CHỈ qua MessageDeliveryService sau khi duyệt (DB hash gate + message_delivery_logs)
        │  POST /send (x-bridge-secret)
        ▼
Bridge → WhatsApp Web gửi tin đã duyệt
```

## Cài đặt

1. Cài dependencies (đã có trong `package.json`):

   ```powershell
   npm install
   ```

2. Thêm vào `.env.local` (dùng chung cho cả Next.js và bridge; **không commit**):

   ```env
   # Sinh chuỗi bí mật >= 16 ký tự (ví dụ: openssl rand -hex 32)
   WA_WEB_BRIDGE_SECRET=<chuỗi bí mật >= 16 ký tự>
   WA_WEB_BRIDGE_URL=http://127.0.0.1:4311
   WA_BRIDGE_CALLBACK_URL=http://127.0.0.1:3000/api/whatsapp-web/inbound
   # Tùy chọn: WA_WEB_BRIDGE_HOST=127.0.0.1, WA_WEB_BRIDGE_PORT=4311,
   #           WA_WEB_AUTH_DIR=.wa-web-auth, WA_BRIDGE_LOG_LEVEL=silent
   ```

   Nếu Next.js deploy trên Vercel còn bridge chạy trên VPS, cần:
   - Đặt `WA_WEB_BRIDGE_URL` trỏ tới địa chỉ bridge có thể truy cập từ Vercel (qua HTTPS reverse proxy / tunnel có xác thực), **không** mở công khai HTTP không mã hóa.
   - Đặt `WA_BRIDGE_CALLBACK_URL=https://<domain-nextjs>/api/whatsapp-web/inbound`.
   - Bật/tắt kênh `whatsapp` (nút Kết nối sẽ tự bật `communication_channels.is_enabled`).

3. Chạy Next.js và bridge (hai cửa sổ terminal):

   ```powershell
   npm run dev
   npm run wa:bridge
   ```

4. **Quét QR ngay trên web (không cần đăng nhập khi chạy local):**
   - Trên máy chạy Next.js, mở **`http://localhost:3000/wa-web`** — trang này gọi bridge trực tiếp qua Server Actions, hiển thị mã QR tự làm mới, nút **Tạo mã QR mới / Ngắt kết nối** và trạng thái bridge.
   - Bảo vệ: chỉ cho phép truy cập từ loopback (`localhost` / `127.0.0.1` / `::1`) khi `NODE_ENV !== "production"` hoặc khi đặt `WA_WEB_PAIRING_ALLOW_LOOPBACK=1`; ngoài ra có thể đặt `WA_WEB_PAIRING_TOKEN` (>= 16 ký tự) và mở `/wa-web?token=<token>` (trang trả 404 nếu không đủ điều kiện). Các API `/api/whatsapp-web/status|connect|disconnect` vẫn chỉ dành cho `SUPER_ADMIN` / `ADMIN` đã đăng nhập.
   - Hoặc đăng nhập **ADMIN / SUPER_ADMIN** → **Settings** → mục **WhatsApp Web — Quét mã QR** → bấm **Kết nối / Tạo mã QR**.
5. Trên điện thoại: WhatsApp → Cài đặt / menu 3 chấm → **Thiết bị đã liên kết** → **Liên kết thiết bị** → quét mã.

> **Lưu ý khi chạy local:** nếu `.env.local` chưa có `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` thì đăng nhập/Settings/Inbox chưa dùng được; trang `/wa-web` vẫn hoạt động để liên kết thiết bị và kiểm tra bridge. Tin nhắn đến chỉ được ingest vào Inbox khi đã cấu hình Supabase (server-side secret key + migrations).

## Luồng xử lý

- **Tin đến (1-1, bỏ qua group/broadcast/newsletter/echo):** bridge ký HMAC-SHA256 và gửi `/api/whatsapp-web/inbound`; Next.js xác thực chữ ký trên raw body (fail-closed nếu thiếu secret), ingest idempotent (`channel_webhook_events`), lưu tin gốc + bản dịch Tiếng Việt (`message_translations`), tạo bản nháp AI + approval `pending`. **Không bao giờ tự gửi.**
- **Dịch trực tiếp trong Inbox:**
  - Tin không phải Tiếng Việt tự động được dịch (`Tự động dịch AI: Bật/Tắt`).
  - Nút **Dịch AI** trên bong bóng tin nhắn gọi `POST /api/inbox/messages/[id]/translate` (RBAC `conversations:write`, kiểm tra `ai:consult`, RLS theo ứng viên, ưu tiên bản dịch đã lưu).
  - Bong bóng gửi đi (outbound) hiển thị nghĩa Tiếng Việt lấy từ `staff_translation_vi` của bản nháp đã duyệt.
- **Gửi đi:** Chỉ qua `MessageDeliveryService.deliverApprovedMessage` sau khi approval được duyệt và khớp SHA-256; hội thoại có `transport="wa_web"` / tiền tố `waweb:` đi qua bridge `/send`, hội thoại Cloud API vẫn đi adapter chính thức. Không có API nào cho phép gửi text thô chưa duyệt.
- **Inbox trực tiếp:** tự động poll khi tab đang mở (~3.5 giây cho hội thoại đang xem, ~9 giây cho danh sách).
- **Graceful degradation:** lỗi Gemini khi dịch/soạn nháp không làm mất tin nhắn; tin vẫn vào Inbox và có thể dịch lại thủ công.

## Bảo mật & vận hành

| Hạng mục | Cơ chế |
|---|---|
| HTTP control API của bridge | Chỉ nghe `127.0.0.1` mặc định; mọi request cần `x-bridge-secret` so sánh timing-safe |
| Callback inbound | HMAC-SHA256 `x-wa-bridge-signature = sha256=<hex>` trên raw body; thiếu secret → 503, sai chữ ký → 401 |
| Quyền quản lý QR | Chỉ `SUPER_ADMIN` / `ADMIN`; rate limit; `Cache-Control: no-store` |
| Phiên đăng nhập | `.wa-web-auth/` (và `.wa-web-data/`) trong `.gitignore` — **không commit, không chia sẻ** |
| Phạm vi tin nhắn | Chỉ chat 1-1 (`@s.whatsapp.net` / `@lid`); từ chối `@g.us`, broadcast, newsletter |
| Gửi đi | 100% Approval-First + hash gate DB + idempotency `message_delivery_logs` |

## Xử lý sự cố

- **Settings báo "Bridge chưa chạy":** kiểm tra `npm run wa:bridge` còn sống, đúng `WA_WEB_BRIDGE_URL`, cùng `WA_WEB_BRIDGE_SECRET`.
- **"Đã bị đăng xuất" / 401:** điện thoại đã gỡ thiết bị liên kết; bridge đã xóa phiên cục bộ — bấm **Kết nối / Tạo mã QR** lại.
- **"Bị thay thế bởi thiết bị khác" (440):** cùng số đang mở phiên Web khác; đóng phiên kia rồi kết nối lại.
- **Không thấy tin trong Inbox:** xem `WA_BRIDGE_LOG_LEVEL=info` khi chạy bridge; kiểm tra bridge có báo "Chưa chuyển được tin" không và Next.js có chạy không.
- **Ngắt kết nối:** bấm **Ngắt kết nối & đăng xuất** trong Settings (gọi `logout()` và xóa `.wa-web-auth/`).
- **Đổi số / reset hoàn toàn:** dừng bridge, xóa thư mục `.wa-web-auth/`, chạy lại và quét lại.

## Giới hạn đã biết

- Bridge lưu hàng đợi tin đến trong bộ nhớ; tắt bridge đột ngột có thể mất tin đang chờ chuyển (chưa retry bền vững trên đĩa).
- Tin có media chỉ được ingest dạng mô tả văn bản (`[Hình ảnh]`, `[Tệp: ...]`, caption) — không tải media.
- Không hỗ trợ nhóm, trạng thái, kênh newsletter.
- Rủi ro khóa số thuộc về chính sách WhatsApp; dùng số phụ cho thử nghiệm, không gửi hàng loạt.
