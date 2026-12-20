import { useTutorCommissionRate } from '@/hooks/use-tutor-commission-rate';
import { commissionEstimate } from '@/lib/commission-estimate';
import { accountEventPath, EVENT_PUBLICATION_LABELS, type EventPublication } from '@/lib/event-publication';
import { authedFetch } from '@/lib/authed-fetch';
import { withAuthRedirect } from '@/lib/creator-entry';
import { EVENT_DESCRIPTION_MAX_CHARS, EVENT_TITLE_MAX_CHARS } from '@/lib/event-limits';
import { publicMediaUrl } from '@/lib/public-media';
import { AdminTagsInput, useEventTags } from '@/components/admin/tags-input';
import { RECOMMENDATION_GAP } from '@/lib/recommendation-spacing';
import { eventFilterPath, eventFormatLabel, EVENT_FORMATS } from '@/lib/event-filters';
import { parseInlineMarkdown } from '@/lib/markdown-inline';
import { publicId } from '@/lib/public-paths';
import { eventPath, mentorPath } from '@/lib/public-paths';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Head from 'expo-router/head';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { SiteFooter } from '@/components/web/site-footer';
import { SiteShell, useIsMobileWeb } from '@/components/web/site-shell';
import { API_BASE, endpoints } from '@/constants/env';
import { updateEvent, uploadEventImage, type EventPatchBody } from '@/lib/api/events';
import { getPaymentMethods, type PaymentMethod } from '@/lib/api/student-payments';
import { getPublicTutorList, getPublicTutors } from '@/lib/api/tutor';
import { getAuthToken, getUserProfile } from '@/lib/auth';
import { isRegisteredOnEventItem, parseFeedItems, unwrapApiData } from '@/lib/event-feed';
import { fixHangingPrepositions, formatEventTitle } from '@/lib/typography';

// "Окей, что ещё" внизу страницы события — та же сетка-тройка (403/365/340),
// что у похожих статей на /journal/[slug] (см. RELATED_ASPECTS там).
const RELATED_ASPECTS: [number, number, number] = [403 / 285, 365 / 211, 340 / 232];
const RELATED_GRID_COLUMNS: [string, string, string] = ['1', '3', '5'];
const RELATED_EVENTS_COUNT = 3;

type RelatedEventItem = { format: string; slug?: string; id: string; title: string; coverUrl: string | null; datetimeStart: string | null };

const PLACEHOLDER_AVATAR = require('@/assets/images/avatar.png');

function resolveUrl(url: unknown): string | null {
  if (!url || typeof url !== 'string') return null;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return `${API_BASE}${url}`;
}

type EventDetail = {
  category?: string | null;
  publication?: EventPublication;
  moderationComment?: string;
  isPublic: boolean;
  isOwner: boolean;
  canJoin: boolean;
  registeredCount: number;
  durationMinutes: number;
  slug?: string;
  meta_title?: string | null;
  meta_description?: string | null;
  og_image?: string | null;
  og_title?: string | null;
  og_description?: string | null;
  canonical_url?: string | null;
  noindex?: boolean;
  nofollow?: boolean;
  published_at?: string;
  updated_at?: string;
  excerpt?: string | null;
  cover_alt?: string | null;
  id: string;
  title: string;
  description?: string;
  datetimeStart?: string;
  price?: number;
  coverUrl?: string | null;
  format?: string;
  mentor?: { mentorSlug?: string; id: string; name: string; avatarUrl?: string | null; bio?: string; shortBio?: string };
  isRegistered?: boolean;
  maxParticipants?: number;
  hasPaidRegistrations?: boolean;
  tags?: string[];
};

// Одна подпись для самого события и карточек рекомендаций.
function resolveFormat(raw: Record<string, unknown>): string | undefined {
  return eventFormatLabel(raw.category as string) ?? eventFormatLabel(raw.format as string) ?? eventFormatLabel(raw.type as string);
}

function normalizeEvent(raw: Record<string, unknown>): EventDetail {
  const r = (unwrapApiData<Record<string, unknown>>(raw) ?? raw) as Record<string, unknown>;
  const datetimeStart = (r.datetimeStart ?? r.datetime_start ?? r.startAt ?? r.start_at) as string | undefined;
  const price = typeof r.price === 'number' ? r.price : typeof r.price === 'string' ? parseFloat(r.price as string) : undefined;
  const mentorRaw = (r.mentor ?? r.teacher ?? r.tutor) as Record<string, unknown> | undefined;
  const mentor = mentorRaw ? {
    mentorSlug: mentorRaw.mentorSlug as string | undefined,
    id: String(mentorRaw.id ?? mentorRaw.userId ?? mentorRaw.user_id ?? ''),
    name: String(mentorRaw.name ?? mentorRaw.fullName ?? mentorRaw.full_name ?? ''),
    avatarUrl: resolveUrl(mentorRaw.avatarUrl ?? mentorRaw.avatar_url ?? mentorRaw.avatar ?? mentorRaw.photo),
    bio: (mentorRaw.bio ?? mentorRaw.description ?? '') as string,
    shortBio: (mentorRaw.shortBio ?? mentorRaw.short_bio ?? '') as string,
  } : undefined;
  const cupRaw = (r.currentUserParticipation ?? r.current_user_participation) as Record<string, unknown> | undefined;
  const cupStatus = (cupRaw?.status as string | undefined)?.toLowerCase();
  const cupPayment = cupRaw?.payment_status ?? cupRaw?.paymentStatus;
  const registeredFromCup = cupStatus ? ['registered', 'confirmed', 'active', 'paid', 'attended', 'completed'].includes(cupStatus) : false;

  const maxParticipantsRaw = r.maxParticipants ?? r.max_participants;
  const maxParticipants = typeof maxParticipantsRaw === 'number' ? maxParticipantsRaw : typeof maxParticipantsRaw === 'string' ? parseInt(maxParticipantsRaw, 10) : undefined;
  const hasPaidRegistrations = Boolean(r.hasPaidRegistrations ?? r.has_paid_registrations);

  return {
    id: String(r.id ?? ''),
    publication: r.publication as EventPublication | undefined,
    moderationComment: r.admin_moderation_comment as string | undefined,
    isPublic: r.is_public !== false,
    isOwner: r.is_owner === true,
    canJoin: r.can_join === true,
    registeredCount: Number(r.registered_count ?? 0),
    durationMinutes: Number(r.duration_minutes) || 60,
    slug: typeof r.slug === 'string' ? r.slug : undefined,
    title: String(r.title ?? ''),
    meta_title: r.meta_title as string, meta_description: r.meta_description as string,
    og_image: resolveUrl(r.og_image), og_title: r.og_title as string, og_description: r.og_description as string,
    canonical_url: r.canonical_url as string, noindex: !!r.noindex, nofollow: !!r.nofollow,
    published_at: r.published_at as string, updated_at: r.updated_at as string, cover_alt: r.cover_alt as string,
    description: (r.description as string) ?? undefined,
    datetimeStart,
    price,
    coverUrl: resolveUrl(r.coverUrl ?? r.cover_url ?? r.imageUrl ?? r.image_url ?? r.cover),
    category: (r.category as string) ?? null,
    format: resolveFormat(r),
    mentor,
    isRegistered: !['pending', 'failed', 'refunded'].includes(String(cupPayment)) && (isRegisteredOnEventItem(r) || registeredFromCup),
    maxParticipants: Number.isFinite(maxParticipants) ? maxParticipants : undefined,
    hasPaidRegistrations,
    tags: Array.isArray(r.tags) ? (r.tags as string[]) : undefined,
  };
}

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

// На карточках "Окей, что ещё" — только дата, без времени (как на /events).
function formatEventDate(iso?: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return `${d.getDate()} ${MONTHS_GEN[d.getMonth()]}`;
  } catch {
    return '';
  }
}

function formatDatetime(iso?: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const day = d.getDate();
    const month = MONTHS_GEN[d.getMonth()];
    const hh = d.getHours();
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${day} ${month} ${hh}:${mm}`;
  } catch {
    return iso ?? '';
  }
}

function formatPrice(price?: number): string {
  if (!price) return 'Бесплатно';
  return `${price.toLocaleString('ru-RU')} Р`;
}

function formatEditDate(d: Date): string {
  return `${d.getDate()} ${MONTHS_GEN[d.getMonth()]}`;
}

function stripLeadingZeroTime(t: string): string {
  const m = t.match(/^0?(\d{1,2}):(\d{2})/);
  if (!m) return t;
  return `${m[1]}:${m[2]}`;
}

/**
 * Веб-версия страницы события. Регистрация на платное событие реализована по
 * той же схеме, что и в нативном app/(tabs)/events/[id].tsx (POST /register,
 * редирект на confirmation_url при payment_required) — но без модалки выбора
 * карты, прогресс-бара ожидания оплаты и авто-отмены зависших платежей: эта
 * логика продублирована из нативного экрана, а не вынесена в общий хук,
 * чтобы не рисковать регрессией в уже работающей нативной оплате.
 */
export default function EventDetailScreenWeb({ accountEventId }: { accountEventId?: string } = {}) {
  const router = useRouter();
  const isMobile = useIsMobileWeb();
  const { id: routeId, payment } = useLocalSearchParams<{ id: string; payment?: string }>();
  const identifier = accountEventId ?? publicId(routeId);
  const [revision, setRevision] = useState(0);
  const [actionBusy, setActionBusy] = useState(false);
  const [event, setEvent] = useState<EventDetail | null>(null);
  const id = event?.id || identifier;
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [isRegistering, setIsRegistering] = useState(false);
  const [registerError, setRegisterError] = useState('');
  const [shareCopied, setShareCopied] = useState(false);
  const [cancelStep, setCancelStep] = useState<'none' | 'confirm' | 'success'>('none');
  const [isCancelling, setIsCancelling] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [deleteStep, setDeleteStep] = useState<'none' | 'confirm'>('none');
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const [recentEvents, setRecentEvents] = useState<RelatedEventItem[]>([]);

  const [editOpen, setEditOpen] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState<string | null>(null);
  const eventTags = useEventTags();
  const [editDescription, setEditDescription] = useState('');
  const [editDate, setEditDate] = useState<Date | null>(null);
  const [editTimeStr, setEditTimeStr] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editMaxParticipants, setEditMaxParticipants] = useState('');
  const [editCoverUri, setEditCoverUri] = useState<string | null>(null);
  const [editExistingCoverUrl, setEditExistingCoverUrl] = useState<string | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editStatus, setEditStatus] = useState<string | null>(null);
  // Автовысота вместо скролла внутри поля — весь текст (в т.ч. с переносом
  // строк на мобильных) должен быть виден целиком, без внутреннего скроллбара.
  const [editTitleHeight, setEditTitleHeight] = useState(24);
  const [editDescriptionHeight, setEditDescriptionHeight] = useState(60);
  const editFileRef = useRef<HTMLInputElement>(null);
  const editDateRef = useRef<any>(null);
  const editTimeRef = useRef<any>(null);

  useEffect(() => {
    let active = true;
    getUserProfile().then((profile) => { if (active && profile?.id) setCurrentUserId(profile.id); }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        setLoading(true);
        setError('');
        const token = await getAuthToken();
        if (!active) return;
        if (accountEventId && !token) {
          router.replace(withAuthRedirect('/login', accountEventPath(accountEventId)) as any);
          return;
        }
        const path = `${endpoints.events}/${accountEventId ? 'my/' : ''}${encodeURIComponent(identifier)}`;
        const res = token ? await authedFetch(path) : await fetch(path);
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          if (active) setError(body?.message ?? body?.error ?? `Не удалось загрузить событие (${res.status})`);
          return;
        }
        const data = await res.json();
        const normalized = normalizeEvent(data);
        if (active) {
          setEvent(normalized);
          if (!accountEventId && normalized.isPublic && normalized.slug && routeId !== normalized.slug) router.replace((eventPath(normalized) + (payment === 'callback' ? '?payment=callback' : '')) as any);
        }

        // API события отдаёт для наставника только bio (полный текст) и не
        // отдаёт shortBio (короткую подпись-роль вроде "Куратор, исследователь
        // культуры") — подтягиваем её из общего публичного списка наставников
        // (там это поле есть, см. explore/[id].web.tsx — тот же приём).
        if (normalized.mentor && (!normalized.mentor.shortBio || !normalized.mentor.mentorSlug)) {
          try {
            const [authList, publicList] = await Promise.all([getPublicTutorList(), getPublicTutors()]);
            const tutor = authList.find((t) => t.id === normalized.mentor!.id) ?? publicList.find((t) => t.id === normalized.mentor!.id);
            const shortBio = (tutor as any)?.shortBio ?? (tutor as any)?.short_bio;
            if (active && tutor) {
              setEvent((prev) => prev && prev.mentor ? { ...prev, mentor: { ...prev.mentor, shortBio: shortBio || prev.mentor.shortBio, mentorSlug: tutor.mentorSlug } } : prev);
            }
          } catch { /* блок наставника остаётся без короткой подписи */ }
        }
      } catch (e: any) {
        if (active) setError(e?.message ?? 'Не удалось загрузить событие');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [identifier, accountEventId, revision, routeId, router, payment]);

  // "Окей, что ещё" — 3 последних события (по ленте, из неё же берутся
  // карточки на /events), кроме текущего.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch(`${endpoints.eventsFeed}?page=1&per_page=${RELATED_EVENTS_COUNT + 1}`);
        if (!res.ok) return;
        const data = await res.json();
        const raw = parseFeedItems(data) as Record<string, unknown>[];
        if (!active) return;
        setRecentEvents(
          raw
            .filter((r) => String(r.id ?? '') !== id)
            .slice(0, RELATED_EVENTS_COUNT)
            .map((r) => ({
              id: String(r.id ?? ''),
              slug: typeof r.slug === 'string' ? r.slug : undefined,
              format: resolveFormat(r) ?? 'Событие',
              title: String(r.title ?? ''),
              coverUrl: resolveUrl(r.coverUrl ?? r.cover_url ?? r.imageUrl ?? r.image_url ?? r.cover),
              datetimeStart: (r.datetimeStart ?? r.datetime_start ?? r.startAt ?? r.start_at) as string | undefined ?? null,
            })),
        );
      } catch { /* тихо — просто не показываем секцию */ }
    })();
    return () => { active = false; };
  }, [id]);

  const paymentEventId = event?.id;
  useEffect(() => {
    if (payment !== 'callback' || !paymentEventId) return;
    let active = true;
    void (async () => {
      try {
        const token = await getAuthToken();
        if (!token) return;
        const response = await fetch(`${endpoints.studentPayments}/event/${paymentEventId}/status`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) throw new Error('Не удалось проверить оплату события.');
        const result = await response.json();
        if (!active) return;
        if (result.paymentStatus === 'paid') {
          setEvent(previous => previous ? { ...previous, isRegistered: true } : previous);
        } else {
          setRegisterError(result.paymentError ?? 'Оплата ещё не подтверждена. Обновите страницу через минуту.');
        }
      } catch {
        if (active) setRegisterError('Не удалось проверить оплату события. Попробуйте позже.');
      }
    })();
    return () => { active = false; };
  }, [payment, paymentEventId]);

  async function handleRegister(useNewCard = false) {
    if (!event || isRegistering || !event.isPublic) return;
    setIsRegistering(true);
    setRegisterError('');
    try {
      const [token, cards] = await Promise.all([getAuthToken(), useNewCard ? Promise.resolve([] as PaymentMethod[]) : getPaymentMethods().catch(() => [] as PaymentMethod[])]);
      if (!token) { router.push(`/login?redirect=${encodeURIComponent(eventPath(event))}` as any); return; }

      const defaultCard = cards.find((c) => c.isDefault) ?? cards[0] ?? null;
      const body: Record<string, unknown> = {};
      if (useNewCard) body.payment_method_id = 'new-card';
      else if (defaultCard) body.payment_method_id = defaultCard.id;

      const res = await fetch(`${endpoints.events}/${event.id}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        throw new Error(data?.message ?? `Ошибка регистрации (${res.status})`);
      }

      if (!data?.payment_required) {
        setEvent((prev) => prev ? { ...prev, isRegistered: true } : prev);
        return;
      }

      const confirmUrl: string | null = data?.confirmation_url ?? data?.confirmationUrl ?? data?.redirect_url ?? null;
      if (confirmUrl) {
        const w = (globalThis as any).window;
        if (w) w.location.href = confirmUrl;
        return;
      }
      throw new Error(data?.payment_error ?? data?.message ?? 'Не получена ссылка для оплаты');
    } catch (e: any) {
      setRegisterError(e?.message ?? 'Не удалось зарегистрироваться');
    } finally {
      setIsRegistering(false);
    }
  }

  async function handleCancelRegistration() {
    if (!event || isCancelling) return;
    setIsCancelling(true);
    setCancelError('');
    try {
      const token = await getAuthToken();
      if (!token) { router.push(`/login?redirect=${encodeURIComponent(eventPath(event))}` as any); return; }
      const headers = { Authorization: `Bearer ${token}` };

      let res = await fetch(`${endpoints.events}/${event.id}/registration`, { method: 'DELETE', headers });
      if (res.status === 404 || res.status === 405) {
        res = await fetch(`${endpoints.events}/${event.id}/unregister`, { method: 'POST', headers });
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.message ?? `Не удалось отменить запись (${res.status})`);
      }

      setEvent((prev) => (prev ? { ...prev, isRegistered: false } : prev));
      setCancelStep('success');
    } catch (e: any) {
      setCancelError(e?.message ?? 'Не удалось отменить запись');
    } finally {
      setIsCancelling(false);
    }
  }

  async function handleShare() {
    const w = (globalThis as any).window;
    if (w && event?.isPublic) await Clipboard.setStringAsync(new URL(eventPath(event), w.location.origin).href);
    setShareCopied(true);
    setTimeout(() => setShareCopied(false), 2000);
  }

  async function handleDeleteEvent() {
    if (!event || isDeleting) return;
    setIsDeleting(true);
    setDeleteError('');
    try {
      const token = await getAuthToken();
      if (!token) { router.push(`/login?redirect=${encodeURIComponent(eventPath(event))}` as any); return; }
      const res = await fetch(`${endpoints.events}/${event.id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok && res.status !== 404) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.message ?? `Не удалось отменить событие (${res.status})`);
      }
      router.replace('/(tabs)/myevents' as any);
    } catch (e: any) {
      setDeleteError(e?.message ?? 'Не удалось отменить событие');
    } finally {
      setIsDeleting(false);
    }
  }

  function openEditModal() {
    if (!event) return;
    setEditTitle(event.title ?? '');
    setEditCategory(event.category ?? null);
    eventTags.reset(event.tags ?? []);
    setEditDescription(event.description ?? '');
    const dtStart = event.datetimeStart ? new Date(event.datetimeStart) : null;
    setEditDate(dtStart);
    setEditTimeStr(dtStart ? `${String(dtStart.getHours()).padStart(2, '0')}:${String(dtStart.getMinutes()).padStart(2, '0')}` : '');
    setEditPrice(event.price != null ? String(event.price) : '');
    setEditMaxParticipants(event.maxParticipants != null ? String(event.maxParticipants) : '');
    setEditCoverUri(null);
    setEditExistingCoverUrl(event.coverUrl ?? null);
    setEditStatus(null);
    setEditTitleHeight(24);
    setEditDescriptionHeight(60);
    setEditOpen(true);
  }

  function pickEditCover() {
    editFileRef.current?.click();
  }

  async function onEditCoverFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const dataUri = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
    setEditCoverUri(dataUri);
    e.target.value = '';
  }

  async function handleSaveEdit() {
    if (!event || isSavingEdit) return;
    setEditStatus(null);
    if (!event.hasPaidRegistrations && !editTitle.trim()) { setEditStatus('Введите название'); return; }

    const patch: EventPatchBody = {};
    if (editCategory !== (event.category ?? null)) patch.category = editCategory;
    const tags = eventTags.values;
    if (JSON.stringify(tags) !== JSON.stringify(event.tags ?? [])) patch.tags = tags;
    if (!event.hasPaidRegistrations) {
      if (editTitle.trim()) patch.title = editTitle.trim();
      if (editDescription.trim()) patch.description = editDescription.trim();
      const price = Number(editPrice.trim().replace(',', '.'));
      const capacity = Number(editMaxParticipants.trim());
      if (!Number.isFinite(price) || price < 0) { setEditStatus('Стоимость должна быть не меньше 0 ₽'); return; }
      if (editMaxParticipants && (!Number.isInteger(capacity) || capacity < 1 || capacity > 100)) {
        setEditStatus('Введите целое число участников от 1 до 100');
        return;
      }
      if (price !== event.price) patch.price = price;
      if (editMaxParticipants && capacity !== event.maxParticipants) patch.max_participants = capacity;
      if (editDate && editTimeStr) {
        const m = editTimeStr.trim().match(/^(\d{1,2}):(\d{2})/);
        if (!m) { setEditStatus('Неверный формат времени'); return; }
        const h = parseInt(m[1], 10);
        const min = parseInt(m[2], 10);
        if (h < 0 || h > 23 || min < 0 || min > 59) { setEditStatus('Неверный формат времени'); return; }
        const start = new Date(editDate.getFullYear(), editDate.getMonth(), editDate.getDate(), h, min, 0);
        if (start.getTime() !== new Date(event.datetimeStart ?? '').getTime()) {
          if (start.getTime() <= Date.now()) { setEditStatus('Выберите будущую дату'); return; }
          patch.datetime_start = start.toISOString();
          patch.datetime_end = new Date(start.getTime() + event.durationMinutes * 60_000).toISOString();
        }
      }
    }

    setIsSavingEdit(true);

    if (editCoverUri) {
      try {
        setEditStatus('Загрузка обложки...');
        patch.coverUrl = await uploadEventImage(editCoverUri);
      } catch (uploadErr: any) {
        setEditStatus(uploadErr?.message ?? 'Не удалось загрузить обложку');
        setIsSavingEdit(false);
        return;
      }
    }

    if (Object.keys(patch).length === 0) {
      setEditStatus('Нет изменений для сохранения');
      setIsSavingEdit(false);
      return;
    }

    try {
      setEditStatus('Сохранение...');
      const saved = await updateEvent(event.id, patch);
      setEvent((prev) => prev ? {
        ...prev,
        title: patch.title ?? prev.title,
        category: saved.category !== undefined ? saved.category : patch.category !== undefined ? patch.category : prev.category,
        format: saved.category !== undefined ? eventFormatLabel(saved.category) : patch.category !== undefined ? eventFormatLabel(patch.category) : prev.format,
        tags: saved.tags ?? patch.tags ?? prev.tags,
        description: patch.description ?? prev.description,
        price: patch.price ?? prev.price,
        maxParticipants: editMaxParticipants ? (Math.max(1, parseInt(editMaxParticipants, 10) || 30)) : prev.maxParticipants,
        datetimeStart: patch.datetime_start ?? prev.datetimeStart,
        coverUrl: patch.coverUrl ?? prev.coverUrl,
      } : prev);
      setEditOpen(false);
    } catch (e: any) {
      setEditStatus(e?.message ?? 'Не удалось сохранить изменения');
    } finally {
      setIsSavingEdit(false);
    }
  }

  const isOwnEvent = event?.isOwner || (currentUserId != null && event?.mentor?.id === currentUserId);
  const commissionRate = useTutorCommissionRate(isOwnEvent && editOpen);
  // Прошедшее событие нельзя ни редактировать/отменить (организатор), ни
  // отменить запись на него (участник) — действие уже неактуально.
  const isPastEvent = !!event?.datetimeStart && new Date(event.datetimeStart).getTime() < Date.now();

  async function manageEvent(action: 'submit-review' | 'withdraw-review' | 'copy' | 'join') {
    if (!event || actionBusy) return;
    setActionBusy(true);
    setRegisterError('');
    try {
      const res = await authedFetch(`${endpoints.events}/${event.id}/${action}`, {
        method: action === 'join' ? 'GET' : 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'Не удалось выполнить действие');
      if (action === 'join') {
        if (typeof data.join_url !== 'string' || !/^https?:\/\//.test(data.join_url)) throw new Error('Ссылка для подключения недоступна');
        window.location.assign(data.join_url);
      } else if (action === 'copy') {
        router.replace(accountEventPath(data.id) as any);
      } else {
        setRevision(value => value + 1);
      }
    } catch (error) {
      setRegisterError(error instanceof Error ? error.message : 'Не удалось выполнить действие');
    } finally {
      setActionBusy(false);
    }
  }

  const publication = event?.publication;
  function ownerActions(mobile: boolean) {
    const actionStyle = mobile ? styles.chipButtonText : styles.actionLink;
    const editAllowed = publication !== 'cancelled' && (!isPastEvent || publication === 'draft' || publication === 'rejected');
    return (
      <>
        {editAllowed ? <Pressable style={mobile ? styles.chipButton : undefined} onPress={openEditModal}>
          <Text style={actionStyle}>{publication === 'draft' ? 'Продолжить редактирование' : 'Редактировать событие'}</Text>
        </Pressable> : null}
        {publication === 'pending' ? <Pressable onPress={() => manageEvent('withdraw-review')} disabled={actionBusy}>
          <Text style={actionStyle}>Отозвать заявку</Text>
        </Pressable> : null}
        {publication === 'rejected' || publication === 'draft' ? <Pressable onPress={() => manageEvent('submit-review')} disabled={actionBusy}>
          <Text style={actionStyle}>Отправить на модерацию</Text>
        </Pressable> : null}
        {editAllowed && publication !== 'pending' && publication !== 'draft' && publication !== 'rejected' ? <Pressable style={mobile ? styles.chipButton : undefined} onPress={() => setDeleteStep('confirm')}>
          <Text style={actionStyle}>Отменить событие</Text>
        </Pressable> : null}
        {publication === 'cancelled' ? <Pressable onPress={() => manageEvent('copy')} disabled={actionBusy}>
          <Text style={actionStyle}>Создать копию</Text>
        </Pressable> : null}
        {event?.canJoin && (event.isPublic || event.registeredCount > 0) && publication !== 'cancelled' ? <Pressable onPress={() => manageEvent('join')} disabled={actionBusy}>
          <Text style={actionStyle}>Открыть видео</Text>
        </Pressable> : null}
      </>
    );
  }

  const metadataRow = event ? (
    <View style={styles.eventMetaRow}>
      <View style={styles.eventMetaGroup}>
        <Text style={styles.eventFormatText}>{formatDatetime(event.datetimeStart)}</Text>
        <Text style={styles.eventFormatText}>{formatPrice(event.price)}</Text>
        {publication ? <Text style={styles.eventFormatText}>{EVENT_PUBLICATION_LABELS[publication]}</Text> : null}
      </View>
      {event.format ? (
        <Pressable {...({ href: eventFilterPath('format', event.format), dataSet: { textLink: 'true' } } as any)}>
          <Text style={styles.eventFormatText}>{event.format}</Text>
        </Pressable>
      ) : null}
      {event.tags?.length ? (
        <View style={[styles.eventMetaGroup, styles.eventTags]}>
          {event.tags.map(tag => (
            <Pressable key={tag} {...({ href: eventFilterPath('tag', tag), dataSet: { textLink: 'true' } } as any)}>
              <Text style={styles.eventFormatText}>#{tag}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  ) : null;

  // На мобильном — формат карточки как на /events (mobileRow/mobileThumb/
  // mobileInfo/mobileTitleText), по просьбе пользователя унифицировать с
  // /events. Названия стилей с префиксом related* — чтобы не конфликтовать
  // с mobileThumb и строки метаданных выше (те — для обложки самого события).
  function renderRelatedEventCard(item: RelatedEventItem, posInRow: 0 | 1 | 2) {
    if (isMobile) {
      return (
        <Pressable key={item.id} style={styles.relatedMobileRow} {...({ href: eventPath(item) } as any)} {...({ dataSet: { card: 'app/(tabs)/events/[id].web.tsx:renderRelatedEventCard' } } as any)}>
          {item.coverUrl ? <Image source={{ uri: item.coverUrl }} style={styles.relatedMobileThumb} resizeMode="cover" /> : <View style={styles.relatedMobileThumb} />}
          <View style={styles.relatedMobileInfo}>
            <View>
              <Text style={styles.relatedMobileCategory}>{item.format}</Text>
              <Text style={styles.relatedMobileTitleText}>{formatEventTitle(item.title)}</Text>
            </View>
            {item.datetimeStart ? <Text style={styles.mobileDate}>{formatEventDate(item.datetimeStart)}</Text> : null}
          </View>
        </Pressable>
      );
    }
    return (
      <Pressable key={item.id} style={{ gridColumn: RELATED_GRID_COLUMNS[posInRow] } as any} {...({ href: eventPath(item) } as any)}>
        {item.coverUrl ? (
          <Image source={{ uri: item.coverUrl }} style={[styles.relatedImage, { aspectRatio: RELATED_ASPECTS[posInRow] }]} resizeMode="cover" />
        ) : (
          <View style={[styles.relatedImage, { aspectRatio: RELATED_ASPECTS[posInRow] }]} />
        )}
        <Text style={styles.relatedCategory}>{item.format}</Text>
        <Text style={styles.relatedTitle}>{formatEventTitle(item.title)}</Text>
      </Pressable>
    );
  }

  const relatedBlock = recentEvents.length > 0 ? (
    <View style={[styles.relatedSection, isMobile && styles.relatedSectionMobile]}>
      <Text style={[styles.relatedSectionTitle, isMobile && styles.relatedSectionTitleMobile]}>Окей, что ещё</Text>
      <View style={[styles.relatedRow, isMobile && styles.relatedRowMobile]}>
        {recentEvents.map((e, i) => renderRelatedEventCard(e, (isMobile ? 0 : i) as 0 | 1 | 2))}
      </View>
    </View>
  ) : null;

  const mentorRow = event?.mentor ? (
    <Pressable style={styles.mentorRow} {...({ href: mentorPath(event.mentor!) } as any)}>
      <View style={styles.mentorInfo}>
        <View>
          <Text style={styles.mentorName}>{event.mentor.name}</Text>
          {event.mentor.shortBio ? <Text style={[styles.mentorBio, isMobile && styles.mentorBioMobile]}>{event.mentor.shortBio}</Text> : null}
        </View>
      </View>
      {/* Без data-mentor-avatar — чб-эффект только в сетке на /explore
          (см. комментарий у правила в app/+html.tsx), здесь фото
          наставника всегда цветное. */}
      <Image
        source={event.mentor.avatarUrl && !event.mentor.avatarUrl.startsWith('blob:') ? { uri: event.mentor.avatarUrl } : PLACEHOLDER_AVATAR}
        style={styles.mentorAvatar}
        resizeMode="cover"
      />
    </Pressable>
  ) : null;

  const canonical = event?.canonical_url || (event ? `https://platformaapp.ru${eventPath(event)}` : '');
  const metaTitle = event?.meta_title || event?.title || '';
  const metaDescription = (event?.meta_description || event?.description || '').slice(0, 160);
  const ogImage = publicMediaUrl(event?.og_image || event?.coverUrl, API_BASE || 'https://platformaapp.ru', { articlePreview: true });
  const ogTitle = event?.og_title || metaTitle;
  const ogDescription = event?.og_description || metaDescription;
  const headElement = event ? (
    <Head>
      <title>{metaTitle}</title>
      <meta name="description" content={metaDescription} />
      <meta name="robots" content={`${event.noindex ? 'noindex' : 'index'},${event.nofollow ? 'nofollow' : 'follow'}`} />
      <link rel="canonical" href={canonical} />
      <meta property="og:type" content="website" />
      <meta property="og:title" content={ogTitle} />
      <meta property="og:description" content={ogDescription} />
      <meta property="og:url" content={canonical} />
      {ogImage ? <meta property="og:image" content={ogImage} /> : null}
      <meta name="twitter:card" content={ogImage ? 'summary_large_image' : 'summary'} />
      <meta name="twitter:title" content={ogTitle} />
      <meta name="twitter:description" content={ogDescription} />
      {ogImage ? <meta name="twitter:image" content={ogImage} /> : null}
      <script type="application/ld+json">{JSON.stringify({
        '@context': 'https://schema.org', '@type': 'Event', name: event.title,
        description: event.description, startDate: event.datetimeStart, url: canonical,
        datePublished: event.published_at, dateModified: event.updated_at,
        ...(event.coverUrl ? { image: event.coverUrl } : {}),
        ...(event.mentor ? { organizer: { '@type': 'Person', name: event.mentor.name, description: event.mentor.bio, url: `https://platformaapp.ru${mentorPath(event.mentor)}` } } : {}),
      }).replace(/</g, '\\u003c')}</script>
    </Head>
  ) : null;

  return (
    <SiteShell>
      {accountEventId ? <Head><title>Событие · Мои записи · p(34)</title><meta name="robots" content="noindex,nofollow" /></Head> : headElement}
      <ScrollView contentContainerStyle={[styles.scrollContent, isMobile && styles.scrollContentMobile]}>
      <View style={[styles.pageContent, isMobile && styles.pageContentMobile]}>
        {loading ? (
          <View style={styles.centered}><ActivityIndicator size="large" color="#010101" /></View>
        ) : error || !event ? (
          <View style={styles.centered}><Text style={styles.errorText}>{error || 'Событие не найдено'}</Text></View>
        ) : isMobile ? (
          <View>
            <Text style={[styles.title, styles.titleMobile]}>{formatEventTitle(event.title)}</Text>
            {metadataRow}
            {event.moderationComment ? <Text style={styles.description}>{event.moderationComment}</Text> : null}
            {event.coverUrl ? <Image source={{ uri: event.coverUrl }} style={styles.mobileThumb} accessibilityLabel={event.cover_alt || event.title} resizeMode="cover" /> : null}

            {event.description ? <Text style={styles.description}>{parseInlineMarkdown(event.description)}</Text> : null}

            {registerError ? (
                <View>
                  <Text style={styles.errorText}>{registerError}</Text>
                  {event.price && event.price > 0 && !event.isRegistered && event.isPublic ? (
                    <Pressable onPress={() => void handleRegister(true)} disabled={isRegistering}>
                      <Text style={styles.errorText}>Оплатить другой картой</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

            {isOwnEvent ? (
              ownerActions(true)
            ) : (
              <>
                {event.isRegistered ? (
                  isPastEvent ? null : (
                    <Pressable style={styles.chipButton} onPress={() => setCancelStep('confirm')}>
                      <Text style={styles.chipButtonText}>Отменить запись</Text>
                    </Pressable>
                  )
                ) : (
                  <Pressable style={[styles.chipButton, isRegistering && styles.btnDisabled]} onPress={() => void handleRegister()} disabled={isRegistering || !event.isPublic}>
                    <Text style={styles.chipButtonText}>{isRegistering ? 'Регистрируем…' : 'Зарегистрироваться'}</Text>
                  </Pressable>
                )}
              </>
            )}

            {event.mentor ? (
              <View style={styles.mobileMentorBlock}>
                {mentorRow}
                <Pressable style={[styles.chipButton, styles.mentorProfileButtonMobile]} {...({ href: mentorPath(event.mentor!) } as any)}>
                  <Text style={styles.chipButtonText}>Перейти в профиль</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        ) : (
          <View style={styles.desktopLayout}>
            <View style={styles.leftCol}>
              <Text style={styles.title}>{formatEventTitle(event.title)}</Text>
              {metadataRow}
            {event.moderationComment ? <Text style={styles.description}>{event.moderationComment}</Text> : null}
              {event.description ? <Text style={styles.description}>{parseInlineMarkdown(event.description)}</Text> : null}

              {registerError ? (
                <View>
                  <Text style={styles.errorText}>{registerError}</Text>
                  {event.price && event.price > 0 && !event.isRegistered && event.isPublic ? (
                    <Pressable onPress={() => void handleRegister(true)} disabled={isRegistering}>
                      <Text style={styles.errorText}>Оплатить другой картой</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}

              <View style={styles.actionsRow}>
                {isOwnEvent ? (
                  ownerActions(false)
                ) : (
                  <>
                    {event.isRegistered ? (
                      isPastEvent ? null : (
                        <Pressable onPress={() => setCancelStep('confirm')}>
                          <Text style={styles.actionLink}>Отменить запись</Text>
                        </Pressable>
                      )
                    ) : (
                      <Pressable style={styles.actionLinkWrapper} onPress={() => void handleRegister()} disabled={isRegistering || !event.isPublic}>
                        <Text style={[styles.actionLink, isRegistering && styles.actionLinkDisabled]}>{isRegistering ? 'Регистрируем…' : 'Зарегистрироваться'}</Text>
                      </Pressable>
                    )}
                    <Pressable style={styles.actionLinkWrapper} onPress={handleShare} disabled={!event.isPublic}>
                      <Text style={styles.actionLink}>{shareCopied ? 'Ссылка скопирована' : 'Поделиться'}</Text>
                    </Pressable>
                  </>
                )}
              </View>
            </View>

            <View style={styles.rightCol}>
              {event.coverUrl ? <Image source={{ uri: event.coverUrl }} style={styles.cover} accessibilityLabel={event.cover_alt || event.title} resizeMode="cover" /> : null}
              {event.mentor ? <>
                {mentorRow}
                <Pressable style={styles.desktopMentorProfile} {...({ href: mentorPath(event.mentor!) } as any)}>
                  <Text style={styles.actionLink}>Перейти в профиль</Text>
                </Pressable>
              </> : null}
            </View>
          </View>
        )}

        {relatedBlock}
      </View>

        <SiteFooter />
      </ScrollView>

      <Modal transparent animationType="fade" visible={cancelStep !== 'none'} onRequestClose={() => setCancelStep('none')}>
        <View style={[styles.cancelOverlay, { pointerEvents: 'box-none' }]}>
          <View style={styles.cancelModalCard}>
            <Pressable style={styles.cancelCloseButton} onPress={() => setCancelStep('none')} hitSlop={8}>
              <Text style={styles.cancelCloseText}>✕</Text>
            </Pressable>
            {cancelStep === 'success' ? (
              <Text style={styles.cancelModalTitle}>Запись отменена</Text>
            ) : (
              <>
                <Text style={styles.cancelModalTitle}>Вы действительно хотите отменить запись?</Text>
                <Text style={styles.cancelModalText}>Отменить запись можно не позднее, чем за 24 часа до начала</Text>
                {cancelError ? <Text style={styles.errorText}>{cancelError}</Text> : null}
                <View style={styles.cancelModalActions}>
                  <Pressable onPress={() => setCancelStep('none')}>
                    <Text style={styles.cancelModalLeave}>Оставить</Text>
                  </Pressable>
                  <Pressable onPress={handleCancelRegistration} disabled={isCancelling}>
                    <Text style={[styles.cancelModalConfirm, isCancelling && styles.actionLinkDisabled]}>
                      {isCancelling ? 'Отменяем…' : 'Отменить запись'}
                    </Text>
                  </Pressable>
                </View>
              </>
            )}
          </View>
        </View>
      </Modal>

      <Modal transparent animationType="fade" visible={deleteStep !== 'none'} onRequestClose={() => setDeleteStep('none')}>
        <View style={[styles.cancelOverlay, { pointerEvents: 'box-none' }]}>
          <View style={styles.cancelModalCard}>
            <Pressable style={styles.cancelCloseButton} onPress={() => setDeleteStep('none')} hitSlop={8}>
              <Text style={styles.cancelCloseText}>✕</Text>
            </Pressable>
            <Text style={styles.cancelModalTitle}>Вы действительно хотите отменить событие?</Text>
            <Text style={styles.cancelModalText}>Участники получат уведомление. За оплаченные билеты будет оформлен полный возврат.</Text>
            {deleteError ? <Text style={styles.errorText}>{deleteError}</Text> : null}
            <View style={styles.cancelModalActions}>
              <Pressable onPress={() => setDeleteStep('none')}>
                <Text style={styles.cancelModalLeave}>Оставить</Text>
              </Pressable>
              <Pressable onPress={handleDeleteEvent} disabled={isDeleting}>
                <Text style={[styles.cancelModalConfirm, isDeleting && styles.actionLinkDisabled]}>
                  {isDeleting ? 'Отменяем…' : 'Отменить событие'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal transparent animationType="fade" visible={editOpen} onRequestClose={() => setEditOpen(false)}>
        <View style={[styles.editOverlay, { pointerEvents: 'box-none' }]}>
          <View style={styles.editModalCard}>
            <View style={styles.editHeaderRow}>
              <Text style={[styles.editTitle, isMobile && styles.editTitleMobile]}>Изменение события</Text>
              <Pressable onPress={() => setEditOpen(false)} hitSlop={8}>
                <Text style={styles.editCloseText}>✕</Text>
              </Pressable>
            </View>

            <ScrollView style={styles.editScroll} contentContainerStyle={styles.editScrollContent}>
              {event?.hasPaidRegistrations ? (
                <Text style={styles.editLockedNote}>Есть оплаченные регистрации — можно менять обложку, формат и теги</Text>
              ) : null}

              <View style={styles.editFieldWrap}>
                <Text style={styles.editFieldLabel}>Название</Text>
                <TextInput
                  value={editTitle}
                  onChangeText={setEditTitle}
                  style={[styles.editFieldInput, { height: editTitleHeight }]}
                  multiline
                  scrollEnabled={false}
                  maxLength={EVENT_TITLE_MAX_CHARS}
                  onContentSizeChange={(e) => setEditTitleHeight(Math.max(24, Math.ceil(e.nativeEvent.contentSize.height)))}
                  editable={!event?.hasPaidRegistrations}
                />
              </View>

              <View style={styles.editFieldWrap}>
                <Text style={styles.editFieldLabel}>Описание</Text>
                <TextInput
                  value={editDescription}
                  onChangeText={setEditDescription}
                  maxLength={EVENT_DESCRIPTION_MAX_CHARS}
                  style={[styles.editFieldInput, { height: editDescriptionHeight }]}
                  multiline
                  scrollEnabled={false}
                  onContentSizeChange={(e) => setEditDescriptionHeight(Math.max(60, Math.ceil(e.nativeEvent.contentSize.height)))}
                  editable={!event?.hasPaidRegistrations}
                />
              </View>

              <View style={styles.editFieldWrap}>
                <Text style={styles.editFieldLabel}>Дата</Text>
                <Pressable
                  style={styles.editFieldValueRow}
                  onPress={event?.hasPaidRegistrations ? undefined : () => { try { editDateRef.current?.showPicker?.(); } catch { editDateRef.current?.click?.(); } }}
                >
                  <Text style={styles.editFieldValue}>{editDate ? formatEditDate(editDate) : 'Дата'}</Text>
                  <input
                    ref={editDateRef}
                    type="date"
                    value={editDate ? `${editDate.getFullYear()}-${String(editDate.getMonth() + 1).padStart(2, '0')}-${String(editDate.getDate()).padStart(2, '0')}` : ''}
                    style={{ position: 'absolute', opacity: 0, width: '100%', height: '100%', top: 0, left: 0, cursor: 'pointer' } as any}
                    onChange={(e: any) => { const v = e.target.value; if (v) { const [y, mo, d] = v.split('-').map(Number); setEditDate(new Date(y, mo - 1, d)); } }}
                    disabled={event?.hasPaidRegistrations}
                  />
                </Pressable>
              </View>

              <View style={styles.editFieldWrap}>
                <Text style={styles.editFieldLabel}>Время</Text>
                <Pressable
                  style={styles.editFieldValueRow}
                  onPress={event?.hasPaidRegistrations ? undefined : () => { try { editTimeRef.current?.showPicker?.(); } catch { editTimeRef.current?.click?.(); } }}
                >
                  <Text style={styles.editFieldValue}>{editTimeStr ? stripLeadingZeroTime(editTimeStr) : 'Время'}</Text>
                  <input
                    ref={editTimeRef}
                    type="time"
                    value={editTimeStr}
                    style={{ position: 'absolute', opacity: 0, width: '100%', height: '100%', top: 0, left: 0, cursor: 'pointer' } as any}
                    onChange={(e: any) => { const v = e.target.value; if (v) setEditTimeStr(v); }}
                    disabled={event?.hasPaidRegistrations}
                  />
                </Pressable>
              </View>

              <View style={styles.editFieldWrap}>
                <Text style={styles.editFieldLabel}>Стоимость</Text>
                {event?.hasPaidRegistrations ? (
                  <Text style={styles.editFieldValue}>{editPrice ? `${editPrice} Р` : 'Бесплатно'}</Text>
                ) : (
                  <TextInput
                    value={editPrice}
                    onChangeText={(t) => setEditPrice(t.replace(/\D/g, ''))}
                    style={styles.editFieldInput}
                    keyboardType="numeric"
                    placeholder="0 — бесплатно"
                  />
                )}
                {commissionRate != null && Number(editPrice) > 0 ? (
                  <Text style={styles.editCommissionText}>{commissionEstimate(Number(editPrice), commissionRate)}</Text>
                ) : null}
              </View>

              <View style={styles.editFieldWrap}>
                <Text style={styles.editFieldLabel}>Формат</Text>
                <View style={styles.editFormatsRow}>
                  {EVENT_FORMATS.map(({ slug, label }) => (
                    <Pressable key={slug} accessibilityRole="button" accessibilityLabel={`Формат: ${label}`} accessibilityState={{ selected: editCategory === slug }} onPress={() => setEditCategory(current => current === slug ? null : slug)}>
                      <Text style={[styles.editFormatText, editCategory === slug && styles.editFormatSelected]}>{label}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
              <Text style={{ color: '#687076', marginVertical: 8 }}>Хэштеги</Text>
              <AdminTagsInput {...eventTags.input} placeholder="Например, #кино #город" />

              <View style={styles.editFieldWrap}>
                <Text style={styles.editFieldLabel}>Обложка</Text>
                <Pressable onPress={event?.hasPaidRegistrations ? undefined : pickEditCover} style={styles.editCoverThumbWrap}>
                  {(editCoverUri || editExistingCoverUrl) ? (
                    <Image source={{ uri: editCoverUri ?? editExistingCoverUrl! }} style={styles.editCoverThumb} resizeMode="cover" />
                  ) : (
                    <View style={[styles.editCoverThumb, styles.editCoverThumbEmpty]} />
                  )}
                </Pressable>
                <input ref={editFileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={onEditCoverFileChange} />
              </View>

              <View style={styles.editFieldWrap}>
                <Text style={styles.editFieldLabel}>Максимальное количество участников</Text>
                <TextInput
                  value={editMaxParticipants}
                  onChangeText={(t) => setEditMaxParticipants(t.replace(/\D/g, ''))}
                  style={styles.editFieldInput}
                  keyboardType="numeric"
                  editable={!event?.hasPaidRegistrations}
                />
              </View>

              {editStatus ? <Text style={styles.editStatusText}>{editStatus}</Text> : null}
            </ScrollView>

            <View style={styles.editFooterRow}>
              <Pressable onPress={() => setEditOpen(false)}>
                <Text style={styles.editCancelText}>Отменить</Text>
              </Pressable>
              <Pressable onPress={handleSaveEdit} disabled={isSavingEdit}>
                <Text style={[styles.editSaveText, isSavingEdit && styles.actionLinkDisabled]}>
                  {isSavingEdit ? 'Сохранение…' : 'Сохранить'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SiteShell>
  );
}

const styles = StyleSheet.create({
  scrollContent: { paddingTop: 0, paddingBottom: 24, marginTop: 86 },
  // marginTop:0 — отступ до контента на мобильном теперь даёт только
  // стрелка "назад" в шапке (5px, см. site-header.tsx), а не десктопный 86.
  scrollContentMobile: { paddingTop: 0, marginTop: 0 },
  pageContent: { paddingHorizontal: 32 },
  centered: { alignItems: 'center', justifyContent: 'center', paddingVertical: 64 },
  errorText: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#E02D2D', textAlign: 'center', marginBottom: 16 },

  // Desktop: узкая текстовая колонка слева (заголовок оборачивается в
  // 2-3 строки, как на референсе), картинка (альбомная, не фикс. высота)
  // + карточка наставника — в широкой колонке справа.
  // Both columns stretch; actions remain in flow and align along their bottom edge.
  desktopLayout: { flexDirection: 'row', justifyContent: 'space-between', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 117 } as any,
  leftCol: { flexBasis: 420, maxWidth: 605, flexShrink: 1 },
  rightCol: { flex: 1, minWidth: 0, maxWidth: 709, width: '100%' },
  cover: { width: '100%', aspectRatio: 4 / 3, marginBottom: 24, backgroundColor: '#E5E5E5' },

  // marginBottom:100 — тот же отступ до строки "формат + теги", что у
  // заголовка статьи в журнале на десктопе (title.marginBottom:100) —
  // раньше было 0 (отступ давала не строка формата, которой не было, а
  // фиксированный marginTop:40 у текста, см. description ниже).
  title: { fontSize: 40, lineHeight: 36, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', marginBottom: 100 },
  // fontSize/lineHeight:30 и marginBottom:24 — тот же размер заголовка и
  // интервал до следующего блока (строки формата/даты), что уже
  // выработан в журнале (journal/[slug].web.tsx: titleMobile/authorRow —
  // везде 24, заголовок — 30/30): раньше здесь был и свой размер
  // заголовка (25/28), и у каждого блока свой случайный отступ (0, 20+24,
  // 16, 40).
  titleMobile: { fontSize: 30, lineHeight: 30, marginBottom: 24 },
  eventMetaRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 16, rowGap: 8, marginBottom: 24 },
  eventMetaGroup: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 16, rowGap: 8 },
  eventTags: { flexGrow: 1, maxWidth: '100%', justifyContent: 'flex-end' },
  eventFormatText: { fontSize: 14, lineHeight: 18, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#687076' },
  // minWidth:0 — без него flex-item по умолчанию не сжимается уже самого
  // контента (min-width:auto в CSS flexbox), и при нехватке места сжимает
  // теги вместо формата (та же проблема, что и у имени автора в журнале).
  // lineHeight:26, без maxWidth — тот же межстрочный интервал и та же
  // "длина текста" (во всю ширину колонки, не уже), что у текста статьи в
  // журнале (body: lineHeight:26, без своего maxWidth у textCol) — раньше
  // текст события был уже (504px) самой колонки (605px) и плотнее (18).
  // marginTop:0 — отступ до текста теперь даёт eventMetaRow.marginBottom
  // (24) выше, а не фиксированный 40.
  description: { fontFamily: 'Gramatika-Regular', color: '#010101', marginBottom: 24, marginTop: 0, fontSize: 18, lineHeight: 26 },

  actionsRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', gap: 24, marginTop: 'auto', paddingTop: 40 },
  actionLink: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 18, color: '#E02D2D', lineHeight: 18 },
  actionLinkWrapper: { justifyContent: 'flex-end' },
  actionLinkDisabled: { color: '#9B9B9B' },
  btnDisabled: { opacity: 0.6 },

  mentorRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, marginBottom: 0 },
  mentorInfo: { flex: 1, maxWidth: 360, justifyContent: 'space-between' },
  mentorName: { fontSize: 25, lineHeight: 28, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', marginBottom: 4 },
  mentorBio: { fontSize: 18, lineHeight: 18, fontFamily: 'Gramatika-Regular', color: '#687076' },
  // На мобильном — подпись мельче (как на самой странице наставника, см.
  // roleMobile в explore/[id].web.tsx).
  mentorBioMobile: { fontSize: 14, lineHeight: 18 },
  // Крупный портретный кадр (как на /explore), а не маленький квадратный
  // значок — см. референс страницы события.
  mentorAvatar: { width: 110, height: 132, backgroundColor: '#E5E5E5', flexShrink: 0 },

  pageContentMobile: { paddingHorizontal: 20 },
  mobileTags: { flex: 1, minWidth: 0 },
  desktopMentorProfile: { marginTop: 'auto', paddingTop: 24 },
  mobileThumb: { width: '100%', aspectRatio: 4 / 3, backgroundColor: '#E5E5E5', marginBottom: 24 },
  mobileMetaValue: { fontSize: 10, lineHeight: 10, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', opacity: 0.5 },
  // Заметный отступ перед блоком наставника — см. референс.
  mobileMentorBlock: { marginTop: 56 },
  // Тот же отступ, что между текстом события и кнопкой "Зарегистрироваться"
  // (description.marginBottom) — раньше кнопка стояла вплотную под фото
  // наставника без зазора.
  mentorProfileButtonMobile: { marginTop: 24 },
  chipButton: { backgroundColor: '#111', paddingVertical: 14, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  chipButtonText: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 18, color: '#FAFAFA' },

  cancelOverlay: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(24,24,24,0.45)', padding: 16 },
  cancelModalCard: { width: '100%', maxWidth: 420, backgroundColor: '#fff', padding: 24, position: 'relative' },
  cancelCloseButton: { position: 'absolute', top: 16, right: 16, padding: 4 },
  cancelCloseText: { fontSize: 18, color: '#687076' },
  cancelModalTitle: { fontSize: 18, lineHeight: 24, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', marginBottom: 8, paddingRight: 24 },
  cancelModalText: { fontSize: 18, lineHeight: 18, fontFamily: 'Gramatika-Regular', color: '#687076', marginBottom: 20 },
  cancelModalActions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cancelModalLeave: { fontFamily: 'Gramatika-Regular', fontSize: 18, color: '#687076' },
  cancelModalConfirm: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 18, color: '#E02D2D' },

  // "Изменение события" — попап поверх текущей (дименой) страницы события,
  // а не отдельный полноэкранный маршрут (см. референс) — та же механика
  // overlay/карточки, что и у cancelOverlay выше, просто крупнее и со своим
  // скроллом/шапкой/подвалом.
  editOverlay: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(24,24,24,0.45)', padding: 16 },
  editModalCard: { width: '100%', maxWidth: 640, maxHeight: '85%', backgroundColor: '#fff', padding: 32 },
  editHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 24, gap: 16 },
  editTitle: { flex: 1, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 40, lineHeight: 36, color: '#010101' },
  editTitleMobile: { fontSize: 25, lineHeight: 28 },
  editCloseText: { fontSize: 22, color: '#010101', marginTop: 4 },
  editScroll: { flexGrow: 0 },
  editScrollContent: { paddingBottom: 8 },
  editLockedNote: { fontSize: 18, lineHeight: 18, fontFamily: 'Gramatika-Regular', color: '#856404', backgroundColor: '#FFF3CD', borderWidth: 1, borderColor: '#856404', paddingHorizontal: 12, paddingVertical: 10, marginBottom: 20 },
  editFieldWrap: { marginBottom: 28 },
  editFormatsRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 8 },
  editFormatText: { fontFamily: 'Gramatika-Regular', fontSize: 18, lineHeight: 22, color: '#687076' },
  editFormatSelected: { color: '#E02D2D' },
  editFieldLabel: { fontStyle: 'normal', fontSize: 14, lineHeight: 18, fontFamily: 'Gramatika-Regular', color: '#687076', marginBottom: 6 },
  editFieldInput: { fontSize: 18, lineHeight: 22, fontFamily: 'Gramatika-Regular', color: '#010101', padding: 0, borderWidth: 0, backgroundColor: 'transparent', outlineStyle: 'none', textAlignVertical: 'top' } as any,
  editFieldValueRow: { position: 'relative' },
  editFieldValue: { fontSize: 18, lineHeight: 22, fontFamily: 'Gramatika-Regular', color: '#010101' },
  editCommissionText: { fontSize: 18, fontFamily: 'Gramatika-Regular', color: '#9B9B9B', marginTop: 6 },
  editCoverThumbWrap: { alignSelf: 'flex-start' },
  editCoverThumb: { width: 72, height: 48, backgroundColor: '#E5E5E5' },
  editCoverThumbEmpty: {},
  editStatusText: { fontSize: 18, fontFamily: 'Gramatika-Regular', color: '#687076', marginBottom: 8 },
  editFooterRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 16 },
  editCancelText: { fontFamily: 'Gramatika-Regular', fontSize: 18, color: '#687076' },
  editSaveText: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 18, color: '#E02D2D' },

  // "Окей, что ещё" — та же сетка-тройка (403/365/340), что у похожих статей
  // на /journal/[slug] (см. RELATED_ASPECTS там).
  relatedSection: { marginTop: RECOMMENDATION_GAP.desktop, marginBottom: 40 },
  relatedSectionMobile: { marginTop: RECOMMENDATION_GAP.mobile },
  relatedSectionTitle: { fontSize: 40, lineHeight: 36, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', marginBottom: 40 },
  // На мобильном — тот же размер, что у заголовка самого события (titleMobile).
  relatedSectionTitleMobile: { fontSize: 25, lineHeight: 28, marginBottom: 24 },
  relatedRow: { display: 'grid', gridTemplateColumns: '403fr 75fr 365fr 266fr 340fr' } as any,
  relatedRowMobile: { display: 'flex', flexDirection: 'column', gap: 28 } as any,
  relatedImage: { width: '100%', backgroundColor: '#E5E5E5' },
  relatedCategory: { fontSize: 18, fontFamily: 'Gramatika-Regular', color: '#687076', lineHeight: 18, marginTop: 18 },
  relatedTitle: { fontSize: 25, lineHeight: 25, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', marginTop: 12 },
  // Формат мобильной карточки — тот же, что на /events (events/index.web.tsx:
  // mobileRow/mobileThumb/mobileInfo/mobileTitleText).
  relatedMobileRow: { flexDirection: 'row', gap: 20 },
  relatedMobileThumb: { height: 120, width: 165, aspectRatio: 649 / 360, backgroundColor: '#E5E5E5' },
  relatedMobileInfo: { flex: 1, justifyContent: 'space-between' },
  // lineHeight:13.3 — в RN это абсолютные px, не множитель как в CSS;
  // 0.95 × fontSize(14) = 13.3.
  relatedMobileTitleText: { fontFamily: 'Gramatika-Regular', color: '#010101', marginTop: 8, fontSize: 14, lineHeight: 13.3 },
  relatedMobileCategory: { fontSize: 10, fontFamily: 'Gramatika-Regular', color: '#687076', lineHeight: 10 },
  mobileDate: { fontSize: 10, lineHeight: 10, fontFamily: 'Gramatika-Regular', color: '#687076', alignSelf: 'flex-end' },
});
