import { escapeHtml, sendMailSafe } from './mailer';

export async function sendBroadcastEmails(
  event: { title: string; slug: string; startTime: Date },
  recipients: string[],
  subject: string,
  message: string,
): Promise<void> {
  try {
    const origin = process.env.APP_PUBLIC_URL || 'http://localhost:5173';
    const eventLink = new URL(`/events/${encodeURIComponent(event.slug)}`, origin).toString();
    const ordersLink = new URL('/my-orders', origin).toString();
    const time = new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'full', timeStyle: 'short',
    }).format(event.startTime);
    const detail = `Thời gian: ${time} (giờ Việt Nam)`;
    const text = `${event.title}\n${detail}\n\n${message}\n\nXem sự kiện: ${eventLink}\nVé của tôi: ${ordersLink}`;
    const html = `<html lang="vi"><body style="background:#FFFFFF;color:#000000;font-family:Arial,sans-serif;padding:24px">
      <h1>${escapeHtml(event.title)}</h1>
      <p>${escapeHtml(detail)}</p>
      <p>${escapeHtml(message).replace(/\r\n|\r|\n/g, '<br>')}</p>
      <p><a href="${escapeHtml(eventLink)}" style="display:inline-block;background:#FF5A1F;color:#111111;font-weight:700;padding:12px 20px;text-decoration:none">Xem sự kiện</a></p>
      <p><a href="${escapeHtml(ordersLink)}">Vé của tôi</a></p>
    </body></html>`;

    for (const to of recipients) {
      await sendMailSafe({ to, subject: `[${event.title}] ${subject}`, text, html });
    }
  } catch {
    console.error('[email] Không thể chuẩn bị email gửi khách tham dự');
  }
}
