/** AI Call Center: thứ tự tab; Gọi trực tiếp (BGK demo) ở cuối. Mặc định Đang diễn ra; link có merchantId (mở sẵn một merchant để gọi) thì vào thẳng Gọi trực tiếp. */
export const AI_CALL_TABS = [['board', 'Đang diễn ra'], ['logs', 'Lịch sử cuộc gọi'], ['schedules', 'Lịch gọi'], ['dnc', 'Danh sách không gọi'], ['live', 'Gọi trực tiếp (BGK demo)']];
export const aiCallTab = (params: URLSearchParams) => AI_CALL_TABS.find(t => t[0] === params.get('tab'))?.[0] ?? (params.get('merchantId') ? 'live' : 'board');
