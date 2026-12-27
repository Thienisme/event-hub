import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import apiClient from '../api/axios';
import type { OrgRole } from '@/utils/orgRoles';
import { useChatStore } from './chat';

/**
 * Khớp đúng enum Role trong prisma/schema.prisma của BE.
 * CHÚ Ý: BE không có role 'USER' mà là 'CUSTOMER'.
 */
export type UserRole = 'CUSTOMER' | 'ORGANIZER' | 'ADMIN';

export interface User {
  isDemo?: boolean;
  id: string;
  fullName: string;
  avatarUrl?: string | null;
  email: string;
  role: UserRole;
  createdAt?: string;
  emailVerifiedAt: string | null;
  organizations?: { id: string; name: string; role: OrgRole }[];
}

export const useAuthStore = defineStore('auth', () => {
  const user = ref<User | null>(null);
  const token = ref<string | null>(localStorage.getItem('token'));
  let profileRequest: Promise<void> | null = null;
  // Thời điểm /auth/me trả về gần nhất, để trang Hồ sơ không gọi lại ngay sau router guard.
  let profileFetchedAt = 0;

  const isAuthenticated = computed(() => !!token.value);
  const isOrganizer = computed(() => user.value?.role === 'ORGANIZER' || user.value?.role === 'ADMIN');
  const hasOrganizations = computed(() => (user.value?.organizations?.length ?? 0) > 0);
  const isAdmin = computed(() => user.value?.role === 'ADMIN');
  /**
   * Được gán soát vé ít nhất một sự kiện (bảng event_staff, mọi role).
   * Giữ riêng khỏi `user` vì login/đổi hồ sơ trả về user không kèm cờ này.
   */
  const isCheckInStaff = ref(false);

  /** Hỏi lại server sau khi đăng nhập; lỗi thì coi như không phải nhân viên. */
  async function refreshCheckInStaff() {
    try {
      const { data } = await apiClient.get<{ data: unknown[] }>('/check-in/events');
      isCheckInStaff.value = data.data.length > 0;
    } catch {
      isCheckInStaff.value = false;
    }
  }

  // Đăng nhập
  async function login(credentials: { email: string; password: string }) {
    return signIn('/auth/login', credentials);
  }

  function demoLogin(account: string) {
    return signIn('/auth/demo-login', { account });
  }

  async function signIn(path: string, body: object) {
    const response = await apiClient.post(path, body);
    token.value = response.data.token;
    user.value = response.data.user;
    
    localStorage.setItem('token', response.data.token);
    await fetchProfile();
    return response.data;
  }

  // Lấy thông tin người dùng hiện tại (dùng khi F5 vì `user` chỉ nằm trong RAM)
  async function fetchProfile() {
    if (!token.value) return;
    try {
      const response = await apiClient.get<{ user: User & { isCheckInStaff?: boolean } }>('/auth/me');
      const { isCheckInStaff: staffFlag, ...profile } = response.data.user;
      user.value = profile;
      isCheckInStaff.value = staffFlag === true;
      profileFetchedAt = Date.now();
    } catch (error: any) {
      // Token hỏng/hết hạn hoặc tài khoản không còn -> dọn sạch state, tránh trạng
      // thái "đăng nhập ma". Lỗi mạng hay 5xx thì giữ phiên: server chập chờn không
      // phải lý do để đăng xuất người dùng.
      if ([401, 403, 404].includes(error?.response?.status)) {
        logout();
      }
    }
  }

  /**
   * Bảo đảm đã có `user` khi đang giữ token. Các lời gọi đồng thời dùng chung một
   * request, để router guard và main.ts không gọi /auth/me hai lần.
   */
  function ensureProfile(): Promise<void> {
    if (!token.value || user.value) return Promise.resolve();

    profileRequest ??= fetchProfile().finally(() => {
      profileRequest = null;
    });
    return profileRequest;
  }

  /** Tải lại hồ sơ, trừ khi vừa tải trong `maxAgeMs` (vd F5: router guard vừa gọi xong). */
  function refreshProfile(maxAgeMs = 10_000): Promise<void> {
    // Lượt /auth/me lúc khởi động có thể chưa trả về khi trang đã hiện (mạng chậm):
    // chờ chính lượt đó thay vì gọi thêm một lượt nữa.
    if (profileRequest) return profileRequest;
    if (!user.value) return ensureProfile();
    if (Date.now() - profileFetchedAt < maxAgeMs) return Promise.resolve();
    return fetchProfile();
  }

  async function updateProfile(fullName: string) {
    const response = await apiClient.patch<{ message: string; user: User }>('/auth/me', { fullName });
    updateUser(response.data.user);
    return response.data;
  }

  async function updateAvatar(file: File) {
    const form = new FormData();
    form.append('file', file);
    // Bỏ mặc định JSON để trình duyệt tự đặt multipart/form-data kèm boundary.
    const { data } = await apiClient.post<{ user: User }>('/auth/me/avatar', form, {
      headers: { 'Content-Type': undefined },
    });
    updateUser(data.user);
  }

  async function removeAvatar() {
    const { data } = await apiClient.delete<{ user: User }>('/auth/me/avatar');
    updateUser(data.user);
  }

  function updateUser(profile: User) {
    user.value = { ...profile, organizations: profile.organizations ?? user.value?.organizations };
  }

  async function changePassword(currentPassword: string, newPassword: string) {
    const response = await apiClient.post<{ message: string; token: string }>('/auth/change-password', {
      currentPassword,
      newPassword,
    });
    token.value = response.data.token;
    localStorage.setItem('token', response.data.token);
    return response.data;
  }

  function clearSession() {
    user.value = null;
    token.value = null;
    isCheckInStaff.value = false;
    localStorage.removeItem('token');
    // Máy dùng chung: người sau không đọc được câu hỏi của người trước.
    useChatStore().reset();
  }

  // Đăng xuất ngay trên giao diện và thu hồi phiên ở server trong nền.
  function logout() {
    void apiClient.post('/auth/logout').catch(() => {});
    clearSession();
  }

  async function logoutAllDevices() {
    await apiClient.post('/auth/logout-all');
    clearSession();
  }

  return {
    user,
    token,
    isAuthenticated,
    isOrganizer,
    hasOrganizations,
    isAdmin,
    isCheckInStaff,
    refreshCheckInStaff,
    login,
    demoLogin,
    updateProfile,
    updateAvatar,
    removeAvatar,
    changePassword,
    fetchProfile,
    ensureProfile,
    refreshProfile,
    logout,
    logoutAllDevices,
  };
});
