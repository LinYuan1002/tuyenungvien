#!/usr/bin/env node
/**
 * Recruitment OS — WhatsApp Web (QR Linked-Device) Self-Hosted Companion Bridge
 * ==============================================================================
 * CẢNH BÁO QUAN TRỌNG:
 * - Đây là cầu nối dùng giao thức "thiết bị liên kết" (multi-device) KHÔNG CHÍNH THỨC
 *   của WhatsApp Web (thư viện Baileys). Meta KHÔNG cung cấp API QR liên kết thiết bị
 *   cho WhatsApp Business Cloud API. Việc dùng có thể khiến số WhatsApp bị hạn chế/khóa.
 * - Chỉ dành cho môi trường tự vận hành (máy cá nhân/VPS luôn bật). KHÔNG deploy serverless
 *   (Vercel) vì cần kết nối WebSocket thường trực 24/7.
 * - File phiên đăng nhập lưu tại WA_WEB_AUTH_DIR (mặc định ./.wa-web-auth, đã gitignore).
 *   TUYỆT ĐỐI không commit thư mục này hoặc chia sẻ cho người khác.
 * - Mọi HTTP endpoint đều yêu cầu header `x-bridge-secret` = WA_WEB_BRIDGE_SECRET (>= 16 ký tự).
 * - Mọi tin nhắn chuyển sang Next.js được ký HMAC-SHA256 bằng cùng secret.
 * - Luồng gửi đi vẫn đi qua Approval-First: chỉ gửi tin đã được duyệt & khớp SHA-256 ở server.
 *
 * Chạy:
 *   npm run wa:bridge
 * Biến môi trường (trong .env.local hoặc shell):
 *   WA_WEB_BRIDGE_SECRET=<chuỗi bí mật >= 16 ký tự>   (bắt buộc, trùng với Next.js)
 *   WA_BRIDGE_CALLBACK_URL=http://127.0.0.1:3000/api/whatsapp-web/inbound (mặc định)
 *   WA_WEB_BRIDGE_HOST=127.0.0.1                        (mặc định)
 *   WA_WEB_BRIDGE_PORT=4311                             (mặc định)
 *   WA_WEB_AUTH_DIR=.wa-web-auth                        (mặc định)
 *   WA_BRIDGE_LOG_LEVEL=silent                          (pino level; đặt "info"/"debug" khi cần gỡ lỗi)
 */

import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { createHmac, timingSafeEqual } from "node:crypto";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  // Renamed locally so ESLint does not mistake this Baileys helper for a React Hook.
  useMultiFileAuthState as openMultiFileAuthState,
} from "@whiskeysockets/baileys";
import pino from "pino";
import QRCode from "qrcode";

const BRIDGE_VERSION = "1.0.0";
const MAX_BODY_BYTES = 128 * 1024;
const WA_JID_RE = /^\d{5,20}@(s\.whatsapp\.net|lid)$/;
const MAX_TEXT_LENGTH = 8000;
const MAX_INBOUND_TEXT_LENGTH = 4900;

function log(...args) {
  console.log(`[wa-bridge ${new Date().toISOString()}]`, ...args);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readConfig() {
  const host = process.env.WA_WEB_BRIDGE_HOST?.trim() || "127.0.0.1";
  const portRaw = process.env.WA_WEB_BRIDGE_PORT?.trim() || "4311";
  const port = Number(portRaw);
  const secret = process.env.WA_WEB_BRIDGE_SECRET?.trim() || "";
  const authDir = path.resolve(
    process.cwd(),
    process.env.WA_WEB_AUTH_DIR?.trim() || ".wa-web-auth"
  );
  const callbackUrl =
    process.env.WA_BRIDGE_CALLBACK_URL?.trim() ||
    "http://127.0.0.1:3000/api/whatsapp-web/inbound";
  const logLevel = process.env.WA_BRIDGE_LOG_LEVEL?.trim() || "silent";

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("WA_WEB_BRIDGE_PORT không hợp lệ (cần số từ 1 đến 65535).");
  }
  if (secret.length < 16) {
    throw new Error(
      "Thiếu hoặc quá ngắn WA_WEB_BRIDGE_SECRET (bắt buộc >= 16 ký tự và phải trùng với Next.js server)."
    );
  }
  if (authDir.length < 4 || authDir === process.cwd() || authDir === path.parse(authDir).root) {
    throw new Error("WA_WEB_AUTH_DIR không hợp lệ hoặc quá rộng (không được trỏ vào thư mục gốc dự án).");
  }

  let parsedCallback;
  try {
    parsedCallback = new URL(callbackUrl);
  } catch {
    throw new Error("WA_BRIDGE_CALLBACK_URL không phải URL hợp lệ.");
  }
  if (parsedCallback.protocol !== "http:" && parsedCallback.protocol !== "https:") {
    throw new Error("WA_BRIDGE_CALLBACK_URL chỉ hỗ trợ http:// hoặc https://.");
  }

  return {
    host,
    port,
    secret,
    authDir,
    callbackUrl,
    logLevel,
  };
}

const config = readConfig();
const pinoLogger = pino({ level: config.logLevel });

const state = {
  status: "starting", // starting | disconnected | connecting | pairing | connected
  connected: false,
  qrDataUrl: null,
  qrUpdatedAt: null,
  me: null, // { id, name, number }
  hasAuth: false,
  lastError: null,
  lastDisconnectReason: null,
  connectedAt: null,
  startedAt: new Date().toISOString(),
};

/** @type {ReturnType<typeof makeWASocket> | null} */
let sock = null;
let manualStop = false;
let reconnectTimer = null;
let reconnectAttempts = 0;
let socketGeneration = 0;

/** Inbound event queue (bridge -> Next.js). */
const pendingInbound = [];
let flushingInbound = false;
let flushTimer = null;

function snapshot() {
  let authDirConfigured = true;
  return {
    bridgeVersion: BRIDGE_VERSION,
    status: state.status,
    connected: state.connected,
    qrDataUrl: state.qrDataUrl,
    qrUpdatedAt: state.qrUpdatedAt,
    me: state.me,
    hasAuth: state.hasAuth,
    lastError: state.lastError,
    lastDisconnectReason: state.lastDisconnectReason,
    connectedAt: state.connectedAt,
    startedAt: state.startedAt,
    pendingInbound: pendingInbound.length,
    callbackUrl: config.callbackUrl,
    uptimeSec: Math.round(process.uptime()),
    authDirConfigured,
  };
}

function verifySecret(req) {
  const provided = req.headers["x-bridge-secret"];
  if (typeof provided !== "string") return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(config.secret, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

function sendJson(res, statusCode, payload) {
  if (res.headersSent) return;
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

function sendError(res, statusCode, code, message) {
  sendJson(res, statusCode, { ok: false, error: { code, message } });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        const err = new Error("body_too_large");
        err.code = "BODY_TOO_LARGE";
        req.destroy();
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          reject(new Error("invalid_json"));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new Error("invalid_json"));
      }
    });
    req.on("error", reject);
  });
}

async function clearAuthDir() {
  try {
    await fs.rm(config.authDir, { recursive: true, force: true });
  } catch (err) {
    console.error("[wa-bridge] Không thể xóa thư mục phiên:", err instanceof Error ? err.message : err);
  }
}

function normalizeOwnNumber(id) {
  if (typeof id !== "string" || !id) return null;
  const digits = id.split("@")[0].split(":")[0];
  return /^\d{5,20}$/.test(digits) ? `+${digits}` : null;
}

function scheduleReconnect(reason) {
  if (manualStop || reconnectTimer) return;
  reconnectAttempts += 1;
  const delayMs = Math.min(30_000, 1500 * Math.pow(2, Math.min(reconnectAttempts - 1, 4)));
  log(`Lên lịch kết nối lại WhatsApp Web sau ${Math.round(delayMs / 1000)}s (${reason || "disconnect"}).`);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!manualStop) void startSocket();
  }, delayMs);
}

async function handleConnectionUpdate(currentSock, generation, update) {
  if (generation !== socketGeneration) return;

  if (update.qr) {
    try {
      const dataUrl = await QRCode.toDataURL(update.qr, {
        errorCorrectionLevel: "M",
        margin: 1,
        width: 280,
        color: { dark: "#12211e", light: "#ffffff" },
      });
      if (generation !== socketGeneration) return;
      state.qrDataUrl = dataUrl;
      state.qrUpdatedAt = new Date().toISOString();
      state.status = "pairing";
      state.connected = false;
      state.lastError = null;
      log("Mã QR mới đã sẵn sàng. Mở Settings → WhatsApp Web (QR) để quét, hoặc quét mã ASCII bên dưới.");
      try {
        const ascii = await QRCode.toString(update.qr, { type: "terminal", small: true });
        if (generation === socketGeneration) console.log(ascii);
      } catch {
        // ASCII terminal rendering is best-effort.
      }
    } catch (err) {
      state.lastError = err instanceof Error ? err.message : "Không thể tạo ảnh QR.";
    }
    return;
  }

  if (update.connection === "open") {
    state.connected = true;
    state.status = "connected";
    state.qrDataUrl = null;
    state.qrUpdatedAt = null;
    state.lastError = null;
    state.lastDisconnectReason = null;
    state.connectedAt = new Date().toISOString();
    state.hasAuth = true;
    const user = currentSock?.user ?? sock?.user;
    state.me = {
      id: typeof user?.id === "string" ? user.id : null,
      name: typeof user?.name === "string" ? user.name : null,
      number: normalizeOwnNumber(user?.id),
    };
    reconnectAttempts = 0;
    log(
      `Đã kết nối WhatsApp Web: ${state.me.name || state.me.number || state.me.id || "tài khoản WhatsApp"}.`
    );
    void flushInboundQueue();
    return;
  }

  if (update.connection === "close") {
    const disconnectError = update.lastDisconnect?.error;
    const statusCode =
      disconnectError?.output?.statusCode ?? disconnectError?.statusCode ?? null;
    const errorMessage =
      typeof disconnectError?.message === "string"
        ? disconnectError.message
        : "Mất kết nối WhatsApp Web.";

    if (sock === currentSock) sock = null;
    state.connected = false;
    state.qrDataUrl = null;
    state.qrUpdatedAt = null;

    if (manualStop) {
      state.status = "disconnected";
      state.lastDisconnectReason = "manual";
      return;
    }

    if (statusCode === DisconnectReason.loggedOut || statusCode === 401) {
      state.status = "disconnected";
      state.me = null;
      state.hasAuth = false;
      state.connectedAt = null;
      state.lastDisconnectReason = "logged_out";
      state.lastError =
        "Thiết bị đã bị đăng xuất khỏi WhatsApp (hoặc bị thu hồi). Hãy bấm Kết nối để tạo mã QR mới.";
      await clearAuthDir();
      log("Phiên WhatsApp Web đã bị đăng xuất. Đã xóa phiên cục bộ.");
      return;
    }

    if (
      statusCode === DisconnectReason.connectionReplaced ||
      statusCode === 440
    ) {
      state.status = "disconnected";
      state.lastDisconnectReason = "connection_replaced";
      state.lastError =
        "Phiên WhatsApp Web đã bị thay thế bởi một thiết bị khác dùng cùng tài khoản. Hãy đóng phiên kia rồi bấm Kết nối lại.";
      log("Kết nối bị thay thế bởi thiết bị khác (connectionReplaced).");
      return;
    }

    state.status = "disconnected";
    state.lastDisconnectReason = statusCode ? String(statusCode) : "connection_closed";
    state.lastError = `Mất kết nối WhatsApp Web (${errorMessage}). Đang tự kết nối lại...`;
    log(`Kết nối đóng (code=${statusCode ?? "?"}): ${errorMessage}`);
    scheduleReconnect(state.lastDisconnectReason);
  }
}

function stripControl(value, maxLength) {
  if (typeof value !== "string") return "";
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function unwrapMessage(message, depth = 0) {
  if (!message || depth > 3) return message;
  const wrapper =
    message.ephemeralMessage?.message ||
    message.viewOnceMessage?.message ||
    message.viewOnceMessageV2?.message ||
    message.documentWithCaptionMessage?.message;
  return wrapper ? unwrapMessage(wrapper, depth + 1) : message;
}

function extractText(rawMessage) {
  const m = unwrapMessage(rawMessage);
  if (!m) return null;

  const candidates = [
    m.conversation,
    m.extendedTextMessage?.text,
    m.imageMessage?.caption,
    m.videoMessage?.caption,
    m.documentMessage?.caption,
    m.buttonsResponseMessage?.selectedDisplayText,
    m.listResponseMessage?.title,
    m.templateButtonReplyMessage?.selectedDisplayText,
    m.imageMessage ? "[Hình ảnh]" : null,
    m.videoMessage ? "[Video]" : null,
    m.documentMessage
      ? `[Tệp: ${stripControl(m.documentMessage.fileName || "", 80) || "đính kèm"}]`
      : null,
    m.audioMessage ? "[Tin nhắn thoại]" : null,
    m.stickerMessage ? "[Nhãn dán]" : null,
    m.locationMessage ? "[Vị trí]" : null,
    m.contactMessage
      ? `[Danh bạ: ${stripControl(m.contactMessage.displayName || "", 80) || "liên hệ"}]`
      : null,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim();
    }
  }
  return null;
}

function pickDirectJid(key) {
  const candidates = [key?.remoteJid, key?.remoteJidAlt].filter(
    (value) => typeof value === "string"
  );
  for (const candidate of candidates) {
    if (/^\d{5,20}@s\.whatsapp\.net$/.test(candidate)) return candidate;
  }
  for (const candidate of candidates) {
    if (/^\d{5,20}@lid$/.test(candidate)) return candidate;
  }
  return null;
}

function extractTimestamp(messageTimestamp) {
  let num = null;
  if (typeof messageTimestamp === "number") {
    num = messageTimestamp;
  } else if (typeof messageTimestamp === "bigint") {
    num = Number(messageTimestamp);
  } else if (messageTimestamp && typeof messageTimestamp.toNumber === "function") {
    num = messageTimestamp.toNumber();
  } else if (messageTimestamp && typeof messageTimestamp === "object" && typeof messageTimestamp.low === "number") {
    num = messageTimestamp.low;
  } else if (typeof messageTimestamp === "string") {
    num = Number(messageTimestamp);
  }
  if (!Number.isFinite(num) || num <= 0) return new Date().toISOString();
  // Normalize milliseconds vs seconds.
  if (num > 1e12) num = Math.floor(num / 1000);
  const d = new Date(num * 1000);
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

function scheduleFlush(delayMs) {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushInboundQueue();
  }, delayMs);
}

function enqueueInbound(payload) {
  pendingInbound.push({ payload, attempts: 0, nextAttemptAt: Date.now() });
  void flushInboundQueue();
}

function isPermanentClientError(status) {
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
}

async function flushInboundQueue() {
  if (flushingInbound || pendingInbound.length === 0) return;
  flushingInbound = true;
  try {
    while (pendingInbound.length > 0) {
      const item = pendingInbound[0];
      const waitMs = item.nextAttemptAt - Date.now();
      if (waitMs > 0) {
        scheduleFlush(waitMs);
        break;
      }

      const rawBody = JSON.stringify(item.payload);
      const signature = `sha256=${createHmac("sha256", config.secret)
        .update(rawBody, "utf8")
        .digest("hex")}`;

      try {
        const response = await fetch(config.callbackUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-wa-bridge-signature": signature,
          },
          body: rawBody,
          signal: AbortSignal.timeout(90_000),
        });

        if (response.ok || response.status === 409) {
          pendingInbound.shift();
          if (!response.ok) {
            log(`Inbox trả về ${response.status} (trùng lặp) — đã bỏ qua sự kiện ${item.payload.messageId}.`);
          }
          continue;
        }

        if (isPermanentClientError(response.status)) {
          pendingInbound.shift();
          const text = await response.text().catch(() => "");
          console.error(
            `[wa-bridge] Inbox từ chối sự kiện ${item.payload.messageId} (HTTP ${response.status}): ${text.slice(0, 300)}`
          );
          continue;
        }

        throw new Error(`HTTP ${response.status}`);
      } catch (err) {
        item.attempts += 1;
        const delayMs = Math.min(60_000, 2000 * Math.pow(2, Math.min(item.attempts, 5)));
        item.nextAttemptAt = Date.now() + delayMs;
        console.error(
          `[wa-bridge] Chưa chuyển được tin ${item.payload.messageId} sang Inbox (lần ${item.attempts}): ${err instanceof Error ? err.message : err}. Thử lại sau ${Math.round(delayMs / 1000)}s.`
        );
        scheduleFlush(delayMs);
        break;
      }
    }
  } finally {
    flushingInbound = false;
    if (pendingInbound.length > 0) {
      const waitMs = Math.max(100, pendingInbound[0].nextAttemptAt - Date.now());
      if (!flushTimer) scheduleFlush(waitMs);
    }
  }
}

function handleMessagesUpsert(event) {
  if (!event || event.type !== "notify" || !Array.isArray(event.messages)) return;

  for (const msg of event.messages) {
    try {
      const key = msg?.key ?? {};
      if (!key || key.fromMe) continue;

      const jid = pickDirectJid(key);
      if (!jid) continue; // ignore groups, status broadcast, newsletters, channels

      const text = extractText(msg.message);
      if (!text) continue;

      const rawId = typeof key.id === "string" ? key.id.trim() : "";
      if (!rawId) continue;

      const digits = jid.split("@")[0];
      const senderName = stripControl(msg.pushName || "", 120) || digits;
      const content =
        text.length > MAX_INBOUND_TEXT_LENGTH
          ? `${text.slice(0, MAX_INBOUND_TEXT_LENGTH)}…`
          : text;

      enqueueInbound({
        jid,
        messageId: rawId,
        senderName,
        content,
        receivedAt: extractTimestamp(msg.messageTimestamp),
      });

      log(`Tin nhắn đến từ ${senderName} (${digits}) — đã xếp hàng chuyển vào Inbox.`);
    } catch (err) {
      console.error("[wa-bridge] Lỗi xử lý tin nhắn đến:", err instanceof Error ? err.message : err);
    }
  }
}

async function startSocket() {
  if (manualStop) return;
  if (
    sock &&
    (state.status === "connecting" || state.status === "pairing" || state.connected)
  ) {
    return;
  }

  const generation = ++socketGeneration;
  state.status = "connecting";
  state.lastError = null;

  try {
    await fs.mkdir(config.authDir, { recursive: true });
    const { state: authState, saveCreds } = await openMultiFileAuthState(config.authDir);
    if (generation !== socketGeneration) return;

    state.hasAuth = Boolean(authState.creds?.registered || authState.creds?.me?.id);

    let version;
    try {
      const latest = await Promise.race([
        fetchLatestBaileysVersion(),
        sleep(6000).then(() => null),
      ]);
      if (latest && Array.isArray(latest.version)) version = latest.version;
    } catch {
      version = undefined; // fall back to Baileys built-in version
    }
    if (generation !== socketGeneration) return;

    const newSock = makeWASocket({
      auth: {
        creds: authState.creds,
        keys: makeCacheableSignalKeyStore(authState.keys, pinoLogger),
      },
      logger: pinoLogger,
      ...(version ? { version } : {}),
      browser: Browsers.ubuntu("Chrome"),
      printQRInTerminal: false,
      markOnlineOnConnect: true,
      syncFullHistory: false,
      generateHighQualityLinkPreview: false,
    });

    sock = newSock;

    newSock.ev.on("creds.update", async () => {
      try {
        await saveCreds();
      } catch (err) {
        console.error("[wa-bridge] Lỗi lưu credentials:", err instanceof Error ? err.message : err);
      }
    });

    newSock.ev.on("connection.update", (update) => {
      void handleConnectionUpdate(newSock, generation, update);
    });

    newSock.ev.on("messages.upsert", (event) => {
      handleMessagesUpsert(event);
    });

    log(
      state.hasAuth
        ? "Đang tự kết nối lại bằng phiên đã lưu..."
        : "Chưa có phiên đăng nhập — đang chờ WhatsApp gửi mã QR..."
    );
  } catch (err) {
    if (generation === socketGeneration) {
      sock = null;
      state.status = "disconnected";
      state.connected = false;
      state.lastError = err instanceof Error ? err.message : "Không thể khởi tạo kết nối WhatsApp Web.";
      console.error("[wa-bridge] Lỗi khởi tạo socket:", state.lastError);
      scheduleReconnect("startup_error");
    }
  }
}

async function handleConnect(body) {
  if (state.connected) return;

  const forceNew = body?.forceNew === true;
  if (forceNew && sock) {
    socketGeneration += 1;
    manualStop = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    try {
      await Promise.race([sock.end(undefined), sleep(2000)]);
    } catch {
      // ignore
    }
    sock = null;
    state.qrDataUrl = null;
    state.qrUpdatedAt = null;
    state.status = "disconnected";
    state.lastError = null;
    manualStop = false;
  } else if (sock && (state.status === "connecting" || state.status === "pairing")) {
    return;
  }

  manualStop = false;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  reconnectAttempts = 0;
  await startSocket();
}

async function handleLogout() {
  manualStop = true;
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  socketGeneration += 1;

  const current = sock;
  sock = null;
  if (current) {
    try {
      await Promise.race([current.logout(), sleep(5000)]);
    } catch {
      // ignore — local cleanup below is mandatory
    }
    try {
      await Promise.race([current.end(undefined), sleep(2000)]);
    } catch {
      // ignore
    }
  }

  await clearAuthDir();
  state.status = "disconnected";
  state.connected = false;
  state.qrDataUrl = null;
  state.qrUpdatedAt = null;
  state.me = null;
  state.hasAuth = false;
  state.connectedAt = null;
  state.lastError = null;
  state.lastDisconnectReason = "manual";
  log("Đã ngắt kết nối WhatsApp Web và xóa phiên đăng nhập cục bộ.");
}

async function handleSend(body) {
  const jid = typeof body?.to === "string" ? body.to.trim() : "";
  const text = typeof body?.text === "string" ? body.text.trim() : "";

  if (!WA_JID_RE.test(jid)) {
    throw Object.assign(new Error("invalid_jid"), { httpStatus: 400, code: "INVALID_JID" });
  }
  if (!text || text.length > MAX_TEXT_LENGTH) {
    throw Object.assign(new Error("invalid_text"), { httpStatus: 400, code: "INVALID_TEXT" });
  }
  if (!state.connected || !sock || !sock.user) {
    throw Object.assign(new Error("not_connected"), { httpStatus: 409, code: "NOT_CONNECTED" });
  }

  const result = await sock.sendMessage(jid, { text });
  return {
    providerMessageId:
      typeof result?.key?.id === "string" ? result.key.id : null,
    jid,
    sentAt: new Date().toISOString(),
  };
}

const server = http.createServer(async (req, res) => {
  const method = req.method || "GET";
  const pathname = (() => {
    try {
      return new URL(req.url || "/", "http://127.0.0.1").pathname;
    } catch {
      return "";
    }
  })();

  try {
    if (!verifySecret(req)) {
      sendError(res, 401, "UNAUTHORIZED", "Thiếu hoặc sai mã xác thực bridge.");
      return;
    }

    if (method === "GET" && pathname === "/status") {
      sendJson(res, 200, { ok: true, data: snapshot() });
      return;
    }

    if (method === "POST" && pathname === "/connect") {
      const body = await readJsonBody(req).catch(() => ({}));
      await handleConnect(body);
      sendJson(res, 200, { ok: true, data: snapshot() });
      return;
    }

    if (method === "POST" && pathname === "/logout") {
      await handleLogout();
      sendJson(res, 200, { ok: true, data: snapshot() });
      return;
    }

    if (method === "POST" && pathname === "/send") {
      const body = await readJsonBody(req);
      const result = await handleSend(body);
      sendJson(res, 200, { ok: true, data: result });
      return;
    }

    sendError(res, 404, "NOT_FOUND", "Không tìm thấy endpoint bridge.");
  } catch (err) {
    if (err instanceof Error && err.message === "invalid_json") {
      sendError(res, 400, "INVALID_JSON", "Body không phải JSON hợp lệ.");
      return;
    }
    if (err && err.code === "BODY_TOO_LARGE") {
      sendError(res, 413, "BODY_TOO_LARGE", "Body quá lớn.");
      return;
    }
    if (err && typeof err.httpStatus === "number" && typeof err.code === "string") {
      const message =
        err.code === "NOT_CONNECTED"
          ? "WhatsApp Web chưa kết nối. Hãy quét mã QR trong Settings trước."
          : err.code === "INVALID_JID"
            ? "Mã người nhận WhatsApp không hợp lệ."
            : "Nội dung tin nhắn không hợp lệ.";
      sendError(res, err.httpStatus, err.code, message);
      return;
    }
    console.error("[wa-bridge] Lỗi xử lý HTTP:", err instanceof Error ? err.message : err);
    sendError(res, 500, "BRIDGE_ERROR", "Bridge gặp lỗi khi xử lý yêu cầu.");
  }
});

async function main() {
  await new Promise((resolve, reject) => {
    const onError = (err) => reject(err);
    server.once("error", onError);
    server.listen(config.port, config.host, () => {
      server.off("error", onError);
      resolve();
    });
  });

  log(`Bridge v${BRIDGE_VERSION} đang chạy tại http://${config.host}:${config.port}`);
  log(`Callback Inbox: ${config.callbackUrl}`);
  log(`Phiên đăng nhập lưu tại: ${config.authDir} (không commit lên Git)`);

  await startSocket();
}

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  log(`Đang dừng bridge (${signal})...`);
  manualStop = true;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (flushTimer) clearTimeout(flushTimer);
  try {
    await Promise.race([sock?.end(undefined), sleep(1500)]);
  } catch {
    // ignore
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("unhandledRejection", (reason) => {
  console.error("[wa-bridge] Unhandled rejection:", reason instanceof Error ? reason.message : reason);
});

main().catch((err) => {
  console.error("[wa-bridge]", err instanceof Error ? err.message : err);
  process.exit(1);
});
