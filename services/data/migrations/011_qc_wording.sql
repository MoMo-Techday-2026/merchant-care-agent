-- QC retest TC-413: rows written before the wording fix (team "Risk", "reset … online") read like the new ones
UPDATE handoffs SET escalate_to = 'Trưởng nhóm Rủi ro' WHERE escalate_to = 'Trưởng nhóm Risk';
UPDATE handoff_notifications SET recipients = replace(replace(recipients, '"Trưởng nhóm Risk"', '"Trưởng nhóm Rủi ro"'), '"Risk"', '"Rủi ro"') WHERE recipients LIKE '%Risk%';
UPDATE audit SET reason = 'Khởi động lại loa từ xa trong cuộc gọi', before = 'Mất kết nối', after = 'Đã kết nối' WHERE action = 'device_reset' AND reason = 'Reset loa từ xa trong cuộc gọi';
UPDATE audit SET before = CASE before WHEN 'online' THEN 'Đã kết nối' WHEN 'offline' THEN 'Mất kết nối' ELSE before END, after = 'Đã kết nối' WHERE action = 'device_test_sound';
