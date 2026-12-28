export const DEMO_DOMAIN = '@eventhub.demo';
export const DEMO_ADMIN_EMAIL = 'quantri' + DEMO_DOMAIN;
/** Tự mở sự kiện mẫu mới để web demo không trống dần (jobs/demoEvents.job.ts). */
export const isAutoDemoEventsEnabled = () => process.env.DEMO_AUTO_EVENTS === 'true';
export const isDemoLoginEnabled = () => process.env.DEMO_LOGIN_ENABLED === 'true';

export const DEMO_ACCOUNTS = [
  { key: 'customer', email: 'khach' + DEMO_DOMAIN, role: 'CUSTOMER', fullName: 'Nguyễn Minh Anh' },
  { key: 'owner', email: 'organizer' + DEMO_DOMAIN, role: 'ORGANIZER', fullName: 'Saigon Live Events' },
  { key: 'manager', email: 'quanly' + DEMO_DOMAIN, role: 'CUSTOMER', fullName: 'Trần Quản Lý' },
  { key: 'finance', email: 'ketoan' + DEMO_DOMAIN, role: 'CUSTOMER', fullName: 'Lê Kế Toán' },
  { key: 'checkin', email: 'soatve' + DEMO_DOMAIN, role: 'CUSTOMER', fullName: 'Phạm Soát Vé' },
  { key: 'admin', email: DEMO_ADMIN_EMAIL, role: 'ADMIN', fullName: 'Quản Trị Demo' },
] as const;

export const isDemoEmail = (email: string) => email.toLowerCase().endsWith(DEMO_DOMAIN);
// Phiên quản trị cũ vẫn phải chỉ đọc sau khi tắt đăng nhập nhanh.
export const isRestrictedDemo = (email: string) =>
  email.toLowerCase() === DEMO_ADMIN_EMAIL || (isDemoLoginEnabled() && isDemoEmail(email));
