export type OrgRole = 'OWNER' | 'MANAGER' | 'FINANCE' | 'MARKETING';

export const ORG_ROLES: OrgRole[] = ['OWNER', 'MANAGER', 'FINANCE', 'MARKETING'];

export const ORG_ROLE_LABELS: Record<OrgRole, string> = {
  OWNER: 'Chủ nhóm',
  MANAGER: 'Quản lý',
  FINANCE: 'Kế toán',
  MARKETING: 'Marketing',
};

export const ORG_ROLE_DESCRIPTIONS: Record<OrgRole, string> = {
  OWNER: 'Có toàn quyền với nhóm, thành viên và sự kiện.',
  MANAGER: 'Tạo và sửa sự kiện, quản lý mã giảm giá và nhân viên soát vé, soát vé, quản lý khách và xem doanh thu.',
  FINANCE: 'Xem danh sách khách, xuất CSV, xem lịch sử email, quản lý hoàn tiền và xem doanh thu.',
  MARKETING: 'Quản lý mã giảm giá, xem danh sách khách, xuất CSV, xem lịch sử và gửi email.',
};

// Bảng giải thích trong giao diện. Quyền thao tác lấy từ API.
export const ORG_PERMISSION_GUIDE: { label: string; roles: OrgRole[] }[] = [
  { label: 'Tạo sự kiện', roles: ['OWNER', 'MANAGER'] },
  { label: 'Sửa sự kiện, loại vé, ảnh và cài đặt', roles: ['OWNER', 'MANAGER'] },
  { label: 'Huỷ sự kiện', roles: ['OWNER'] },
  { label: 'Xoá sự kiện', roles: ['OWNER'] },
  { label: 'Quản lý mã giảm giá', roles: ['OWNER', 'MANAGER', 'MARKETING'] },
  { label: 'Quản lý nhân viên soát vé', roles: ['OWNER', 'MANAGER'] },
  { label: 'Soát vé và xem thống kê vào cổng', roles: ['OWNER', 'MANAGER'] },
  { label: 'Xem khách, xuất CSV và xem lịch sử email', roles: ORG_ROLES },
  { label: 'Gửi email cho khách', roles: ['OWNER', 'MANAGER', 'MARKETING'] },
  { label: 'Xem và ghi nhận hoàn tiền', roles: ['OWNER', 'FINANCE'] },
  { label: 'Xem bảng điều khiển bán vé', roles: ['OWNER', 'MANAGER', 'FINANCE'] },
  { label: 'Đổi tên nhóm và quản lý thành viên', roles: ['OWNER'] },
];
