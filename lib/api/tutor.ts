import { toApiSlot, toMoscowSlot } from '@/lib/slots-utils';
import { requireProfile, confirmProfileChanges } from '@/lib/api/profile-response';
/**
 * API-клиент для эндпоинтов наставника (tutor).
 * Все запросы требуют JWT и роль role = tutor.
 *
 * Сущности: User (tutor), Slot, Event, Payment
 *
 * Бизнес-логика:
 * - Слот не создаётся в прошлом
 * - Слоты одного наставника не пересекаются по времени
 * - При удалении слота с бронью → status = cancelled или запрет
 * - При бронировании студентом → status = booked
 */

import { API_BASE, endpoints } from '@/constants/env';
import { getAuthToken } from '@/lib/auth';
import { handle401 } from '@/lib/api/auth-error';
import { authedFetch } from '@/lib/authed-fetch';

// --- Типы ---

export interface TutorProfile {
  consultationCommissionRate?: number;
  consultationCommissionMinimum?: number;
  id?: string;
  email?: string;
  fullName?: string;
  full_name?: string;
  avatarUrl?: string;
  avatar_url?: string;
  bio?: string;
  shortBio?: string;
  short_bio?: string;
  telegram?: string;
  phone?: string;
  // number в типах, но Postgres decimal без transformer'а бэкенд реально
  // отдаёт строкой ("7000.00") — не число.
  hourlyRate?: number | string;
  hourly_rate?: number | string;
  pricePerHour?: number | string;
  groupMeetings?: string;
  group_meetings?: string;
  /** Рубрикатор — тема специализации (см. constants/topics.ts) */
  specialization?: string;
  role?: 'tutor';
  created_at?: string;
  updated_at?: string;
  /** Status of the tutor application: pending | approved | rejected */
  applicationStatus?: 'pending' | 'approved' | 'rejected';
  application_status?: 'pending' | 'approved' | 'rejected';
}

export interface TutorProfileUpdate {
  fullName?: string;
  full_name?: string;
  avatarUrl?: string;
  avatar_url?: string;
  bio?: string;
  shortBio?: string;
  short_bio?: string;
  telegram?: string;
  email?: string;
  phone?: string;
  hourlyRate?: number;
  hourly_rate?: number;
  pricePerHour?: number;
  groupMeetings?: string;
  group_meetings?: string;
  specialization?: string;
}

/** free (или available) | booked | cancelled */
export type SlotStatus = 'free' | 'available' | 'booked' | 'cancelled';

export interface Slot {
  id: string;
  tutor_id?: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm
  price?: number;
  status: SlotStatus;
  paymentStatus?: 'paid' | 'pending' | 'not_required';
  created_at?: string;
  updated_at?: string;
}

export interface SlotCreate {
  date: string;
  time: string;
  // Обязательное поле у бэкенда (CreateSlotDto) — без него POST /tutor/slots
  // отклоняется валидацией, и слот не создаётся.
  price: number;
}

export interface SlotUpdate {
  date?: string;
  time?: string;
  status?: SlotStatus;
}

/** planned | done | cancelled */
export type EventStatus = 'planned' | 'done' | 'cancelled';

export interface Event {
  id: string;
  slot_id: string;
  student_id?: string;
  status: EventStatus;
  notes?: string;
}

export interface EventCreate {
  slot_id?: string;
  date?: string;
  time?: string;
  title?: string;
}

/**
 * Полный payload для создания события из формы "Добавить событие".
 * Имена полей — как у бэкенда (CreateEventDto): datetime_start/datetime_end
 * (ISO, оба обязательны — бэкенд сам считает durationMinutes из разницы),
 * coverUrl (не cover_image). date/time по отдельности бэкенд не принимает.
 */
export interface EventCreateFull {
  title: string;
  description: string;
  datetime_start: string;
  datetime_end: string;
  price: number;
  max_participants: number;
  coverUrl?: string;
  topic?: string;
  tags?: string[];
  /** Формат события (broadcast/lecture/practices/meeting/discussion) — см.
   * EventCategory на бэкенде. Без него /events фильтр по формату не работает
   * ни для одного созданного события (category всегда остаётся null). */
  category?: string;
}

export interface EventUpdate {
  status?: EventStatus;
}

/** pending | success | failed */
export type PaymentStatus = 'pending' | 'success' | 'failed';

export interface Payment {
  id: string;
  tutor_id?: string;
  amount: number;
  currency?: string;
  status: PaymentStatus;
  createdAt?: string;
  created_at?: string;
}

export interface PaymentsSummary {
  total_income: number;
  month_income?: number;
  balance?: number;
}

export interface PayoutBalance {
  earned: number;
  pendingPayout: number;
  available: number;
  currency?: string;
}

export interface Payout {
  id: string;
  amount: number;
  currency?: string;
  status: 'pending' | 'succeeded' | 'failed' | string;
  createdAt?: string;
  created_at?: string;
  description?: string;
}

// --- Хелперы ---

async function authHeaders(): Promise<HeadersInit> {
  const token = await getAuthToken();
  if (!token) {
    throw new Error('Требуется авторизация');
  }
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

async function handleResponse<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const payload = isJson ? await res.json() : await res.text();

  if (!res.ok) {
    if (res.status === 401) await handle401(res, payload);
    if (res.status === 403) {
      const msg =
        typeof payload === 'string'
          ? payload
          : payload?.message ?? payload?.error ?? 'Доступ запрещён. Переключитесь на роль Наставник.';
      throw new Error(msg);
    }
    const msg =
      typeof payload === 'string'
        ? payload
        : payload?.message ?? payload?.error ?? (Array.isArray(payload?.errors) ? payload.errors.join(', ') : 'Ошибка запроса');
    throw new Error(msg);
  }

  return payload as T;
}

// --- Профиль наставника ---

/** GET /tutor/profile — получить данные профиля */
export async function getTutorProfile(): Promise<TutorProfile> {
  const res = await authedFetch(endpoints.tutorProfile, {
    cache: 'no-store',
    headers: { Accept: 'application/json' },
  });
  return requireProfile<TutorProfile>(await handleResponse<unknown>(res));
}

/** PUT /tutor/profile — обновить личные данные (full_name, bio, avatar_url) */
export async function updateTutorProfile(data: TutorProfileUpdate): Promise<TutorProfile> {
  // authedFetch handles 401 by refreshing the token and retrying once,
  // preventing accidental logout when the access token expires mid-session.
  const res = await authedFetch(endpoints.tutorProfile, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  const saved = requireProfile<TutorProfile>(await handleResponse<unknown>(res));
  confirmProfileChanges(saved, data);
  return saved;
}

// --- Слоты для записи ---

/** GET /tutor/slots — список слотов (фильтр: date, status) */
export async function getTutorSlots(params?: {
  date?: string; // YYYY-MM-DD
  status?: SlotStatus | string;
}): Promise<Slot[]> {
  const search = new URLSearchParams();
  if (params?.status) search.set('status', params.status);
  const qs = search.toString();
  const url = qs ? `${endpoints.tutorSlots}?${qs}` : endpoints.tutorSlots;

  const res = await authedFetch(url, {
    cache: 'no-store', headers: { Accept: 'application/json' },
  });
  const data = await handleResponse<Slot[] | { slots?: Slot[] }>(res);
  return (Array.isArray(data) ? data : (data.slots ?? []))
    .map(toMoscowSlot)
    .filter(slot => !params?.date || slot.date === params.date);
}

/** POST /tutor/slots — добавить слот (date, time) */
export async function createTutorSlot(slot: SlotCreate): Promise<Slot> {
  const res = await authedFetch(endpoints.tutorSlots, {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(toApiSlot(slot)),
  });
  if (res.status === 403) throw new Error('Войдите как наставник и проверьте, что заявка одобрена.');
  if (res.status === 409) throw new Error('На это время уже есть слот. Выберите другое время.');
  if (res.status === 400) throw new Error('Проверьте стоимость и выберите дату и время в будущем.');
  return toMoscowSlot(await handleResponse<Slot>(res));
}

/** PUT /tutor/slots/{id} — редактировать слот */
export async function updateTutorSlot(id: string, data: SlotUpdate): Promise<Slot> {
  let payload = data;
  if (data.date !== undefined || data.time !== undefined) {
    const current = data.date && data.time ? undefined : (await getTutorSlots()).find(slot => slot.id === id);
    const date = data.date ?? current?.date;
    const time = data.time ?? current?.time;
    if (!date || !time) throw new Error('Не удалось определить дату и время слота.');
    payload = toApiSlot({ ...data, date, time });
  }
  const res = await authedFetch(`${endpoints.tutorSlots}/${id}`, {
    method: 'PUT',
    headers: await authHeaders(),
    body: JSON.stringify(payload),
  });
  return toMoscowSlot(await handleResponse<Slot>(res));
}

/** DELETE /tutor/slots/{id} — удалить слот */
export async function deleteTutorSlot(id: string): Promise<void> {
  const res = await authedFetch(`${endpoints.tutorSlots}/${id}`, {
    method: 'DELETE',
    headers: await authHeaders(),
  });
  await handleResponse(res);
}

/** DELETE /tutor/slots — массовое удаление (slotIds) */
export async function deleteTutorSlots(slotIds: string[]): Promise<void> {
  const res = await authedFetch(endpoints.tutorSlots, {
    method: 'DELETE',
    headers: await authHeaders(),
    body: JSON.stringify({ slotIds }),
  });
  await handleResponse(res);
}

// --- События/занятия ---
// У бэкенда нет отдельного /tutor/events — события общие, см. /events (было
// 404 "Cannot POST /api/tutor/events" при создании события наставником).

/** Карточка своего события — поля ответа GET /events/my (MyEventItemDto на
 *  бэкенде), НЕ то же самое, что Event выше (тот — обёртка вокруг слота/
 *  брони, не общая карточка события). Используется для выбора "Событие для
 *  интеграции в текст" в заявке на статью (см. createTutorArticle). */
export interface TutorOwnEvent {
  id: string;
  title: string;
  start_at: string | null;
  cover_url: string | null;
}

/** GET /events/my?role=tutor — список своих событий (наставник видит
 *  созданные им). role — обязательный параметр на бэкенде (MyEventsQueryDto),
 *  без него запрос падает с 400 — раньше тут его не было вовсе, функция
 *  была фактически нерабочей (и нигде не вызывалась). */
export async function getTutorEvents(): Promise<TutorOwnEvent[]> {
  const res = await fetch(`${endpoints.eventsMy}?role=tutor&filter=events&per_page=50`, {
    headers: await authHeaders(),
  });
  const data = await handleResponse<{ data?: { id: string; title: string; start_at: string | null; cover_url: string | null }[] }>(res);
  return (data.data ?? []).map((e) => ({ id: e.id, title: e.title, start_at: e.start_at, cover_url: e.cover_url }));
}

/** POST /events — создать событие (если добавляем сразу занятие) */
export async function createTutorEvent(event: EventCreate): Promise<Event> {
  const res = await fetch(endpoints.events, {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(event),
  });
  return handleResponse<Event>(res);
}

/** POST /events — создать событие с полными данными (Название, Описание, Дата, Время, Стоимость, Участники, Обложка) */
export async function createTutorEventFull(event: EventCreateFull): Promise<Event> {
  const res = await fetch(endpoints.events, {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(event),
  });
  return handleResponse<Event>(res);
}

/** PATCH /events/{id} — обновить статус урока */
export async function updateTutorEvent(id: string, data: EventUpdate): Promise<Event> {
  const res = await fetch(`${endpoints.events}/${id}`, {
    method: 'PATCH',
    headers: await authHeaders(),
    body: JSON.stringify(data),
  });
  return handleResponse<Event>(res);
}

// --- Заявка на статью ---

export interface TutorArticlePitch {
  title: string;
  cover_url?: string;
  excerpt?: string;
  event_id?: string;
}

/** POST /tutor/articles — заявка наставника на статью (облегчённая форма:
 *  без текста, см. комментарий у CreateTutorArticleDto на бэкенде) — падает
 *  в админку со статусом "на модерации", админ дооформляет и публикует
 *  (см. admin/journal.tsx/journal-detail.tsx, бейдж "На модерации"). */
export async function createTutorArticle(pitch: TutorArticlePitch): Promise<void> {
  const res = await fetch(endpoints.tutorArticles, {
    method: 'POST',
    headers: await authHeaders(),
    body: JSON.stringify(pitch),
  });
  await handleResponse(res);
}

// --- Платежи ---

/** GET /tutor/payments — список платежей (сумма, дата, статус) */
export async function getTutorPayments(): Promise<Payment[]> {
  const res = await fetch(endpoints.tutorPayments, {
    headers: await authHeaders(),
  });
  const data = await handleResponse<Payment[] | { payments?: Payment[] }>(res);
  return Array.isArray(data) ? data : (data.payments ?? []);
}

/** GET /tutor/payments/summary — статистика (общий доход, за месяц) */
export async function getTutorPaymentsSummary(): Promise<PaymentsSummary> {
  const res = await fetch(endpoints.tutorPaymentsSummary, {
    headers: await authHeaders(),
  });
  return handleResponse<PaymentsSummary>(res);
}

/** GET /tutor/payouts/balance — доступный баланс для вывода */
export async function getTutorPayoutsBalance(): Promise<PayoutBalance> {
  const res = await fetch(endpoints.tutorPayoutsBalance, {
    headers: await authHeaders(),
  });
  const body = await handleResponse<{ success?: boolean; data?: PayoutBalance } & PayoutBalance>(res);
  // Unwrap { success, data: { earned, pendingPayout, available } } envelope
  const d = body?.data ?? body;
  return {
    earned: d?.earned ?? 0,
    pendingPayout: d?.pendingPayout ?? 0,
    available: d?.available ?? 0,
    currency: d?.currency,
  };
}

/** GET /tutor/payouts — история выплат (статус обновляется асинхронно через вебхук) */
export async function getTutorPayouts(): Promise<Payout[]> {
  const res = await fetch(endpoints.tutorPayouts, {
    headers: await authHeaders(),
  });
  const data = await handleResponse<Payout[] | { payouts?: Payout[]; data?: Payout[] }>(res);
  return Array.isArray(data) ? data : (data.payouts ?? data.data ?? []);
}

// ─── Публичные эндпоинты (для студентов) ────────────────────────────────────

export interface PublicTutor {
  mentorSlug?: string;
  id: string;
  fullName: string;
  bio?: string;
  shortBio?: string;
  short_bio?: string;
  avatarUrl?: string;
  hourlyRate?: number | string;
  hourly_rate?: number | string;
  pricePerHour?: number | string;
  nextAvailableSlot?: { date: string; time: string } | null;
  roles: string[];
  /** Telegram handle (e.g. "@username" or "username") */
  telegram?: string;
  telegramUsername?: string;
  telegram_username?: string;
  /** Whether the mentor has been verified by admins */
  isVerified?: boolean;
  /** Рубрикатор — тема специализации (см. constants/topics.ts) */
  specialization?: string;
  /** Хэштеги (без "#") — задаются в админке, показываются рядом с именем. */
  tags?: string[];
}

/**
 * Нормализует URL картинки: если путь относительный — добавляет API_BASE.
 */
function resolveUrl(url: string | undefined | null): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return `${API_BASE}${url}`;
}

/** Публичный наставник (только имя, аватар, bio) — из /api/users/tutors */
export interface PublicTutorBasic {
  mentorSlug?: string;
  id: string;
  fullName: string;
  avatarUrl?: string;
  bio?: string;
  shortBio?: string;
  specialization?: string;
  tags?: string[];
}

/**
 * GET /api/users/tutors — публичный список наставников (без контактных данных).
 * Не требует авторизации.
 */
export async function getPublicTutors(): Promise<PublicTutorBasic[]> {
  try {
    const res = await fetch(endpoints.tutors);
    if (!res.ok) return [];
    const payload = await res.json().catch(() => null);
    if (!payload) return [];
    const raw = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.data) ? payload.data
      : Array.isArray(payload?.items) ? payload.items
      : [];
    return (raw as Record<string, any>[]).map((u) => ({
      id: String(u.id ?? ''),
      mentorSlug: u.mentorSlug ?? u.mentor_slug,
      fullName: String(u.fullName ?? u.full_name ?? u.name ?? ''),
      avatarUrl: resolveUrl(u.avatarUrl ?? u.avatar_url) ?? undefined,
      bio: (u.bio ?? undefined) as string | undefined,
      shortBio: (u.shortBio ?? u.short_bio ?? u.roleLabel ?? u.role_label ?? u.specialty ?? undefined) as string | undefined,
      specialization: (u.specialization ?? undefined) as string | undefined,
      tags: Array.isArray(u.tags) ? (u.tags as string[]) : undefined,
    }));
  } catch {
    return [];
  }
}

/**
 * GET /api/users/tutors — публичный список наставников.
 * Если доступен токен — отправляем его (эндпоинт может требовать auth).
 */
export async function getPublicTutorList(): Promise<PublicTutor[]> {
  const token = await getAuthToken().catch(() => null);
  const headers: HeadersInit = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const res = await fetch(endpoints.tutors, { headers, cache: 'no-store' });
  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const payload = isJson ? await res.json() : await res.text();

  if (!res.ok) {
    // Unauthenticated or forbidden — return empty list rather than throwing
    if (res.status === 401 || res.status === 403) return [];
    const msg =
      typeof payload === 'string'
        ? payload
        : (payload as { message?: string })?.message ??
          (payload as { error?: string })?.error ??
          'Не удалось загрузить наставников';
    throw new Error(msg);
  }

  const raw = Array.isArray(payload) ? payload : (payload as { data?: unknown })?.data;
  const list = Array.isArray(raw) ? raw : [];
  return (list as Record<string, any>[])
    .map((u) => ({
      ...u,
      fullName: u.fullName ?? u.full_name ?? '',
      avatarUrl: resolveUrl(u.avatarUrl ?? u.avatar_url),
      shortBio: u.shortBio ?? u.short_bio ?? u.roleLabel ?? u.role_label ?? u.specialty ?? undefined,
      hourlyRate: u.hourlyRate ?? u.hourly_rate ?? u.pricePerHour ?? undefined,
      telegram: u.telegram ?? u.telegramUsername ?? u.telegram_username ?? undefined,
      isVerified: u.isVerified ?? u.is_verified ?? u.verified ?? undefined,
    } as PublicTutor));
}

/** Слот тьютора, видимый студенту: GET /api/student/tutors/:tutorId/slots */
export interface StudentSlot {
  id: string;
  date: string;  // YYYY-MM-DD
  time: string;  // HH:mm
  price?: number;
  status: SlotStatus;
}

/**
 * GET /api/student/tutors/:tutorId/slots — свободные будущие слоты тьютора.
 * Доступен ученикам и наставникам. Возвращает только слоты со статусом free/available.
 */
export async function getStudentTutorSlots(tutorId: string): Promise<StudentSlot[]> {
  const url = `${endpoints.studentTutorSlotsBase}/${tutorId}/slots`;
  const res = await authedFetch(url);
  if (res.status === 403) throw new Error('Расписание недоступно для этого аккаунта. Попробуйте войти снова.');
  if (!res.ok) throw new Error('Не удалось загрузить расписание. Попробуйте ещё раз позже.');
  const data = await handleResponse<StudentSlot[] | Record<string, unknown>>(res);
  if (Array.isArray(data)) return data.map(toMoscowSlot);
  const obj = data as Record<string, unknown>;
  const list = obj.slots ?? obj.data ?? obj.items ?? obj.results ?? [];
  return Array.isArray(list) ? (list as StudentSlot[]).map(toMoscowSlot) : [];
}

export async function bookTutorSlot(slotId: string) {
  const res = await authedFetch(endpoints.studentBookings, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slotId }),
  });
  const data = await res.json().catch(() => null);
  if (res.status === 409) throw new Error('Слот уже занят. Выберите другое время.');
  if (res.status === 403) throw new Error(data?.message === 'Этот наставник ещё не прошёл верификацию'
    ? data.message : 'Запись на консультацию недоступна для этого аккаунта.');
  if (data?.message === 'You cannot book your own slot') throw new Error('Нельзя записаться на свою консультацию.');
  if (!res.ok) throw new Error('Не удалось забронировать слот. Обновите расписание и попробуйте ещё раз.');
  const info = data?.paymentInfo;
  const status = info?.payment_status;
  if (status === 'success' || status === 'not_required') return { status: 'confirmed' } as const;
  if (['failed', 'canceled', 'cancelled'].includes(status)) {
    throw new Error(info.error_message || 'Оплата отклонена. Попробуйте другой способ оплаты.');
  }
  if (info?.confirmation_url) return { status: 'redirect', url: String(info.confirmation_url), id: info.payment_id } as const;
  return { status: 'pending', id: info?.payment_id } as const;
}

type SlotPaymentResult = { status: 'success' | 'pending' } | { status: 'failed'; message: string };

export async function checkSlotPayment(id: string, resume = false): Promise<SlotPaymentResult> {
  const res = await authedFetch(`${endpoints.studentPayments}/${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error('Не удалось проверить оплату');
  const { data } = await res.json();
  const status = data?.status;
  if (resume && status === 'processing' && data.confirmation_url) {
    window.location.assign(data.confirmation_url);
  }
  if (status === 'success' || status === 'paid') return { status: 'success' };
  if (['failed', 'canceled', 'refunded'].includes(status)) {
    return { status: 'failed', message: data.errorMessage || 'Оплата не прошла. Выберите время встречи и попробуйте ещё раз.' };
  }
  return { status: 'pending' };
}
