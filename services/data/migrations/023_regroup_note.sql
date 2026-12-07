-- Điều phối, tín hiệu call_regrouped: một lời giải thích khi luật chấm lại merchant sau cuộc gọi và nhóm, dải tin cậy, hàng chờ duyệt hoặc kênh chăm sóc đổi.
-- Chỉ thêm cột (giống 020). NULL = chưa có lời giải thích; lời đầu tiên được lưu thắng (UPDATE … WHERE regroup_note IS NULL), nên mỗi cuộc gọi chỉ có một dòng nhật ký.
ALTER TABLE calls ADD COLUMN regroup_note TEXT;
