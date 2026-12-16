<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { isAxiosError } from 'axios';
import apiClient from '@/api/axios';
import { fetchOrganizations, type Organization, type OrgMember } from '@/api/organizations';
import AppAlert from '@/components/AppAlert.vue';
import ConfirmDialog from '@/components/ConfirmDialog.vue';
import DataState from '@/components/DataState.vue';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useAuthStore } from '@/stores/auth';
import { useToastStore } from '@/stores/toast';
import { formatDateTime } from '@/utils/format';
import { ORG_PERMISSION_GUIDE, ORG_ROLE_DESCRIPTIONS, ORG_ROLE_LABELS, ORG_ROLES, type OrgRole } from '@/utils/orgRoles';

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();
const toast = useToastStore();

const organizations = ref<Organization[]>([]);
const members = ref<OrgMember[]>([]);
const groupsLoading = ref(true);
const membersLoading = ref(true);
const groupsError = ref('');
const membersError = ref('');
const mutationError = ref('');
const busy = ref(false);

const selected = computed(() =>
  organizations.value.find(org => org.id === route.query.org) ?? organizations.value[0],
);
const selectedId = computed(() => selected.value?.id);
const canManage = computed(() => selected.value?.permissions.includes('org.manage') ?? false);

const showCreate = ref(false);
const newName = ref('');
const groupName = ref('');
const email = ref('');
const role = ref<OrgRole>('MANAGER');
const pendingRemoval = ref<{ orgId: string; userId: string; name: string; leaving: boolean } | null>(null);

let groupsRequest: AbortController | undefined;
let membersRequest: AbortController | undefined;

function errorMessageOf(error: unknown, fallback: string) {
  if (isAxiosError<{ code?: string; message?: string }>(error)) {
    if (error.response?.status === 409 && error.response.data?.code === 'LAST_OWNER') {
      return 'Nhóm phải còn ít nhất một Chủ nhóm';
    }
    return error.response?.data?.message || fallback;
  }
  return fallback;
}

function setOrganizations(list: Organization[]) {
  organizations.value = list;
  if (auth.user) {
    auth.user.organizations = list.map(({ id, name, myRole }) => ({ id, name, role: myRole }));
  }
}

async function chooseGroup(id?: string) {
  if (route.name === 'Organizations' && route.query.org !== id) {
    await router.replace({ query: { ...route.query, org: id } });
  }
}

async function loadOrganizations(preferredId?: string) {
  groupsRequest?.abort();
  const request = new AbortController();
  groupsRequest = request;
  groupsLoading.value = true;
  groupsError.value = '';
  try {
    const list = await fetchOrganizations(request.signal);
    if (request.signal.aborted) return;
    setOrganizations(list);
    await chooseGroup(preferredId && list.some(org => org.id === preferredId) ? preferredId : selectedId.value);
  } catch (error) {
    if (!request.signal.aborted) groupsError.value = errorMessageOf(error, 'Không tải được danh sách nhóm.');
  } finally {
    if (!request.signal.aborted) groupsLoading.value = false;
  }
}

async function loadMembers(id: string) {
  membersRequest?.abort();
  const request = new AbortController();
  membersRequest = request;
  membersLoading.value = true;
  membersError.value = '';
  try {
    const { data } = await apiClient.get<{ data: OrgMember[] }>(`/organizations/${id}/members`, { signal: request.signal });
    if (!request.signal.aborted) members.value = data.data;
  } catch (error) {
    if (!request.signal.aborted) membersError.value = errorMessageOf(error, 'Không tải được danh sách thành viên.');
  } finally {
    if (!request.signal.aborted) membersLoading.value = false;
  }
}

watch(selectedId, (id) => {
  membersRequest?.abort();
  members.value = [];
  email.value = '';
  role.value = 'MANAGER';
  if (id) void loadMembers(id);
});
watch([selectedId, () => selected.value?.name], ([, name]) => {
  groupName.value = name ?? '';
}, { immediate: true });
watch(() => route.query.org, () => {
  if (!groupsLoading.value && !groupsError.value) void chooseGroup(selectedId.value);
});
onMounted(() => void loadOrganizations());
onUnmounted(() => {
  groupsRequest?.abort();
  membersRequest?.abort();
});

async function mutate(action: () => Promise<void>, fallback: string) {
  if (busy.value) return;
  busy.value = true;
  mutationError.value = '';
  try {
    await action();
  } catch (error) {
    mutationError.value = errorMessageOf(error, fallback);
    toast.error(mutationError.value);
  } finally {
    busy.value = false;
  }
}

function retryMembers() {
  if (selectedId.value) void loadMembers(selectedId.value);
}

function createGroup() {
  const name = newName.value.trim();
  if (!auth.isOrganizer || !name) return;
  void mutate(async () => {
    const { data } = await apiClient.post<Partial<Organization> & { data?: Organization }>('/organizations', { name });
    showCreate.value = false;
    newName.value = '';
    toast.success('Đã tạo nhóm');
    if (route.name === 'Organizations') await loadOrganizations(data?.data?.id ?? data?.id);
  }, 'Không tạo được nhóm.');
}

function renameGroup() {
  const id = selectedId.value;
  const name = groupName.value.trim();
  if (!id || !canManage.value || !name || name === selected.value?.name) return;
  void mutate(async () => {
    await apiClient.patch(`/organizations/${id}`, { name });
    setOrganizations(organizations.value.map(org => org.id === id ? { ...org, name } : org));
    toast.success('Đã đổi tên nhóm');
  }, 'Không đổi được tên nhóm.');
}

function addMember() {
  const id = selectedId.value;
  const address = email.value.trim();
  if (!id || !canManage.value || !address) return;
  void mutate(async () => {
    await apiClient.post(`/organizations/${id}/members`, { email: address, role: role.value });
    toast.success('Đã thêm thành viên');
    if (route.name !== 'Organizations') return;
    if (selectedId.value === id) {
      email.value = '';
      await loadMembers(id);
    }
    await loadOrganizations();
  }, 'Không thêm được thành viên.');
}

function changeRole(member: OrgMember, event: Event) {
  const id = selectedId.value;
  const select = event.target as HTMLSelectElement;
  const nextRole = select.value as OrgRole;
  select.value = member.role;
  if (!id || !canManage.value || !ORG_ROLES.includes(nextRole) || nextRole === member.role) return;
  void mutate(async () => {
    await apiClient.patch(`/organizations/${id}/members/${member.userId}`, { role: nextRole });
    toast.success('Đã cập nhật vai trò');
    if (route.name !== 'Organizations') return;
    if (selectedId.value === id) await loadMembers(id);
    if (member.userId === auth.user?.id) await loadOrganizations();
  }, 'Không đổi được vai trò.');
}

function requestRemoval(member?: OrgMember) {
  const id = selectedId.value;
  const userId = member?.userId ?? auth.user?.id;
  if (!id || !userId || (member && !canManage.value)) return;
  mutationError.value = '';
  pendingRemoval.value = {
    orgId: id,
    userId,
    name: member?.fullName ?? selected.value?.name ?? '',
    leaving: !member,
  };
}

function confirmRemoval() {
  const removal = pendingRemoval.value;
  if (!removal) return;
  void mutate(async () => {
    pendingRemoval.value = null;
    await apiClient.delete(`/organizations/${removal.orgId}/members/${removal.userId}`);
    toast.success(removal.leaving ? 'Đã rời nhóm' : 'Đã xoá thành viên');
    if (removal.leaving) {
      setOrganizations(organizations.value.filter(org => org.id !== removal.orgId));
      if (route.name !== 'Organizations') return;
      if (!auth.isOrganizer && !auth.hasOrganizations) {
        await router.replace({ name: 'Home' });
        return;
      }
    } else if (route.name === 'Organizations' && selectedId.value === removal.orgId) {
      await loadMembers(removal.orgId);
    }
    if (route.name === 'Organizations') await loadOrganizations();
  }, removal.leaving ? 'Không rời được nhóm.' : 'Không xoá được thành viên.');
}

function openCreate() {
  mutationError.value = '';
  showCreate.value = true;
}
</script>

<template>
  <div class="min-h-screen bg-surface px-4 py-8 sm:px-6">
    <div class="mx-auto max-w-6xl space-y-8">
      <header class="flex flex-wrap items-center justify-between gap-3">
        <h1 class="text-3xl font-extrabold tracking-tight sm:text-4xl">Nhóm của tôi</h1>
        <Button v-if="auth.isOrganizer && !showCreate" type="button" :disabled="busy" @click="openCreate">Tạo nhóm</Button>
      </header>

      <form v-if="auth.isOrganizer && showCreate" class="flex flex-wrap items-end gap-3 rounded-md border border-border bg-background p-5" @submit.prevent="createGroup">
        <div class="w-full space-y-2 sm:min-w-0 sm:flex-1">
          <Label for="new-organization-name">Tên nhóm mới</Label>
          <Input id="new-organization-name" v-model="newName" required maxlength="120" :disabled="busy" />
        </div>
        <Button type="button" variant="outline" :disabled="busy" @click="showCreate = false">Huỷ</Button>
        <Button type="submit" :disabled="busy || !newName.trim()">Tạo nhóm</Button>
      </form>

      <AppAlert :message="mutationError" type="error" role="alert" />

      <DataState :loading="groupsLoading" :error="groupsError" :empty="!organizations.length" empty-title="Bạn chưa tham gia nhóm nào" @retry="loadOrganizations()">
        <ul class="grid gap-3 sm:grid-cols-2 lg:grid-cols-3" aria-label="Danh sách nhóm">
          <li v-for="org in organizations" :key="org.id" class="min-w-0">
            <button
              type="button"
              :aria-pressed="selectedId === org.id"
              :disabled="busy"
              class="w-full space-y-2 rounded-md border border-border bg-background p-4 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-pressed:border-ring aria-pressed:bg-muted disabled:opacity-75"
              @click="chooseGroup(org.id)"
            >
              <span class="block break-words font-semibold">{{ org.name }}</span>
              <Badge variant="outline">{{ ORG_ROLE_LABELS[org.myRole] }}</Badge>
              <span class="block text-sm tabular-nums text-muted-foreground">{{ org.memberCount }} thành viên · {{ org.eventCount }} sự kiện</span>
            </button>
          </li>
        </ul>

        <section v-if="selected" class="mt-8 space-y-4" aria-labelledby="selected-organization">
          <div class="flex flex-wrap items-center justify-between gap-3">
            <h2 id="selected-organization" class="min-w-0 break-words text-2xl font-semibold">{{ selected.name }}</h2>
            <Button v-if="auth.user" type="button" variant="outline" :disabled="busy" @click="requestRemoval()">Rời nhóm</Button>
          </div>

          <div v-if="canManage" class="grid gap-4 lg:grid-cols-2">
            <form class="space-y-3 rounded-md border border-border bg-background p-5" @submit.prevent="renameGroup">
              <h3 class="font-semibold">Đổi tên nhóm</h3>
              <div class="space-y-2">
                <Label for="organization-name">Tên nhóm</Label>
                <Input id="organization-name" v-model="groupName" required maxlength="120" :disabled="busy" />
              </div>
              <Button type="submit" variant="outline" :disabled="busy || !groupName.trim() || groupName.trim() === selected.name">Lưu tên nhóm</Button>
            </form>

            <form class="space-y-3 rounded-md border border-border bg-background p-5" @submit.prevent="addMember">
              <h3 class="font-semibold">Thêm thành viên</h3>
              <div class="grid gap-3 sm:grid-cols-2">
                <div class="min-w-0 space-y-2">
                  <Label for="organization-member-email">Email thành viên</Label>
                  <Input id="organization-member-email" v-model="email" type="email" required :disabled="busy || selected.memberCount >= 50" />
                </div>
                <div class="space-y-2">
                  <Label for="organization-member-role">Vai trò</Label>
                  <NativeSelect id="organization-member-role" v-model="role" class="w-full" aria-describedby="organization-role-description" :disabled="busy || selected.memberCount >= 50">
                    <NativeSelectOption v-for="option in ORG_ROLES" :key="option" :value="option">{{ ORG_ROLE_LABELS[option] }}</NativeSelectOption>
                  </NativeSelect>
                </div>
              </div>
              <p id="organization-role-description" class="text-sm text-muted-foreground">{{ ORG_ROLE_DESCRIPTIONS[role] }}</p>
              <p v-if="selected.memberCount >= 50" class="text-sm text-muted-foreground">Nhóm đã đủ 50 thành viên.</p>
              <Button type="submit" :disabled="busy || selected.memberCount >= 50">Thêm thành viên</Button>
            </form>
          </div>

          <section class="space-y-3" aria-labelledby="organization-members">
            <h3 id="organization-members" class="text-lg font-semibold">Danh sách thành viên</h3>
            <DataState :loading="membersLoading" :error="membersError" :empty="!members.length" empty-title="Chưa có thành viên" @retry="retryMembers">
              <div class="hidden rounded-md border border-border bg-background md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead scope="col">Họ tên</TableHead>
                      <TableHead scope="col">Email</TableHead>
                      <TableHead scope="col">Vai trò</TableHead>
                      <TableHead scope="col">Ngày thêm</TableHead>
                      <TableHead v-if="canManage" scope="col"><span class="sr-only">Thao tác</span></TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    <TableRow v-for="member in members" :key="member.userId">
                      <TableCell class="max-w-60 whitespace-normal break-words font-medium">{{ member.fullName }}</TableCell>
                      <TableCell class="max-w-60 whitespace-normal break-all">{{ member.email }}</TableCell>
                      <TableCell>
                        <template v-if="canManage">
                          <Label :for="'member-role-' + member.userId" class="sr-only">Vai trò của {{ member.fullName }}</Label>
                          <select :id="'member-role-' + member.userId" :value="member.role" class="h-8 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-ring" :disabled="busy" @change="changeRole(member, $event)">
                            <option v-for="option in ORG_ROLES" :key="option" :value="option">{{ ORG_ROLE_LABELS[option] }}</option>
                          </select>
                        </template>
                        <Badge v-else variant="outline">{{ ORG_ROLE_LABELS[member.role] }}</Badge>
                      </TableCell>
                      <TableCell class="text-muted-foreground">{{ formatDateTime(member.createdAt) }}</TableCell>
                      <TableCell v-if="canManage">
                        <Button v-if="member.userId !== auth.user?.id" type="button" variant="outline" size="sm" :aria-label="'Xoá ' + member.fullName" :disabled="busy" @click="requestRemoval(member)">Xoá</Button>
                      </TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </div>

              <ul class="space-y-3 md:hidden">
                <li v-for="member in members" :key="member.userId" class="space-y-2 rounded-md border border-border bg-background p-4">
                  <p class="break-words font-medium">{{ member.fullName }}</p>
                  <p class="break-all text-sm text-muted-foreground">{{ member.email }}</p>
                  <p class="text-xs text-muted-foreground">Thêm lúc {{ formatDateTime(member.createdAt) }}</p>
                  <div v-if="canManage" class="flex flex-wrap items-center justify-between gap-2">
                    <Label :for="'mobile-member-role-' + member.userId" class="sr-only">Vai trò của {{ member.fullName }}</Label>
                    <select :id="'mobile-member-role-' + member.userId" :value="member.role" class="h-8 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-ring" :disabled="busy" @change="changeRole(member, $event)">
                      <option v-for="option in ORG_ROLES" :key="option" :value="option">{{ ORG_ROLE_LABELS[option] }}</option>
                    </select>
                    <Button v-if="member.userId !== auth.user?.id" type="button" variant="outline" size="sm" :aria-label="'Xoá ' + member.fullName" :disabled="busy" @click="requestRemoval(member)">Xoá</Button>
                  </div>
                  <Badge v-else variant="outline">{{ ORG_ROLE_LABELS[member.role] }}</Badge>
                </li>
              </ul>
            </DataState>
          </section>
        </section>
      </DataState>

      <details class="rounded-md border border-border bg-background p-4 sm:p-5">
        <summary class="cursor-pointer font-semibold">Vai trò làm được gì</summary>
        <p class="mt-3 text-sm text-muted-foreground">Mọi thành viên đều có thể xem danh sách thành viên và tự rời nhóm.</p>
        <Table class="mt-2 whitespace-normal">
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Quyền</TableHead>
              <TableHead scope="col">Vai trò được phép</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <TableRow v-for="permission in ORG_PERMISSION_GUIDE" :key="permission.label">
              <TableCell class="whitespace-normal">{{ permission.label }}</TableCell>
              <TableCell class="whitespace-normal text-muted-foreground">{{ permission.roles.map(item => ORG_ROLE_LABELS[item]).join(', ') }}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      </details>
    </div>

    <ConfirmDialog
      :open="pendingRemoval !== null"
      :title="pendingRemoval?.leaving ? 'Rời nhóm?' : 'Xoá thành viên?'"
      :message="pendingRemoval?.leaving ? 'Bạn sẽ rời nhóm ' + pendingRemoval.name + '.' : 'Xoá ' + (pendingRemoval?.name ?? '') + ' khỏi nhóm?'"
      :confirm-label="pendingRemoval?.leaving ? 'Rời nhóm' : 'Xoá thành viên'"
      :loading="busy"
      danger
      @confirm="confirmRemoval"
      @cancel="pendingRemoval = null"
    />
  </div>
</template>
