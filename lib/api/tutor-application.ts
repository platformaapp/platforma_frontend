import { normalizeSocialUrl } from '@/lib/api/profile-response';
import { API_BASE } from '@/constants/env';
import { getAuthRole, getAuthToken } from '@/lib/auth';
import { authedFetch } from '@/lib/authed-fetch';

export type TutorApplicationStatus = { status: 'pending' | 'approved' | 'rejected' | null; reason?: string; needsProfile?: boolean };

export async function getTutorApplication(): Promise<TutorApplicationStatus> {
  const response = await authedFetch(`${API_BASE}/api/tutor/application`, {}, { redirectOnUnauthorized: false });
  if (!response.ok) throw new Error('Не удалось проверить статус заявки');
  return response.json();
}

/** The active login role can predate approval of a tutor application. */
export async function getCabinetAccess() {
  const token = await getAuthToken();
  if (!token) return { role: null, application: undefined };

  const [activeRole, application] = await Promise.all([
    getAuthRole(),
    getTutorApplication().catch(() => undefined),
  ]);
  const role = activeRole === 'tutor' || application?.status === 'approved' ? 'tutor' : 'student';
  return { role, application } as const;
}

export async function submitTutorApplication(fields: {
  fullName?: string;
  socialUrl?: string;
  phone?: string; telegram?: string;
  shortBio: string; bio: string; specialization?: string; groupMeetings: string; hourlyRate: number; avatarUrl: string;
}): Promise<TutorApplicationStatus> {
  const response = await authedFetch(`${API_BASE}/api/tutor/application`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...fields, socialUrl: normalizeSocialUrl(fields.socialUrl) }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || 'Не удалось отправить заявку');
  return result;
}
