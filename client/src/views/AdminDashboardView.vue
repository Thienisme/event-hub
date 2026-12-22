<script setup lang="ts">
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableHeader, TableHead, TableBody, TableRow, TableCell } from '@/components/ui/table';
import { RefreshCw, ScrollText, Users, CalendarDays, ShoppingCart, Wallet, Inbox } from '@lucide/vue';

import OrderStatusBadge from '@/components/OrderStatusBadge.vue';
import StatTile from '@/components/StatTile.vue';
import { ref, onMounted, onUnmounted } from 'vue';
import { useRouter } from 'vue-router';
import apiClient from '../api/axios';
import DataState from '../components/DataState.vue';
import { formatPrice, formatDateTime } from '../utils/format';

interface AdminStats {
  users: number;
  organizers: number;
  admins: number;
  events: number;
  orders: number;
  confirmedOrders: number;
  revenue: number | string;
  recentOrders: {
    id: string;
    totalAmount: number | string;
    status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'EXPIRED';
    createdAt: string;
    user: { id: string; fullName: string; email: string };
  }[];
}

const router = useRouter();

const stats = ref<AdminStats | null>(null);
const loading = ref(false);
const loaded = ref(false);
const errorMessage = ref('');

let inFlight: AbortController | undefined;

const loadStats = async () => {
  inFlight?.abort();
  const controller = new AbortController();
  inFlight = controller;

  loading.value = true;
  errorMessage.value = '';

  try {
    const { data } = await apiClient.get<{ data: AdminStats }>('/admin/stats', {
      signal: controller.signal,
    });
    stats.value = data.data;
  } catch (error: any) {
    if (error?.code === 'ERR_CANCELED') return;
    errorMessage.value =
      error.response?.data?.message || 'Không tải được thống kê hệ thống!';
  } finally {
    loading.value = false;
    loaded.value = true;
  }
};

onMounted(loadStats);
onUnmounted(() => inFlight?.abort());
</script>

<template>
  <div class="min-h-screen bg-surface py-8 px-4 sm:px-6 lg:px-8">
    <div class="max-w-6xl mx-auto space-y-6">
      <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <h1 class="text-3xl sm:text-4xl font-extrabold text-foreground tracking-tight">Tổng quan hệ thống</h1>
          <p class="mt-1 text-sm text-muted-foreground">Số liệu toàn bộ nền tảng</p>
        </div>

        <div class="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            @click="router.push({ name: 'AdminAuditLogs' })"
           variant="outline" size="sm">
            <ScrollText class="size-4" aria-hidden="true" /> Nhật ký
          </Button>
          <Button
            type="button"
            @click="router.push({ name: 'AdminUsers' })"
           variant="outline" size="sm">
            <Users class="size-4" aria-hidden="true" /> Quản lý người dùng
          </Button>
          <Button
            type="button"
            :disabled="loading"
            @click="loadStats"
           variant="outline" size="sm">
            <RefreshCw class="size-4" :class="{ 'animate-spin': loading }" aria-hidden="true" /> {{ loading ? 'Đang tải...' : 'Làm mới' }}
          </Button>
        </div>
      </div>

      <DataState
        :loading="loading"
        :loaded="loaded"
        :error="errorMessage"
        error-title="Không tải được thống kê"
        @retry="loadStats"
      >
        <template #skeleton>
          <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <Card v-for="n in 4" :key="n" class="shadow-none ring-0 border border-border bg-background rounded-lg gap-0 p-5">
              <Skeleton class="h-3 w-20 bg-muted rounded animate-pulse" />
              <Skeleton class="mt-3 h-8 w-16 bg-muted rounded animate-pulse" />
            </Card>
          </div>
        </template>

        <div class="space-y-6">
          <!-- Thẻ số liệu -->
          <div class="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <StatTile
              label="Người dùng"
              :value="((stats?.users ?? 0) + (stats?.organizers ?? 0) + (stats?.admins ?? 0)).toLocaleString('vi-VN')"
              :icon="Users"
              :caption="`${stats?.users ?? 0} khách hàng · ${stats?.organizers ?? 0} ban tổ chức · ${stats?.admins ?? 0} quản trị`"
            />
            <StatTile
              label="Sự kiện"
              :value="(stats?.events ?? 0).toLocaleString('vi-VN')"
              :icon="CalendarDays"
              caption="đang có trên nền tảng"
            />
            <StatTile
              label="Đơn hàng"
              :value="(stats?.orders ?? 0).toLocaleString('vi-VN')"
              :icon="ShoppingCart"
              :caption="`${stats?.confirmedOrders ?? 0} đã xác nhận`"
            />
            <StatTile
              label="Doanh thu"
              :value="formatPrice(stats?.revenue ?? 0)"
              :icon="Wallet"
              caption="từ đơn đã xác nhận"
            />
          </div>

          <!-- Đơn hàng gần đây -->
          <Card class="shadow-none ring-0 border border-border bg-background rounded-lg gap-0 py-0 overflow-hidden">
            <header class="px-5 py-4 border-b border-border">
              <h2 class="text-lg font-semibold text-foreground">Đơn hàng gần đây</h2>
            </header>

            <div v-if="!stats?.recentOrders?.length" class="px-5 py-12 text-center text-sm text-muted-foreground">
              <Inbox class="mx-auto mb-3 size-10 text-muted-foreground" aria-hidden="true" />Chưa có đơn hàng nào.
            </div>

            <div v-else>
              <div class="grid gap-3 p-4 md:hidden">
                <article v-for="order in stats.recentOrders" :key="order.id" class="min-w-0 rounded-lg border border-border bg-background p-4 space-y-3">
                  <div class="flex flex-wrap items-center justify-between gap-2">
                    <span class="font-mono text-xs font-semibold tabular-nums text-foreground">#{{ order.id.slice(0, 8).toUpperCase() }}</span>
                    <OrderStatusBadge :status="order.status" />
                  </div>
                  <div class="min-w-0">
                    <p class="truncate text-sm font-medium text-foreground">{{ order.user.fullName }}</p>
                    <p class="truncate text-xs text-muted-foreground">{{ order.user.email }}</p>
                  </div>
                  <div class="flex flex-wrap items-baseline justify-between gap-2 border-t border-border pt-2.5">
                    <span class="font-mono text-sm font-semibold tabular-nums text-foreground">{{ formatPrice(order.totalAmount) }}</span>
                    <span class="font-mono text-xs tabular-nums text-muted-foreground">{{ formatDateTime(order.createdAt) }}</span>
                  </div>
                </article>
              </div>
              <div class="hidden md:block">
              <Table class="w-full table-fixed text-sm [&_td]:whitespace-normal [&_td]:break-words [&_th]:whitespace-normal">
                <TableHeader class="bg-surface text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <TableRow>
                    <TableHead class="px-5 py-3 font-semibold">Mã đơn</TableHead>
                    <TableHead class="px-5 py-3 font-semibold">Khách hàng</TableHead>
                    <TableHead class="px-5 py-3 font-semibold">Số tiền</TableHead>
                    <TableHead class="px-5 py-3 font-semibold">Trạng thái</TableHead>
                    <TableHead class="px-5 py-3 font-semibold">Thời điểm</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody class="divide-y divide-border">
                  <TableRow v-for="order in stats.recentOrders" :key="order.id" class="hover:bg-surface/70">
                    <TableCell class="px-5 py-3 text-xs font-semibold text-foreground">
                      #{{ order.id.slice(0, 8).toUpperCase() }}
                    </TableCell>
                    <TableCell class="px-5 py-3">
                      <p class="font-medium text-foreground">{{ order.user.fullName }}</p>
                      <p class="text-xs text-muted-foreground">{{ order.user.email }}</p>
                    </TableCell>
                    <TableCell class="px-5 py-3 font-medium tabular-nums text-foreground">
                      {{ formatPrice(order.totalAmount) }}
                    </TableCell>
                    <TableCell class="px-5 py-3">
                      <OrderStatusBadge :status="order.status" />
                    </TableCell>
                    <TableCell class="px-5 py-3 text-xs text-muted-foreground whitespace-nowrap">
                      {{ formatDateTime(order.createdAt) }}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>
            </div>
          </Card>
        </div>
      </DataState>
    </div>
  </div>
</template>
