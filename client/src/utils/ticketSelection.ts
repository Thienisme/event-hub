/**
 * Giữ số vé khách đã chọn trong lúc đi đăng nhập/đăng ký rồi quay lại trang sự kiện.
 * Chỉ trong tab hiện tại, dùng một lần và tối đa 30 phút (không phải giữ chỗ vé).
 */
const KEY = 'ticketSelection';
const MAX_AGE_MS = 30 * 60_000;

export function saveTicketSelection(eventId: string, quantities: Record<string, number>) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ eventId, quantities, savedAt: Date.now() }));
  } catch { /* trình duyệt chặn lưu trữ: khách chọn lại như trước */ }
}

export function takeTicketSelection(eventId: string): Record<string, number> | null {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    if (saved?.eventId !== eventId) return null;
    sessionStorage.removeItem(KEY);
    return Date.now() - saved.savedAt < MAX_AGE_MS ? saved.quantities : null;
  } catch {
    return null;
  }
}
