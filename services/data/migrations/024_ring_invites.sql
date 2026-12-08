-- Điện thoại thật của chủ quán (/phone): cuộc gọi ra tới merchant liveDemo không chạy merchant giả lập mà đổ chuông máy thật.
-- Một dòng mỗi lần đổ chuông, id = id cuộc gọi. ringing → answered (bắt máy) | declined (từ chối) | missed (hết RING_MS, "Không nghe máy").
-- Nhiều instance cùng đọc bảng này (điện thoại hỏi mỗi giây), nên trạng thái nằm trong DB, không trong bộ nhớ.
CREATE TABLE ring_invites(
  id TEXT PRIMARY KEY REFERENCES calls(id) ON DELETE CASCADE,
  merchant_id TEXT NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('ringing','answered','declined','missed')),
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, answered_at TEXT);
CREATE INDEX ring_invites_merchant ON ring_invites(merchant_id, status);
-- Mở khóa điện thoại bằng mật mã 6 số (MERCHANT_VIEW_CODE): chỉ phiên mới nhất còn hiệu lực (mở trên máy khác thì máy cũ bị khóa), hết hạn sau 12 giờ.
-- Lưu băm SHA-256 của token, không lưu token. Đếm lần nhập sai theo IP trong DB (nhiều instance): 5 lần sai khóa 5 phút.
CREATE TABLE phone_sessions(token_hash TEXT PRIMARY KEY, created_at TEXT NOT NULL);
CREATE TABLE phone_unlock_tries(ip TEXT PRIMARY KEY, fails INTEGER NOT NULL, locked_until TEXT, updated_at TEXT NOT NULL);
