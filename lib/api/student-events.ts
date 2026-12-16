import type { EventPublication } from '@/lib/event-publication';
/**
 * GET /api/events/my — мероприятия и session_based, на которые записан студент.
 * Обязательно: role=student
 */

import { endpoints, API_BASE } from '@/constants/env';
import { authedFetch } from '@/lib/authed-fetch';
import { friendlyHttpErrorMessage, looksLikeHtml } from '@/lib/api/http-error';

function resolveUrl(url: unknown): string | null {
  if (!url || typeof url !== 'string') return null;
  if (url.startsWith('blob:')) return null;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return `${API_BASE}${url}`;
}

export type MyEventsFilter = 'all' | 'events' | 'personal';
export type MyEventsTime = 'all' | 'upcoming' | 'past';

export interface MyEventsQuery {
  role?: 'student' | 'tutor';
  filter?: MyEventsFilter;
  time?: MyEventsTime;
  page?: number;
  per_page?: number;
}

/** Элемент из GET /events/my (гибкий разбор полей бэкенда) */
export interface MyEventItem {
  id: string;
  title: string;
  slug?: string;
  isOwner: boolean;
  publication?: EventPublication;
  type?: string;
  /**
   * Формат контента события (Трансляция/Лекция/Практики/Встреча/
   * Обсуждение) — как на /events. Бэкенд пока не подтвердил это поле для
   * /api/events/my, поэтому читаем его опционально (см. normalizeMyEventItem).
   */
  format?: string;
  teacher?: unknown;
  student?: unknown;
  start_at?: string;
  startAt?: string;
  price?: number;
  time_left?: string;
  timeLeft?: string;
  status?: string;
  paymentStatus?: string;
  coverUrl?: string | null;
  cover_url?: string | null;
  registeredCount?: number;
}

export interface MyEventsPagination {
  page: number;
  per_page: number;
  total: number;
}

export function teacherName(teacher: unknown): string {
  if (!teacher) return '';
  if (typeof teacher === 'string') return teacher;
  if (typeof teacher === 'object' && teacher !== null) {
    const t = teacher as Record<string, unknown>;
    return (
      (t.name as string) ??
      (t.fullName as string) ??
      (t.full_name as string) ??
      ''
    );
  }
  return '';
}

export function normalizeMyEventItem(raw: Record<string, unknown>): MyEventItem {
  // Items from /api/events/my may have event data either flat or nested inside `event`
  const nested = (raw.event ?? raw.eventData) as Record<string, unknown> | undefined;
  // Merge: nested fields are the base, top-level fields override
  const r: Record<string, unknown> = nested ? { ...nested, ...raw } : raw;

  const start = (r.start_at ?? r.startAt ?? r.datetimeStart ?? r.datetime_start) as string | undefined;
  return {
    id: String(r.id ?? raw.event_id ?? nested?.id ?? ''),
    slug: typeof r.slug === 'string' ? r.slug : undefined,
    isOwner: r.is_owner === true,
    publication: r.publication as EventPublication | undefined,
    title: (r.title as string) ?? (nested?.title as string) ?? '',
    type: r.type as string | undefined,
    format: (r.format as string) ?? (nested?.format as string) ?? undefined,
    teacher: r.teacher ?? r.mentor ?? r.tutor ?? nested?.teacher ?? nested?.mentor,
    student: r.student,
    start_at: start,
    startAt: start,
    price: typeof r.price === 'number' ? r.price : undefined,
    time_left: (r.time_left ?? r.timeLeft) as string | undefined,
    status: r.status as string | undefined,
    paymentStatus: (r.paymentStatus ?? r.payment_status ?? r.payStatus) as string | undefined,
    registeredCount: typeof r.registeredCount === 'number' ? r.registeredCount
      : typeof r.registered_count === 'number' ? r.registered_count
      : typeof r.participantsCount === 'number' ? r.participantsCount
      : typeof r.participants_count === 'number' ? r.participants_count
      : undefined,
    coverUrl: resolveUrl(
      r.coverUrl ?? r.cover_url ?? r.imageUrl ?? r.image_url ??
      r.cover ?? r.thumbnail ?? r.photo ?? r.photoUrl ?? r.photo_url ??
      nested?.coverUrl ?? nested?.cover_url ?? nested?.imageUrl ?? nested?.image_url
    ),
  };
}

export async function getMyEventsForStudent(
  query: Partial<MyEventsQuery> = {}
): Promise<{ items: MyEventItem[]; pagination: MyEventsPagination }> {
  const params = new URLSearchParams();
  params.set('role', query.role ?? 'student');
  if (query.filter) params.set('filter', query.filter);
  if (query.time) params.set('time', query.time);
  params.set('page', String(query.page ?? 1));
  params.set('per_page', String(query.per_page ?? 50));

  const url = `${endpoints.eventsMy}?${params.toString()}`;

  // authedFetch (не голый fetch + getAuthToken()) — истёкший access-токен
  // молча обновляется и запрос повторяется один раз, иначе любой протухший
  // токен превращается в 401 "Token not found" от бэкенда прямо здесь.
  const res = await authedFetch(url, {});

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const payload = isJson ? await res.json() : await res.text();

  if (!res.ok) {
    const msg =
      typeof payload === 'string'
        ? (looksLikeHtml(payload) ? friendlyHttpErrorMessage(res.status) : payload)
        : (payload as { message?: string })?.message ??
          (payload as { error?: string })?.error ??
          friendlyHttpErrorMessage(res.status);
    throw new Error(msg);
  }

  const root = payload as Record<string, unknown>;
  // Handle: array | { items } | { data: [] } | { data: { items: [] } }
  let rawItems: unknown = root.data ?? root.items ?? [];
  if (!Array.isArray(rawItems) && rawItems && typeof rawItems === 'object') {
    const inner = rawItems as Record<string, unknown>;
    rawItems = inner.items ?? inner.data ?? [];
  }
  const list = Array.isArray(rawItems) ? rawItems : [];
  const items = list.map((row) =>
    normalizeMyEventItem(typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : {})
  );

  const pag = (root.pagination ?? root.meta) as Record<string, unknown> | undefined;
  const pagination: MyEventsPagination = {
    page: typeof pag?.page === 'number' ? pag.page : query.page ?? 1,
    per_page: typeof pag?.per_page === 'number' ? pag.per_page : query.per_page ?? 50,
    total: typeof pag?.total === 'number' ? pag.total : items.length,
  };

  return { items, pagination };
}
