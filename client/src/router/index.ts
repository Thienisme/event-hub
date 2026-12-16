import { createRouter, createWebHistory } from 'vue-router';
import { useAuthStore } from '../stores/auth';

const router = createRouter({
  // BASE_URL để build ra sub-folder (nếu có) vẫn chạy đúng
  history: createWebHistory(import.meta.env.BASE_URL),
  scrollBehavior(to, _from, savedPosition) {
    if (savedPosition) return savedPosition;
    if (to.hash) return { el: to.hash, top: 96, behavior: 'smooth' };
    // Cùng trang, chỉ đổi query (bộ lọc, phân trang trang chủ): giữ vị trí cuộn.
    if (to.path === _from.path) return false;
    return { top: 0 };
  },
  routes: [
    { path: '/forgot-password', name: 'ForgotPassword', component: () => import('@/views/ForgotPasswordView.vue') },
    { path: '/reset-password', name: 'ResetPassword', component: () => import('@/views/ResetPasswordView.vue') },
    { path: '/verify-email', name: 'VerifyEmail', component: () => import('@/views/VerifyEmailView.vue') },
    {
      path: '/',
      name: 'Home',
      component: () => import('@/views/HomeView.vue'),
    },
    {
      // Giữ tên tham số id để tương thích link cũ; giá trị nhận cả slug và UUID.
      path: '/events/:id',
      name: 'EventDetail',
      component: () => import('@/views/EventDetailView.vue'),
    },
    {
      path: '/events/:id/queue',
      name: 'WaitingRoom',
      component: () => import('@/views/WaitingRoomView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/events/create',
      name: 'CreateEvent',
      component: () => import('@/views/EventFormView.vue'),
      meta: { requiresAuth: true, organizerOnly: true },
    },
    {
      path: '/events/:id/edit',
      name: 'EditEvent',
      component: () => import('@/views/EventFormView.vue'),
      meta: { requiresAuth: true, organizerOnly: true },
    },
    {
      path: '/profile',
      name: 'Profile',
      component: () => import('@/views/ProfileView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/checkout/:orderId',
      name: 'Checkout',
      component: () => import('@/views/CheckoutView.vue'),
      meta: { requiresAuth: true },
    },
    {
      path: '/my-orders',
      name: 'MyOrders',
      component: () => import('@/views/MyOrdersView.vue'),
      meta: { requiresAuth: true },
    },
    {
      // Bảng điều khiển bán vé; bộ lọc nằm trên URL
      path: '/my-events/dashboard',
      name: 'SalesDashboard',
      component: () => import('@/views/SalesDashboardView.vue'),
      meta: { requiresAuth: true, organizerOnly: true, title: 'Bảng điều khiển bán vé' },
    },
    {
      // Quản lý sự kiện của các nhóm mình tham gia
      path: '/my-events',
      name: 'MyEvents',
      component: () => import('@/views/ManageEventsView.vue'),
      meta: { requiresAuth: true, organizerOnly: true },
    },
    {
      path: '/organizations',
      name: 'Organizations',
      component: () => import('@/views/OrganizationsView.vue'),
      meta: { requiresAuth: true, organizerOnly: true, title: 'Nhóm của tôi' },
    },
    {
      // Soát vé: thành viên có quyền, ADMIN hoặc nhân viên được gán (mọi role).
      // Không dùng organizerOnly; server kiểm quyền theo từng sự kiện.
      path: '/my-events/:id/check-in',
      name: 'CheckIn',
      component: () => import('@/views/CheckInView.vue'),
      meta: { requiresAuth: true },
    },
    {
      // Quản lý nhân viên soát vé của một sự kiện
      path: '/my-events/:id/staff',
      name: 'EventStaff',
      component: () => import('@/views/EventStaffView.vue'),
      meta: { requiresAuth: true, organizerOnly: true },
    },
    {
      // Khách tham dự của một sự kiện
      path: '/my-events/:id/attendees',
      name: 'EventAttendees',
      component: () => import('@/views/EventAttendeesView.vue'),
      meta: { requiresAuth: true, organizerOnly: true, title: 'Khách tham dự' },
    },
    {
      path: '/my-events/:id/refunds',
      name: 'EventRefunds',
      component: () => import('@/views/EventRefundsView.vue'),
      meta: { requiresAuth: true, organizerOnly: true, title: 'Hoàn tiền' },
    },
    {
      // Các sự kiện mình được gán làm nhân viên soát vé
      path: '/check-in',
      name: 'CheckInEvents',
      component: () => import('@/views/CheckInEventsView.vue'),
      meta: { requiresAuth: true, title: 'Soát vé' },
    },
    {
      // Quản lý mã giảm giá của một sự kiện
      path: '/my-events/:id/promo-codes',
      name: 'PromoCodes',
      component: () => import('@/views/PromoCodesView.vue'),
      meta: { requiresAuth: true, organizerOnly: true },
    },
    {
      // Tổng quan hệ thống (chỉ ADMIN)
      path: '/admin',
      name: 'AdminDashboard',
      component: () => import('@/views/AdminDashboardView.vue'),
      meta: { requiresAuth: true, adminOnly: true },
    },
    {
      // Quản trị người dùng (chỉ ADMIN)
      path: '/admin/users',
      name: 'AdminUsers',
      component: () => import('@/views/AdminUsersView.vue'),
      meta: { requiresAuth: true, adminOnly: true },
    },
    {
      // Nhật ký thao tác quản trị (chỉ ADMIN)
      path: '/admin/audit-logs',
      name: 'AdminAuditLogs',
      component: () => import('@/views/AdminAuditView.vue'),
      meta: { requiresAuth: true, adminOnly: true },
    },
    {
      path: '/login',
      name: 'Login',
      component: () => import('@/views/LoginView.vue'),
      meta: { guestOnly: true },
    },
    {
      path: '/register',
      name: 'Register',
      component: () => import('@/views/RegisterView.vue'),
      meta: { guestOnly: true },
    },
    {
      path: '/faq',
      name: 'Faq',
      component: () => import('@/views/FaqView.vue'),
      meta: { title: 'Câu hỏi thường gặp' },
    },
    {
      path: '/terms',
      name: 'Terms',
      component: () => import('@/views/TermsView.vue'),
      meta: { title: 'Điều khoản sử dụng' },
    },
    {
      path: '/privacy',
      name: 'Privacy',
      component: () => import('@/views/PrivacyView.vue'),
      meta: { title: 'Chính sách bảo mật' },
    },
    {
      // Kết quả thanh toán VNPay/MoMo: cổng chuyển về đây với query gốc.
      // Không cần đăng nhập: chữ ký của cổng đã xác minh giao dịch ở BE.
      path: '/payment/result',
      name: 'PaymentResult',
      component: () => import('@/views/PaymentResultView.vue'),
    },
    {
      // Bắt mọi đường dẫn không khớp -> tránh màn hình trắng
      path: '/:pathMatch(.*)*',
      name: 'NotFound',
      component: () => import('@/views/NotFoundView.vue'),
    },
  ],
});

// Guard kiểm tra quyền truy cập
// Dùng kiểu `return` thay vì `next(...)`: đây là cách vue-router khuyến nghị,
// `next` chỉ còn được giữ lại để tương thích ngược và sẽ bị xóa ở bản sau.
router.beforeEach(async (to) => {
  const authStore = useAuthStore();

  // Sau F5 chỉ còn token, `user` chưa về nên chưa biết role. Không chờ thì admin
  // đang ở /admin sẽ bị coi là không đủ quyền và bị đẩy về trang chủ.
  if (to.meta.organizerOnly || to.meta.adminOnly) {
    await authStore.ensureProfile();
  }

  // Route yêu cầu đăng nhập -> nhớ đường dẫn đang vào để quay lại sau khi login
  if (to.meta.requiresAuth && !authStore.isAuthenticated) {
    return { name: 'Login', query: { redirect: to.fullPath } };
  }

  // Đã đăng nhập mà cố vào /login hoặc /register -> chuyển về Home
  if (to.meta.guestOnly && authStore.isAuthenticated) {
    return { name: 'Home' };
  }

  // Route quản lý dành cho nhà tổ chức hoặc thành viên nhóm
  if (to.meta.organizerOnly && authStore.isAuthenticated && !authStore.isOrganizer && !authStore.hasOrganizations) {
    return { name: 'Home' };
  }

  // Route yêu cầu quyền ADMIN.
  // Kiểm tra sau `organizerOnly` vì ADMIN cũng là organizer: cần chặn đúng
  // người không đủ quyền mà không đụng vào người đã đăng nhập hợp lệ.
  if (to.meta.adminOnly && authStore.isAuthenticated && !authStore.isAdmin) {
    return { name: 'Home' };
  }

  return true;
});

// Tiêu đề tab: trang có meta.title thì ghép thêm tên app, còn lại trả về mặc định
// (tránh giữ tiêu đề của trang trước sau khi chuyển trang).
router.afterEach((to) => {
  const title = to.meta.title;
  document.title = typeof title === 'string' ? `${title} · EventHub` : 'EventHub';
});

export default router;
