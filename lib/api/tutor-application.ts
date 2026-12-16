import { endpoints, API_BASE } from '@/constants/env';
import { getRefreshToken, saveAuthToken } from '@/lib/auth';
import { authedFetch } from '@/lib/authed-fetch';

type TutorApplicationStatus = { status: 'pending' | 'approved' | 'rejected' | null; reason?: string };

export async function getTutorApplication(): Promise<TutorApplicationStatus> {
  const response = await authedFetch(`${API_BASE}/api/tutor/application`);
  if (!response.ok) throw new Error('Не удалось проверить статус заявки');
  return response.json();
}

export async function submitTutorApplication(fields: {
  shortBio: string; bio: string; specialization: string; groupMeetings: string; hourlyRate: number; avatarUrl: string;
}): Promise<TutorApplicationStatus> {
  const response = await authedFetch(`${API_BASE}/api/tutor/application`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || 'Не удалось отправить заявку');
  return result;
}

export async function switchAccountRole(role: 'student' | 'tutor'): Promise<void> {
  const response = await authedFetch(endpoints.switchRole, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role, refresh_token: await getRefreshToken() }),
  });
  const result = await response.json();
  if (!response.ok || !result.access_token) throw new Error(result.message || 'Не удалось переключить кабинет');
  await saveAuthToken(result.access_token, role);
}
