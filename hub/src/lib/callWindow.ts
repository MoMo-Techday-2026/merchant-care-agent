const two = (h: number) => String(h).padStart(2, '0') + ':00';

/** "Hẹn giờ gọi": the warning for a chosen time (datetime-local text, Vietnam time), or nothing inside the check-in hours. Advice only: the server holds a due call until the window opens. */
// `care`: check-in and feature calls stop here (Nghị định 91/2020, Cấu hình chung callWindow.careEndHour); incident and device calls run to `end`
export function windowWarning(at: string, start = 8, end = 21, care = 17): string | undefined {
  const h = Number(at.slice(11, 13));
  if (!at || Number.isNaN(h)) return undefined;
  if (h < start || h >= end) return `Ngoài khung giờ gọi ${two(start)}–${two(end)}: lịch sẽ chờ đến ${two(start)} mới gọi.`;
  if (h >= care) return `Sau ${two(care)} chỉ gọi báo sự cố hoặc hỗ trợ thiết bị; cuộc gọi hỏi thăm, gợi ý tính năng cần trong ${two(start)}–${two(care)}.`;
  return undefined;
}
