import { escapeHtml, sendMailSafe } from './mailer';

export interface CancellationRecipient {
  email: string;
  refund: boolean;
  transferred: boolean;
}

export async function sendCancelEventEmails(
  event: { title: string; startTime: Date },
  reason: string,
  recipients: Iterable<CancellationRecipient>,
): Promise<void> {
  try {
    const link = new URL('/my-orders', process.env.APP_PUBLIC_URL || 'http://localhost:5173').toString();
    const time = new Intl.DateTimeFormat('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'full', timeStyle: 'short',
    }).format(event.startTime);
    const detail = `Sự kiện "${event.title}" dự kiến diễn ra lúc ${time} (giờ Việt Nam) đã bị huỷ.`;
    for (const { email, refund, transferred } of recipients) {
      const lines = [detail, `Lý do huỷ: ${reason}`];
      if (refund) lines.push('Ban tổ chức sẽ liên hệ hoàn tiền.');
      if (transferred) lines.push('Với vé nhận chuyển nhượng, vui lòng liên hệ người đã chuyển vé cho bạn.');
      const text = [...lines, `Vé của tôi: ${link}`].join('\n\n');
      const html = lines.map(line => `<p>${escapeHtml(line).replace(/\r\n|\r|\n/g, '<br>')}</p>`).join('')
        + `<p><a href="${escapeHtml(link)}">Vé của tôi</a></p>`;
      await sendMailSafe({ to: email, subject: `[Huỷ sự kiện] ${event.title}`, text, html });
    }
  } catch {
    console.error('[email] Không thể gửi thông báo huỷ sự kiện');
  }
}
