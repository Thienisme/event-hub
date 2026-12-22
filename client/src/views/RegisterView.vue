<script setup lang="ts">
import PasswordInput from '@/components/PasswordInput.vue';
import AuthLayout from '@/components/AuthLayout.vue';
import { ref } from 'vue';
import { Check } from '@lucide/vue';
import { useRoute, useRouter } from 'vue-router';
import apiClient from '../api/axios';
import AppAlert from '../components/AppAlert.vue';
import { useAuthStore } from '../stores/auth';
import { useToastStore } from '../stores/toast';
import { safeRedirect } from '@/utils/redirect';
import { Button } from '@/components/ui/button';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const toast = useToastStore();

const fullName = ref('');
const email = ref('');
const password = ref('');

const isLoading = ref(false);
const errorMessage = ref('');

const handleRegister = async () => {
  if (!fullName.value || !email.value || !password.value) {
    errorMessage.value = 'Vui lòng điền đầy đủ các thông tin!';
    return;
  }

  isLoading.value = true;
  errorMessage.value = '';

  try {
    await apiClient.post('/auth/register', {
      fullName: fullName.value,
      email: email.value,
      password: password.value,
    });

    // Đăng nhập luôn rồi về đúng trang đang dở (vd sự kiện đang chọn vé).
    try {
      await authStore.login({ email: email.value, password: password.value });
    } catch {
      // Tài khoản đã tạo xong, chỉ đăng nhập tự động lỗi: để người dùng tự đăng nhập.
      await router.push({ name: 'Login', query: { ...route.query, registered: 'true' } });
      return;
    }
    toast.success('Đăng ký thành công!');
    await router.push(safeRedirect(route.query.redirect));
  } catch (error: any) {
    errorMessage.value = error.response?.data?.message || 'Đăng ký thất bại, vui lòng thử lại!';
  } finally {
    isLoading.value = false;
  }
};
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
</script>

<template>
  <AuthLayout title="Tạo tài khoản" description="Đặt vé và nhận mã QR ngay trong tài khoản của bạn.">
      <AppAlert :message="errorMessage" type="error" class="mt-4" />
      <form class="mt-8 space-y-4" @submit.prevent="handleRegister">
        <div class="space-y-2">
          <Label for="full-name">Họ và tên</Label>
          <Input id="full-name" v-model="fullName" type="text" required class="h-11 bg-background shadow-none" placeholder="Nguyễn Văn A" autocomplete="name" />
        </div>
        <div class="space-y-2">
          <Label for="email">Email</Label>
          <Input id="email" v-model="email" type="email" required class="h-11 bg-background shadow-none" placeholder="you@example.com" autocomplete="email" />
        </div>
        <div class="space-y-2">
          <Label for="password">Mật khẩu</Label>
          <PasswordInput id="password" v-model="password" required class="h-11 bg-background shadow-none" minlength="8" autocomplete="new-password" placeholder="••••••••" aria-describedby="password-hint" />
        </div>
        <p id="password-hint" class="flex items-center gap-1.5 text-xs" :class="password.length >= 8 ? 'text-success' : 'text-muted-foreground'"><Check class="size-3.5" aria-hidden="true" />Mật khẩu có ít nhất 8 ký tự.</p>
        <Button type="submit" class="w-full h-11" :disabled="isLoading">{{ isLoading ? 'Đang tạo tài khoản...' : 'Đăng ký' }}</Button>
      </form>
      <p class="mt-6 text-center text-sm text-muted-foreground">Đã có tài khoản? <router-link :to="{ name: 'Login', query: route.query.redirect ? { redirect: route.query.redirect } : {} }" class="font-medium text-foreground underline-offset-4 hover:underline">Đăng nhập</router-link></p>
  </AuthLayout>
</template>
