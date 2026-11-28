-- Đánh giá độc lập 29/11: AI chấm độc lập (model mạnh, chạy sau Enrich) theo 4 tiêu chí + kết quả cuối + điểm tổng, kèm lý do (JSON CallJudge).
-- Người chấm lại theo cùng tiêu chí nằm trong calls.review (019, thêm trường task/tools/talk/safety). Cột nullable: cuộc gọi cũ, phát lại, hết hạn mức không có.
ALTER TABLE calls ADD COLUMN judge TEXT;
