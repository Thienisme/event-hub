import apiClient from './axios';
import type { OrgRole } from '@/utils/orgRoles';

export interface Organization {
  id: string;
  name: string;
  myRole: OrgRole;
  permissions: string[];
  memberCount: number;
  eventCount: number;
}

export interface OrgMember {
  userId: string;
  fullName: string;
  email: string;
  role: OrgRole;
  createdAt: string;
}

export async function fetchOrganizations(signal?: AbortSignal): Promise<Organization[]> {
  const { data } = await apiClient.get<{ data: Organization[] }>('/organizations', { signal });
  return data.data;
}
