-- Chất lượng 29/11: AI chấm từng cuộc gọi trong bước Enrich (JSON CallQuality) và người chấm lại trên Hub (JSON CallReview: ai chấm, lúc nào, điểm, ghi chú).
-- Cột JSON nullable: cuộc gọi cũ không có điểm; người chấm thắng điểm AI khi hiển thị và khi tính số liệu.
ALTER TABLE calls ADD COLUMN quality TEXT;
ALTER TABLE calls ADD COLUMN review TEXT;
CREATE INDEX IF NOT EXISTS calls_started_at ON calls(started_at);
