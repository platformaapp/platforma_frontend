import { getUserProfile } from '@/lib/auth';
import { getCabinetAccess } from '@/lib/api/tutor-application';
import { useHydrated } from '@/components/web/use-site-width';
import { slotDateTimeMs, toMoscowSlot } from '@/lib/slots-utils';
import EventDetailScreenWeb from './events/[id].web';
import { accountEventPath, EVENT_PUBLICATION_LABELS } from '@/lib/event-publication';
import { getPublicTutorList, type PublicTutor } from '@/lib/api/tutor';
import { bookingPaymentLabel } from '@/lib/slots-utils';
import { RECOMMENDATION_GAP } from '@/lib/recommendation-spacing';
import { eventPath, mentorPath } from '@/lib/public-paths';
import { useFocusEffect } from '@react-navigation/native';
import { checkSlotPayment } from '@/lib/api/tutor';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { SiteFooter } from '@/components/web/site-footer';
import { SiteShell, useIsMobileWeb } from '@/components/web/site-shell';
import { API_BASE, endpoints } from '@/constants/env';
import { AuthError } from '@/lib/api/auth-error';
import { getMyEventsForStudent, teacherName, type MyEventItem } from '@/lib/api/student-events';
import { authedFetch } from '@/lib/authed-fetch';
import { parseFeedItems } from '@/lib/event-feed';
import { buildJitsiUrl, openJitsi } from '@/lib/jitsi';

type RecommendedEvent = { id: string; title: string; coverUrl?: string; mentorName?: string; datetimeStart?: string };

// Та же подпись автора/даты, что и на карточках /events (см. formatEventDate
// в events/index.web.tsx) — полное название месяца, без времени, в отличие
// от formatDatetime ниже (тот — для уже забронированных встреч/событий, там
// другой формат с коротким месяцем и временем).
const RECOMMENDED_MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
function formatRecommendedEventDate(iso?: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return `${d.getDate()} ${RECOMMENDED_MONTHS_GEN[d.getMonth()]}`;
  } catch {
    return '';
  }
}

function resolveUploadUrl(url: string | undefined | null): string | undefined {
  if (!url) return undefined;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return `${API_BASE}${url}`;
}

type EventItem = MyEventItem & { datetimeStart?: string; mentor?: { id: string; name: string; avatarUrl?: string | null }; registeredCount?: number };

type BookingItem = {
  paymentInfo?: { payment_status: string; payment_id?: string };
  id: string;
  tutor?: { mentorSlug?: string; id?: string; name?: string; fullName?: string; full_name?: string; avatarUrl?: string; avatar_url?: string };
  mentor?: { mentorSlug?: string; id?: string; name?: string; fullName?: string; full_name?: string; avatarUrl?: string; avatar_url?: string };
  student?: { id?: string; name?: string; fullName?: string; full_name?: string; avatarUrl?: string; avatar_url?: string };
  date?: string; time?: string; slot_date?: string; slot_time?: string;
  scheduled_at?: string; slot?: { date?: string; time?: string };
  status?: string; videoUrl?: string; price?: number;
  my_role?: 'student' | 'tutor';
  _viewerRole?: 'student' | 'tutor';
  studentId?: string; student_id?: string; tutorId?: string; tutor_id?: string;
};

type Tab = 'events' | 'meetings';

// Та же сетка, что в "События наставника" на /explore/[id] (см. комментарий
// там): CSS grid 403fr:75fr:365fr:266fr:340fr, карточки в колонках 1/3/5.
// Строки по 3 карточки, пара строк образует повторяющийся блок — в чётных
// строках третья картинка уже (84.4% вместо 100%, card--d на референсе).
// Общая и для рекомендаций в пустом состоянии, и для настоящего списка
// записей (см. renderEventsGrid).
const CARD_ROW_ASPECTS: [number, number, number] = [403 / 285, 365 / 211, 340 / 232];
const CARD_ROW_COLUMNS: [string, string, string] = ['1', '3', '5'];

function chunk3<T>(items: T[]): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += 3) rows.push(items.slice(i, i + 3));
  return rows;
}

const MONTHS_GEN = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

function pluralRu(n: number, forms: [string, string, string]): string {
  const n10 = n % 10;
  const n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return forms[0];
  if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return forms[1];
  return forms[2];
}

function formatBookingDate(date?: string, time?: string): string {
  if (!date) return time?.slice(0, 5) ?? '';
  if (!time || !Number.isFinite(slotDateTimeMs(date, time))) return date;
  const moscow = toMoscowSlot({ date, time });
  const [, month, day] = moscow.date.split('-').map(Number);
  return `${day} ${MONTHS_GEN[month - 1]} ${moscow.time}`;
}

/** "2 дня 3 часа и 15 минут" — для виджета "До ближайшего события" в шапке страницы. */
function formatCountdown(targetMs: number): string {
  const diff = targetMs - Date.now();
  if (diff <= 0) return 'уже началось';
  const totalMinutes = Math.floor(diff / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days} ${pluralRu(days, ['день', 'дня', 'дней'])}`);
  if (hours > 0) parts.push(`${hours} ${pluralRu(hours, ['час', 'часа', 'часов'])}`);
  if (minutes > 0 || parts.length === 0) parts.push(`${minutes} ${pluralRu(minutes, ['минута', 'минуты', 'минут'])}`);
  if (parts.length <= 1) return parts[0] ?? '';
  return `${parts.slice(0, -1).join(' ')} и ${parts[parts.length - 1]}`;
}

function isAuthError(e: unknown): boolean {
  if (!e) return false;
  if (e instanceof AuthError) return true;
  const msg = ((e as any)?.message ?? '').toLowerCase();
  return msg.includes('token expired') || msg.includes('требуется авторизация') || msg.includes('unauthorized');
}

/**
 * Веб-версия "Мои записи" — вкладки "События" / "Личные встречи". Действия
 * над своим событием (редактирование/отмена) — на странице самого события,
 * а не в меню на карточке списка; здесь карточка только ведёт на неё.
 * Личные встречи открываются в модалке с "написать"/"отменить".
 */
export default function MyEventsScreenWeb() {
  const { event } = useLocalSearchParams<{ event?: string }>();
  const hydrated = useHydrated();
  return hydrated && typeof event === 'string' ? <EventDetailScreenWeb accountEventId={event} /> : <MyEventsList />;
}

function MyEventsList() {
  const router = useRouter();
  const isMobile = useIsMobileWeb();
  const [activeTab, setActiveTab] = useState<Tab>('events');
  const [events, setEvents] = useState<EventItem[]>([]);
  const [bookings, setBookings] = useState<BookingItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [bookingsError, setBookingsError] = useState(false);
  // Рекомендуем до 6 событий прямо на странице "нет записей" (2 строки по 3) — вместо пустого текста.
  const [recommendedTutors, setRecommendedTutors] = useState<PublicTutor[]>([]);
  const [recommended, setRecommended] = useState<RecommendedEvent[]>([]);

  const [cancelTarget, setCancelTarget] = useState<BookingItem | null>(null);
  const [cancelPhase, setCancelPhase] = useState<'confirm' | 'success'>('confirm');
  const [cancelling, setCancelling] = useState(false);
  const [viewingBooking, setViewingBooking] = useState<BookingItem | null>(null);

  const [, forceTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => forceTick((n) => n + 1), 30000);
    return () => clearInterval(t);
  }, []);

  const load = useCallback(async () => {
    try {
      const [{ role: userRole }, profile] = await Promise.all([getCabinetAccess(), getUserProfile()]);
      if (!userRole) { setLoading(false); return; }
      setRole(userRole);
      setError('');
      setBookingsError(false);

      const eventsPromise = getMyEventsForStudent({ role: userRole as 'student' | 'tutor', filter: 'all', time: 'all', page: 1, per_page: 50 })
        .then(({ items }) => items.map((it) => ({
          ...it,
          datetimeStart: it.start_at ?? it.startAt,
          mentor: { id: String((it.teacher as any)?.id ?? ''), name: teacherName(it.teacher), avatarUrl: null },
        } as EventItem)))
        .catch((e: any) => { console.error('[myevents.web] events failed:', e); setError(e?.message ?? 'Не удалось загрузить события'); return [] as EventItem[]; });

      const bookingFetch = userRole === 'tutor' ? authedFetch(endpoints.tutorBookings) : authedFetch(endpoints.studentBookings);
      const [eventsRes, bookingsRes] = await Promise.allSettled([eventsPromise, bookingFetch]);

      const mergedBookings: BookingItem[] = [];
      const seenIds = new Set<string>();

      if (eventsRes.status === 'fulfilled') {
        const allItems = eventsRes.value;
        setEvents(allItems.filter((e) => e.type !== 'session_based'));
        for (const e of allItems.filter((it) => it.type === 'session_based')) {
          const eid = String(e.id ?? '');
          if (seenIds.has(eid)) continue;
          seenIds.add(eid);
          const ta = e.teacher as Record<string, unknown> | null | undefined;
          mergedBookings.push({
            id: eid, date: e.start_at?.split('T')[0], time: e.start_at?.split('T')[1]?.slice(0, 5),
            scheduled_at: e.start_at, status: e.status, price: e.price,
            tutor: ta ? {
              id: String(ta.id ?? ''),
              name: (ta.name ?? ta.fullName ?? ta.full_name ?? '') as string,
              // Поле наставника из /api/events/my — UserInfoDto {id, name, avatar}
              // (см. backend/src/events/dto/my-events-response.dto.ts), не
              // avatarUrl/avatar_url — те оставлены фолбэком на случай другой формы.
              avatarUrl: resolveUploadUrl((ta.avatar ?? ta.avatarUrl ?? ta.avatar_url) as string | undefined),
            } : undefined,
            _viewerRole: profile?.id && String(ta?.id ?? '') === profile.id ? 'tutor' : 'student',
          });
        }
      } else {
        setEvents([]);
      }

      setBookingsError(bookingsRes.status !== 'fulfilled' || !bookingsRes.value.ok);
      if (bookingsRes.status === 'fulfilled' && bookingsRes.value.ok) {
        const data = await bookingsRes.value.json().catch(() => null);
        const rawList: any[] = Array.isArray(data) ? data : Array.isArray(data?.items) ? data.items : Array.isArray(data?.data) ? data.data : [];
        for (const b of rawList) {
          const id = String(b.id ?? '');
          if (b.status === 'cancelled' || seenIds.has(id)) continue;
          seenIds.add(id);
          const viewerRole = (b.my_role === 'student' || b.my_role === 'tutor') ? b.my_role : (profile?.id && (b.tutorId ?? b.tutor_id ?? b.tutor?.id) === profile.id ? 'tutor' : 'student');
          mergedBookings.push({ ...b, videoUrl: b.videoUrl ?? b.video_url, _viewerRole: viewerRole });
        }
      }
      setBookings(mergedBookings.filter(booking => booking.status !== 'pending' && booking.status !== 'cancelled'));
    } catch (e: any) {
      if (isAuthError(e)) { router.replace('/login' as any); return; }
      setEvents([]); setBookings([]);
      setBookingsError(true);
    } finally {
      setLoading(false);
    }
  }, [router]);

  useFocusEffect(useCallback(() => { setLoading(true); load(); }, [load]));

  const { sessionPayment } = useLocalSearchParams<{ sessionPayment?: string }>();
  const [paymentMessage, setPaymentMessage] = useState('');
  useEffect(() => {
    if (!sessionPayment) { setPaymentMessage(''); return; }
    setActiveTab('meetings');
    setPaymentMessage('Проверяем оплату встречи…');
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function check(id: string, attempts: number) {
      const result = await checkSlotPayment(id).catch(() => ({ status: 'unavailable' as const }));
      if (!active) return;
      if ((result.status === 'pending' || result.status === 'unavailable') && attempts > 1) {
        timer = setTimeout(() => check(id, attempts - 1), 5000);
        return;
      }
      setPaymentMessage(result.status === 'success' ? 'Встреча оплачена. Запись подтверждена.'
        : result.status === 'failed' ? result.message
        : result.status === 'unavailable' ? 'Не удалось проверить оплату. Обновите страницу чуть позже.'
        : 'Оплата пока не подтверждена. Обновите страницу через минуту.');
      void load();
    }
    void check(sessionPayment, 13);
    return () => { active = false; clearTimeout(timer); };
  }, [sessionPayment, load]);

  async function performCancelBooking(booking: BookingItem): Promise<boolean> {
    const viewerRole = booking._viewerRole ?? role;
    const url = viewerRole === 'tutor' ? `${endpoints.tutorBookings}/${booking.id}` : `${endpoints.studentBookings}/${booking.id}`;
    const res = await authedFetch(url, { method: 'DELETE' });
    if (res.ok || res.status === 404) { setBookings((prev) => prev.filter((b) => b.id !== booking.id)); return true; }
    return false;
  }

  function openCancelModal(booking: BookingItem) {
    setCancelTarget(booking);
    setCancelPhase('confirm');
  }

  function closeCancelModal() {
    setCancelTarget(null);
  }

  async function handleConfirmCancel() {
    if (!cancelTarget) return;
    setCancelling(true);
    try {
      const ok = await performCancelBooking(cancelTarget);
      if (ok) setCancelPhase('success');
    } catch { /* ignore — modal stays on confirm step, user can retry */ }
    finally { setCancelling(false); }
  }

  async function joinBooking(booking: BookingItem, title: string) {
    const viewerRole = booking._viewerRole ?? role;
    if (booking.videoUrl) { openJitsi(booking.videoUrl, { title }); return; }
    const res = await authedFetch(`${API_BASE}/api/${viewerRole}/bookings/${booking.id}/join`).catch(() => null);
    const url = res?.ok ? (await res.json().catch(() => ({}))).join_url ?? null : null;
    openJitsi(url ?? buildJitsiUrl('booking', booking.id), { title });
  }

  const now = Date.now();
  const getEventMs = (e: EventItem) => (e.datetimeStart ? new Date(e.datetimeStart).getTime() : Infinity);
  const getBookingMs = (b: BookingItem) => {
    const d = b.date ?? b.slot_date ?? b.slot?.date ?? (b.scheduled_at ? b.scheduled_at.split('T')[0] : undefined);
    const t = b.time ?? b.slot_time ?? b.slot?.time ?? (b.scheduled_at ? b.scheduled_at.split('T')[1]?.slice(0, 5) : undefined);
    if (b.scheduled_at) return new Date(b.scheduled_at).getTime();
    return d ? slotDateTimeMs(d, t ?? '00:00') : Infinity;
  };

  const upcomingEvents = [...events].filter((e) => getEventMs(e) >= now - 15 * 60000).sort((a, b) => getEventMs(a) - getEventMs(b));
  const pastEvents = [...events].filter((e) => getEventMs(e) < now - 15 * 60000).sort((a, b) => getEventMs(b) - getEventMs(a));
  const upcomingBookings = [...bookings].filter((b) => getBookingMs(b) >= now).sort((a, b) => getBookingMs(a) - getBookingMs(b));
  const pastBookings = [...bookings].filter((b) => getBookingMs(b) < now).sort((a, b) => getBookingMs(b) - getBookingMs(a));

  const currentUpcoming = activeTab === 'events' ? upcomingEvents : upcomingBookings;
  const currentPast = activeTab === 'events' ? pastEvents : pastBookings;
  // Блок "А пока советуем" — всегда, когда нет ПРЕДСТОЯЩИХ записей (даже
  // если прошедшие есть), не только при полностью пустой вкладке.
  const showRecommended = currentUpcoming.length === 0;

  useEffect(() => {
    if (!showRecommended || activeTab !== 'events') return;
    let active = true;
    (async () => {
      try {
        const res = await fetch(`${endpoints.eventsFeed}?page=1&per_page=3`);
        if (!res.ok) return;
        const data = await res.json();
        const raw = parseFeedItems(data) as Record<string, unknown>[];
        if (!active) return;
        setRecommended(raw.slice(0, 3).map((r) => ({
          id: String(r.id ?? ''),
          title: String(r.title ?? ''),
          coverUrl: resolveUploadUrl((r.coverUrl ?? r.cover_url) as string | undefined),
          datetimeStart: (r.datetimeStart ?? r.datetime_start ?? r.startAt ?? r.start_at) as string | undefined,
          mentorName: r.mentor ? String((r.mentor as any).name ?? (r.mentor as any).fullName ?? (r.mentor as any).full_name ?? '') : undefined,
        })));
      } catch { /* тихо — попап и без рекомендаций покажет ссылку "Посмотреть события" */ }
    })();
    return () => { active = false; };
  }, [showRecommended, activeTab]);

  // "Открыть видео" в шапке — ведёт на ближайшую предстоящую личную встречу, если она есть.
  const nextEvent = upcomingEvents.find(event => Number.isFinite(getEventMs(event)) && event.status !== 'cancelled');
  const nextBooking = upcomingBookings.find(booking => Number.isFinite(getBookingMs(booking)));
  const showEvent = !!nextEvent && (!nextBooking || getEventMs(nextEvent) <= getBookingMs(nextBooking));
  const nearestMs = showEvent ? getEventMs(nextEvent!) : nextBooking ? getBookingMs(nextBooking) : null;
  const meetingStarted = nearestMs != null && nearestMs <= now;

  function openNearest() {
    if (showEvent && nextEvent) router.push(accountEventPath(nextEvent.id) as any);
    else if (nextBooking) void joinBooking(nextBooking, `Личная встреча с ${otherPartyOf(nextBooking).name}`);
  }

  function otherPartyOf(b: BookingItem) {
    const isViewerTutor = b._viewerRole === 'tutor';
    const obj = isViewerTutor ? b.student : (b.tutor ?? b.mentor);
    const fallbackId = isViewerTutor ? (b.studentId ?? b.student_id) : (b.tutorId ?? b.tutor_id);
    return {
      id: obj?.id ?? fallbackId,
      mentorSlug: isViewerTutor ? undefined : (b.tutor ?? b.mentor)?.mentorSlug,
      name: obj?.fullName ?? obj?.full_name ?? obj?.name ?? (isViewerTutor ? 'Ученик' : 'Наставник'),
      avatarUrl: resolveUploadUrl(obj?.avatarUrl ?? obj?.avatar_url) ?? null,
      isViewerTutor,
    };
  }

  // Наставник пишет ученику (пока нет отдельной публичной страницы профиля
  // ученика — тот же адрес, что и в нативном приложении), студент — наставнику.
  function bookingProfileRoute(b: BookingItem): string | null {
    const other = otherPartyOf(b);
    if (!other.id) return null;
    return other.isViewerTutor ? `/(tabs)/profile/student/${other.id}` : mentorPath({ ...other, id: other.id });
  }

  // Мобильная полноширинная строка (см. renderEventsGrid — на десктопе
  // вместо неё теперь карточки в grid-строках по 3, renderEventGridCard).
  // Формат карточки — как на /events (mobileRow/mobileThumb/mobileInfo/
  // mobileTitleText), по просьбе пользователя ("нужно все как в /events").
  function renderEventListRowMobile(item: EventItem, muted = false) {
    const dateText = item.datetimeStart ? formatRecommendedEventDate(item.datetimeStart) : '';
    return (
      <Pressable key={item.id} style={styles.mobileRow} {...({ href: accountEventPath(item.id) } as any)} {...({ dataSet: { card: 'app/(tabs)/myevents.web.tsx:renderEventListRowMobile' } } as any)}>
        {item.coverUrl ? <Image source={{ uri: item.coverUrl }} style={styles.mobileThumb} resizeMode="cover" /> : <View style={[styles.mobileThumb, styles.cardImagePlaceholder]} />}
        <View style={styles.mobileInfo}>
          <View>
            <Text style={[styles.mobileAuthor, muted && styles.textMuted]}>{item.mentor?.name || 'Событие'}</Text>
            <Text style={[styles.mobileTitleText, muted && styles.textMuted]}>{item.title}</Text>
          </View>
          <View style={styles.cardMetaRow}>
            {dateText ? <Text style={[styles.mobileDate, muted && styles.textMuted]}>{dateText}</Text> : null}
            {item.publication ? <Text style={styles.cardMeta}>{EVENT_PUBLICATION_LABELS[item.publication]}</Text> : null}
            {item.registeredCount != null ? <Text style={styles.mobileDate}>Записалось: {item.registeredCount} чел.</Text> : null}
          </View>
        </View>
      </Pressable>
    );
  }

  // Та же асимметричная сетка (403/365/340, см. CARD_ROW_ASPECTS выше), что
  // и у рекомендаций в пустом состоянии — раньше тут была равномерная
  // flex-wrap сетка (styles.grid/card), по референсу список тоже должен
  // идти строками по 3, как в блоке «Окей, что ещё».
  function renderEventGridCard(item: EventItem, posInRow: 0 | 1 | 2, muted: boolean) {
    const dateText = item.datetimeStart ? formatRecommendedEventDate(item.datetimeStart) : '';
    return (
      <Pressable
        key={item.id}
        style={[{ gridColumn: CARD_ROW_COLUMNS[posInRow] } as any, muted && styles.cardMuted]}
        {...({ href: accountEventPath(item.id) } as any)}
      >
        {item.coverUrl ? (
          <Image source={{ uri: item.coverUrl }} style={[styles.emptyRecommendedImage, { aspectRatio: CARD_ROW_ASPECTS[posInRow] }]} resizeMode="cover" />
        ) : (
          <View style={[styles.emptyRecommendedImage, styles.cardImagePlaceholder, { aspectRatio: CARD_ROW_ASPECTS[posInRow] }]} />
        )}
        <View style={styles.cardBody}>
          <Text style={styles.cardMentorName}>{item.mentor?.name ?? ''}</Text>
          <Text style={styles.cardTitle}>{item.title}</Text>
          <View style={styles.cardMetaRow}>
            {dateText ? <Text style={styles.cardDateText}>{dateText}</Text> : null}
            {item.publication ? <Text style={styles.cardMeta}>{EVENT_PUBLICATION_LABELS[item.publication]}</Text> : null}
            {item.registeredCount != null ? <Text style={styles.cardMeta}>Записалось: {item.registeredCount} чел.</Text> : null}
          </View>
        </View>
      </Pressable>
    );
  }

  function renderEventsGrid(items: EventItem[], muted = false) {
    if (items.length === 0) return null;
    if (isMobile) return <View style={styles.mobileList}>{items.map((e) => renderEventListRowMobile(e, muted))}</View>;
    return (
      <>
        {chunk3(items).map((row, rowIdx) => (
          <View key={row.map((e) => e.id).join('-')} style={[styles.cardsGridRow, rowIdx > 0 && styles.cardsGridRowSpacing]}>
            {row.map((e, pos) => renderEventGridCard(e, pos as 0 | 1 | 2, muted))}
          </View>
        ))}
      </>
    );
  }

  // Мобильная карточка (2 в ряд, flex-wrap) — на десктопе вместо неё
  // карточки в grid-строках по 3, см. renderBookingGridCard/renderBookingsGrid.
  // Формат карточки — как на /events (mobileRow/mobileThumb/mobileInfo/
  // mobileTitleText), по просьбе пользователя ("нужно все как в /events").
  function renderBookingCard(item: BookingItem, muted = false) {
    const other = otherPartyOf(item);
    const dateText = formatBookingDate(item.date ?? item.slot_date ?? item.slot?.date, item.time ?? item.slot_time ?? item.slot?.time);

    return (
      <Pressable key={item.id} style={[styles.mobileRow, muted && styles.cardMuted]} onPress={() => setViewingBooking(item)} {...({ dataSet: { card: 'app/(tabs)/myevents.web.tsx:renderBookingCard' } } as any)}>
        {other.avatarUrl ? <Image source={{ uri: other.avatarUrl }} style={styles.mobileThumb} resizeMode="cover" /> : <View style={[styles.mobileThumb, styles.cardImagePlaceholder]} />}
        <View style={styles.mobileInfo}>
          <View>
            <Text style={styles.mobileAuthor}>{bookingPaymentLabel(item) || 'Личная встреча'}</Text>
            <Text style={styles.mobileTitleText}>{other.name}</Text>
          </View>
          {dateText ? <Text style={styles.mobileDate}>{dateText}</Text> : null}
        </View>
      </Pressable>
    );
  }

  // Та же асимметричная сетка (403/365/340), что у событий (см.
  // renderEventGridCard) — "Личные встречи" раньше были равномерной
  // flex-wrap сеткой (styles.grid/card) на обеих раскладках.
  function renderBookingGridCard(item: BookingItem, posInRow: 0 | 1 | 2, muted: boolean) {
    const other = otherPartyOf(item);
    const dateText = formatBookingDate(item.date ?? item.slot_date ?? item.slot?.date, item.time ?? item.slot_time ?? item.slot?.time);
    return (
      <Pressable
        key={item.id}
        style={[{ gridColumn: CARD_ROW_COLUMNS[posInRow] } as any, muted && styles.cardMuted]}
        onPress={() => setViewingBooking(item)}
      >
        {other.avatarUrl ? (
          <Image source={{ uri: other.avatarUrl }} style={[styles.emptyRecommendedImage, { aspectRatio: CARD_ROW_ASPECTS[posInRow] }]} resizeMode="cover" />
        ) : (
          <View style={[styles.emptyRecommendedImage, styles.cardImagePlaceholder, { aspectRatio: CARD_ROW_ASPECTS[posInRow] }]} />
        )}
        <View style={styles.cardBody}>
          <Text style={styles.cardTitle}>{other.name}</Text>
          <View style={styles.cardMetaRow}>
            <Text style={styles.cardMentorName}>{bookingPaymentLabel(item) || 'Личная встреча'}</Text>
            {dateText ? <Text style={styles.cardDateText}>{dateText}</Text> : null}
          </View>
        </View>
      </Pressable>
    );
  }

  function renderBookingsGrid(items: BookingItem[], muted = false) {
    if (items.length === 0) return null;
    if (isMobile) return <View style={styles.mobileList}>{items.map((b) => renderBookingCard(b, muted))}</View>;
    return (
      <>
        {chunk3(items).map((row, rowIdx) => (
          <View key={row.map((b) => b.id).join('-')} style={[styles.cardsGridRow, rowIdx > 0 && styles.cardsGridRowSpacing]}>
            {row.map((b, pos) => renderBookingGridCard(b, pos as 0 | 1 | 2, muted))}
          </View>
        ))}
      </>
    );
  }

  function renderRecommendedCard(r: RecommendedEvent, posInRow: 0 | 1 | 2) {
    return (
      <Pressable
        key={r.id}
        style={{ gridColumn: CARD_ROW_COLUMNS[posInRow] } as any}
        {...({ href: eventPath(r) } as any)}
      >
        {r.coverUrl ? (
          <Image source={{ uri: r.coverUrl }} style={[styles.emptyRecommendedImage, { aspectRatio: CARD_ROW_ASPECTS[posInRow] }]} resizeMode="cover" />
        ) : (
          <View style={[styles.emptyRecommendedImage, styles.cardImagePlaceholder, { aspectRatio: CARD_ROW_ASPECTS[posInRow] }]} />
        )}
        {r.mentorName ? <Text style={styles.emptyRecommendedAuthor} numberOfLines={1}>{r.mentorName}</Text> : null}
        <Text style={styles.emptyRecommendedTitle}>{r.title}</Text>
        {r.datetimeStart ? <Text style={styles.emptyRecommendedDate}>{formatRecommendedEventDate(r.datetimeStart)}</Text> : null}
      </Pressable>
    );
  }

  // Мобильный формат рекомендаций — тот же блок, что "Окей, что ещё" на
  // /journal и странице события (карточка-строка как на /events), но
  // озаглавлен "А пока советуем".
  function renderRecommendedCardMobile(r: RecommendedEvent) {
    const dateText = r.datetimeStart ? formatRecommendedEventDate(r.datetimeStart) : '';
    return (
      <Pressable key={r.id} style={styles.mobileRow} {...({ href: eventPath(r) } as any)} {...({ dataSet: { card: 'app/(tabs)/myevents.web.tsx:renderRecommendedCardMobile' } } as any)}>
        {r.coverUrl ? <Image source={{ uri: r.coverUrl }} style={styles.mobileThumb} resizeMode="cover" /> : <View style={styles.mobileThumb} />}
        <View style={styles.mobileInfo}>
          <View>
            {r.mentorName ? <Text style={styles.mobileAuthor} numberOfLines={1}>{r.mentorName}</Text> : null}
            <Text style={styles.mobileTitleText}>{r.title}</Text>
          </View>
          {dateText ? <Text style={styles.mobileDate}>{dateText}</Text> : null}
        </View>
      </Pressable>
    );
  }

  function renderBookingGroups(items: BookingItem[], muted = false) {
    if (items.length === 0) return null;
    if (role !== 'tutor') return renderBookingsGrid(items, muted);
    const asTutor = items.filter((b) => b._viewerRole === 'tutor');
    const asStudent = items.filter((b) => b._viewerRole === 'student');
    return (
      <>
        {asTutor.length > 0 && <><Text style={styles.groupHeader}>Мои студенты</Text>{renderBookingsGrid(asTutor, muted)}</>}
        {asStudent.length > 0 && <><Text style={styles.groupHeader}>Мои наставники</Text>{renderBookingsGrid(asStudent, muted)}</>}
      </>
    );
  }

  // "А пока советуем" — показывается всегда, когда нет предстоящих записей
  // (showRecommended), и в полностью пустом состоянии, и когда есть только
  // прошедшие записи (см. ниже).
  useEffect(() => {
    if (!showRecommended || activeTab !== 'meetings') return;
    let active = true;
    void getPublicTutorList().then(list => {
      if (active) setRecommendedTutors(list.slice(0, 3));
    }).catch(() => {});
    return () => { active = false; };
  }, [showRecommended, activeTab]);

  const mentorRecommendations = recommendedTutors.length ? (
    <View style={[styles.recommendedSection, isMobile && styles.recommendedSectionMobile]}>
      <Text style={[styles.recommendedSectionTitle, isMobile && styles.recommendedSectionTitleMobile]}>Наставники для личной встречи</Text>
      <View style={isMobile ? styles.mobileList : styles.cardsGridRow}>
        {recommendedTutors.map((tutor, index) => (
          <Pressable key={tutor.id} style={isMobile ? styles.mobileRow : { gridColumn: CARD_ROW_COLUMNS[index] } as any}
            {...({ href: mentorPath(tutor) } as any)}>
            {tutor.avatarUrl ? <Image source={{ uri: tutor.avatarUrl }} style={isMobile ? { width: 100, height: 75 } : [styles.emptyRecommendedImage, { aspectRatio: 4 / 3 }]} resizeMode="cover" /> : null}
            <Text style={styles.cardTitle}>{tutor.fullName}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  ) : null;

  const recommendedBlock = activeTab === 'meetings' ? mentorRecommendations : recommended.length > 0 ? (
    isMobile ? (
      <View style={[styles.recommendedSection, isMobile && styles.recommendedSectionMobile]}>
        <Text style={[styles.recommendedSectionTitle, isMobile && styles.recommendedSectionTitleMobile]}>А пока советуем</Text>
        <View style={styles.mobileList}>
          {recommended.map((r) => renderRecommendedCardMobile(r))}
        </View>
      </View>
    ) : (
      <View style={[styles.recommendedSection, isMobile && styles.recommendedSectionMobile]}>
        <Text style={styles.recommendedSectionTitle}>А пока советуем</Text>
        {chunk3(recommended).map((row, rowIdx) => (
          <View key={row.map((r) => r.id).join('-')} style={[styles.emptyRecommendedRow, rowIdx > 0 && styles.cardsGridRowSpacing]}>
            {row.map((r, pos) => renderRecommendedCard(r, pos as 0 | 1 | 2))}
          </View>
        ))}
      </View>
    )
  ) : null;

  return (
    <SiteShell>
      <ScrollView contentContainerStyle={[styles.scrollContent, isMobile && styles.scrollContentMobile]}>
      <View style={[styles.pageContent, isMobile && styles.pageContentMobile]}>
        <View style={styles.titleRow}>
          <Text style={[styles.title, isMobile && styles.titleMobile]}>Мои записи</Text>
          {nearestMs !== null && !isMobile ? (
            <View style={styles.headerVideoBlock}>
              <Pressable style={styles.headerVideoButton} onPress={openNearest}>
                <Text style={styles.headerVideoButtonText}>{showEvent ? 'Открыть событие' : 'Открыть видео'}</Text>
              </Pressable>
              <Text style={styles.headerCountdownText}>
                {meetingStarted ? 'Встреча уже идёт, присоединяйся!' : `До ближайшего события:\n${formatCountdown(nearestMs!)}`}
              </Text>
            </View>
          ) : null}
        </View>

        {paymentMessage ? <Text accessibilityLiveRegion="polite" style={styles.emptyText}>{paymentMessage}</Text> : null}
        <View style={[styles.tabsRow, isMobile && styles.tabsRowMobile]}>
          <Pressable onPress={() => setActiveTab('events')}><Text style={[styles.tabText, isMobile && styles.tabTextMobile, activeTab === 'events' && styles.tabTextActive]}>События</Text></Pressable>
          <Pressable onPress={() => setActiveTab('meetings')}><Text style={[styles.tabText, isMobile && styles.tabTextMobile, activeTab === 'meetings' && styles.tabTextActive]}>Встречи</Text></Pressable>
        </View>

        {loading ? (
          <View style={styles.centered}><ActivityIndicator size="large" color="#010101" /></View>
        ) : activeTab === 'meetings' && bookingsError ? (
          <View style={styles.emptyBlock}>
            <Text style={styles.emptyTitle}>Не удалось загрузить встречи</Text>
            <Pressable style={styles.emptyRegisterButton} onPress={() => { setLoading(true); void load(); }}>
              <Text style={styles.emptyRegisterButtonText}>Повторить</Text>
            </Pressable>
          </View>
        ) : showRecommended ? (
          <View style={styles.emptyBlock}>
            <Text style={styles.emptyTitle}>{error && activeTab === 'events' ? 'Не удалось загрузить записи' : (activeTab === 'events' ? 'У вас пока нет предстоящих событий' : 'У вас пока нет предстоящих встреч')}</Text>
            <Pressable style={styles.emptyRegisterButton} onPress={() => router.push(activeTab === 'events' ? '/events' : '/explore')}>
              <Text style={styles.emptyRegisterButtonText}>{activeTab === 'events' ? 'Найти событие' : 'Найти наставника'}</Text>
            </Pressable>
            {error && activeTab === 'events' ? <Text style={styles.errorText}>Не удалось загрузить события: {error}</Text> : null}
            {recommendedBlock}
            {currentPast.length > 0 ? <>
              <Text style={[styles.pastSeparator, isMobile && styles.pastSeparatorMobile]}>{activeTab === 'events' ? 'Прошедшие события' : 'Прошедшие встречи'}</Text>
              {activeTab === 'events' ? renderEventsGrid(pastEvents, true) : renderBookingGroups(pastBookings, true)}
            </> : null}
          </View>
        ) : (
          <>
            {currentUpcoming.length > 0
              ? (activeTab === 'events' ? renderEventsGrid(upcomingEvents) : renderBookingGroups(upcomingBookings))
              : recommendedBlock}

            {nearestMs !== null && isMobile ? (
              <View style={styles.mobileVideoBar}>
                <View style={styles.mobileVideoBarTextRow}>
                  <Text style={styles.mobileVideoBarIcon}>🎥</Text>
                  <Text style={styles.mobileVideoBarText}>
                    {meetingStarted ? 'Встреча уже идёт, присоединяйся!' : `До ближайшего события: ${formatCountdown(nearestMs!)}`}
                  </Text>
                </View>
                <Pressable style={styles.mobileVideoBarButton} onPress={openNearest}>
                  <Text style={styles.mobileVideoBarButtonText}>{showEvent ? 'Открыть событие' : 'Открыть видео'}</Text>
                </Pressable>
              </View>
            ) : null}

            {currentPast.length > 0 ? (
              <Text style={[styles.pastSeparator, isMobile && styles.pastSeparatorMobile]}>{activeTab === 'events' ? 'Прошедшие события' : 'Прошедшие встречи'}</Text>
            ) : null}
            {activeTab === 'events' ? renderEventsGrid(pastEvents, true) : renderBookingGroups(pastBookings, true)}
          </>
        )}
      </View>

        <SiteFooter />
      </ScrollView>

      {/* ─── Подтверждение отмены записи ───────────────────────────────── */}
      <Modal transparent animationType="fade" visible={!!cancelTarget} onRequestClose={closeCancelModal}>
        <View style={[styles.overlay, { pointerEvents: 'box-none' }]}>
          <Pressable style={styles.overlayClose} onPress={closeCancelModal}><Text style={styles.overlayCloseText}>✕</Text></Pressable>
          <View style={styles.confirmCard}>
            {cancelPhase === 'confirm' ? (
              <>
                <Text style={styles.confirmTitle}>Вы действительно хотите отменить запись?</Text>
                <Text style={styles.confirmText}>Вы отменяете запись позднее, чем за 24 часа. Вернуть деньги за нее уже не получится.</Text>
                <Pressable style={styles.confirmBtnOutline} onPress={closeCancelModal}>
                  <Text style={styles.confirmBtnOutlineText}>Оставить</Text>
                </Pressable>
                <Pressable style={styles.confirmBtnDanger} onPress={handleConfirmCancel} disabled={cancelling}>
                  <Text style={styles.confirmBtnDangerText}>{cancelling ? 'Отменяем…' : 'Отменить запись'}</Text>
                </Pressable>
              </>
            ) : (
              <>
                <Text style={styles.confirmTitle}>Запись отменена</Text>
                <Text style={styles.confirmText}>Деньги вернутся на карту в течение 3 рабочих дней или даже быстрее</Text>
                <Pressable style={styles.confirmBtnDark} onPress={closeCancelModal}>
                  <Text style={styles.confirmBtnDarkText}>Закрыть</Text>
                </Pressable>
              </>
            )}
          </View>
        </View>
      </Modal>

      {/* ─── Карточка личной встречи (по клику на карточку) ────────────────── */}
      <Modal transparent animationType="fade" visible={!!viewingBooking} onRequestClose={() => setViewingBooking(null)}>
        <Pressable style={styles.overlay} onPress={() => setViewingBooking(null)}>
          <Pressable style={styles.bookingModalCard} onPress={() => {}}>
            {viewingBooking ? (() => {
              const other = otherPartyOf(viewingBooking);
              const dateText = formatBookingDate(
                viewingBooking.date ?? viewingBooking.slot_date ?? viewingBooking.slot?.date,
                viewingBooking.time ?? viewingBooking.slot_time ?? viewingBooking.slot?.time,
              );
              const profileRoute = bookingProfileRoute(viewingBooking);
              return (
                <>
                  <View style={styles.modalHeaderRow}>
                    <Text style={styles.modalTitle}>{other.name}</Text>
                    <Pressable onPress={() => setViewingBooking(null)}><Text style={styles.modalClose}>✕</Text></Pressable>
                  </View>
                  <Text style={styles.bookingModalMeta}>{bookingPaymentLabel(viewingBooking) || 'Личная встреча'}</Text>
                  {viewingBooking.status === 'pending' ? (
                    <Text style={styles.bookingModalMeta}>Слот освободится после отказа или отмены платежа в ЮKassa.</Text>
                  ) : null}
                  {viewingBooking.status === 'pending' && viewingBooking.paymentInfo?.payment_id ? (
                    <Pressable onPress={async () => {
                      const id = viewingBooking.paymentInfo!.payment_id!;
                      setViewingBooking(null);
                      const result = await checkSlotPayment(id, true).catch(() => ({ status: 'pending' as const }));
                      setPaymentMessage(result.status === 'success' ? 'Встреча оплачена.' :
                        result.status === 'failed' ? result.message : 'Ожидаем подтверждения оплаты.');
                      void load();
                    }}>
                      <Text style={styles.modalCancelText}>Продолжить оплату</Text>
                    </Pressable>
                  ) : null}
                  {dateText ? <Text style={styles.bookingModalDate}>{dateText}</Text> : null}
                  <View style={styles.modalFooterRow}>
                    <Pressable
                      onPress={() => {
                        setViewingBooking(null);
                        if (profileRoute) router.push(profileRoute as any);
                      }}
                    >
                      <Text style={styles.modalCancelText}>{other.isViewerTutor ? 'Написать ученику' : 'Написать наставнику'}</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        const b = viewingBooking;
                        setViewingBooking(null);
                        openCancelModal(b);
                      }}
                    >
                      <Text style={styles.modalSaveText}>{other.isViewerTutor ? 'Отменить встречу' : 'Отменить запись'}</Text>
                    </Pressable>
                  </View>
                </>
              );
            })() : null}
          </Pressable>
        </Pressable>
      </Modal>
    </SiteShell>
  );
}

const styles = StyleSheet.create({
  scrollContent: { paddingTop: 24, paddingBottom: 48 },
  // paddingTop:0 — отступ до заголовка на мобильном даёт только стрелка
  // "назад" в шапке (5px, см. site-header.tsx).
  scrollContentMobile: { paddingTop: 0 },
  pageContent: { paddingHorizontal: 32 },
  pageContentMobile: { paddingHorizontal: 20 },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 },
  title: { fontSize: 40, lineHeight: 36, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', marginTop: 62 },
  titleMobile: { fontSize: 25, lineHeight: 28, marginTop: 0 },
  headerVideoBlock: { alignItems: 'flex-end' },
  headerVideoButton: { backgroundColor: '#010101', paddingVertical: 12, paddingHorizontal: 24, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  headerVideoButtonText: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 14, color: '#fff' },
  headerCountdownText: { fontFamily: 'Gramatika-Regular', fontSize: 12, lineHeight: 16, color: '#687076', textAlign: 'right' },
  tabsRow: { flexDirection: 'row', gap: 46, marginBottom: 80, marginTop: 59 },
  // Мобильный — десктопные 59/80 слишком большие для узкого экрана.
  tabsRowMobile: { marginBottom: 24, marginTop: 24 },
  tabText: { fontFamily: 'Gramatika-Regular', fontSize: 30, lineHeight: 27, color: '#838383' },
  tabTextMobile: { fontSize: 25, lineHeight: 28 },
  tabTextActive: { color: '#010101', fontFamily: 'Gramatika-Regular', fontWeight: 'normal' },
  centered: { alignItems: 'center', justifyContent: 'center', paddingVertical: 64 },
  errorText: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#E02D2D' },
  emptyBlock: { paddingTop: 24, paddingBottom: 24 },
  emptyTitle: { fontSize: 25, lineHeight: 23, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', marginBottom: 12 },
  emptyText: { fontSize: 14, lineHeight: 20, fontFamily: 'Gramatika-Regular', color: '#687076', marginBottom: 32, maxWidth: 480 },
  emptyRecommendedRow: { display: 'grid', gridTemplateColumns: '403fr 75fr 365fr 266fr 340fr', marginBottom: 32 } as any,
  // "А пока советуем" — тот же интервал до блока, что у "Окей, что ещё" на
  // /journal и странице события (relatedSection: marginTop:140) — раньше
  // было 40, секция стояла заметно ближе к кнопке/тексту выше, чем там.
  recommendedSection: { marginTop: RECOMMENDATION_GAP.desktop },
  recommendedSectionMobile: { marginTop: RECOMMENDATION_GAP.mobile },
  recommendedSectionTitle: { fontSize: 40, lineHeight: 36, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', marginBottom: 40 },
  recommendedSectionTitleMobile: { fontSize: 25, lineHeight: 28 },
  emptyRecommendedImage: { width: '100%', backgroundColor: '#E5E5E5', marginBottom: 0 },
  // Те же значения (включая отступы), что у карточек на главной странице
  // событий (events/index.web.tsx: cardAuthor/rowLabel/cardTitleText/
  // rowTitle/cardDate) — раньше тут был свой межстрочный интервал/отступы
  // (без marginTop у подписи наставника и заголовка, дата — серая и слева,
  // а не чёрная и по правому краю, как там).
  emptyRecommendedAuthor: { fontSize: 18, lineHeight: 18, fontFamily: 'Gramatika-Regular', color: '#010101', opacity: 0.5, marginTop: 18 },
  emptyRecommendedTitle: { fontSize: 25, lineHeight: 25, fontFamily: 'Gramatika-Regular', color: '#010101', marginTop: 12 },
  // Серым, как на /events (cardDate) — раньше была чёрной.
  emptyRecommendedDate: { fontSize: 18, lineHeight: 18, fontFamily: 'Gramatika-Regular', color: '#687076', textAlign: 'right', marginTop: 27 },
  // Настоящая кнопка (как "Посмотреть события" в нативной версии, см.
  // myevents.tsx: emptySheetButton), а не малозаметная текстовая ссылка —
  // раньше тут был красный Text без фона (styles.emptyLink, убран).
  emptyRegisterButton: { backgroundColor: '#111', alignSelf: 'flex-start', paddingVertical: 16, paddingHorizontal: 32, marginBottom: 32 },
  emptyRegisterButtonText: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 14, color: '#FAFAFA' },
  groupHeader: { fontSize: 16, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', marginTop: 8, marginBottom: 12 },
  pastSeparator: { fontSize: 40, lineHeight: 36, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', marginTop: 140, marginBottom: 40 },
  pastSeparatorMobile: { fontSize: 25, lineHeight: 28 },
  // Настоящий список записей (не пустое состояние) — та же асимметричная
  // сетка 403/75/365/266/340, что и emptyRecommendedRow, но без её
  // marginTop:254 на первой строке (список начинается сразу под вкладками,
  // а не после текста "нет записей") — отступ только между строками.
  cardsGridRow: { display: 'grid', gridTemplateColumns: '403fr 75fr 365fr 266fr 340fr', marginBottom: 32 } as any,
  cardsGridRowSpacing: { marginTop: 113 },
  cardMuted: { opacity: 0.45 },
  cardImagePlaceholder: { backgroundColor: '#E5E5E5' },
  cardBody: { paddingTop: 18 },
  cardMeta: { fontSize: 18, lineHeight: 18, fontFamily: 'Gramatika-Regular', color: '#687076' },
  // Размер — как на /events (featuredTitleOne: fontSize:25, lineHeight:25).
  cardTitle: { fontSize: 25, lineHeight: 25, fontFamily: 'Gramatika-Regular', color: '#010101', marginBottom: 27 },
  cardMetaRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', gap: 8 },
  cardMentorName: { fontSize: 18, lineHeight: 18, fontFamily: 'Gramatika-Regular', color: '#687076', marginBottom: 12 },
  cardDateText: { fontSize: 18, lineHeight: 18, fontFamily: 'Gramatika-Regular', color: '#687076' },

  // Формат мобильной карточки — тот же, что на /events (events/index.web.tsx:
  // mobileList/mobileRow/mobileThumb/mobileInfo/mobileTitleText), по просьбе
  // пользователя унифицировать карточки "Мои записи" с /events.
  mobileList: { gap: 28, marginBottom: 24 },
  mobileRow: { flexDirection: 'row', gap: 20 },
  mobileThumb: { height: 120, width: 165, aspectRatio: 649 / 360, backgroundColor: '#E5E5E5' },
  mobileInfo: { flex: 1, justifyContent: 'space-between' },
  mobileAuthor: { fontSize: 10, fontFamily: 'Gramatika-Regular', color: '#010101', opacity: 0.5, marginBottom: 0, lineHeight: 10 },
  // lineHeight:13.3 — в RN это абсолютные px, не множитель как в CSS;
  // 0.95 × fontSize(14) = 13.3.
  mobileTitleText: { fontFamily: 'Gramatika-Regular', color: '#010101', marginTop: 8, fontSize: 14, lineHeight: 13.3 },
  mobileDate: { fontSize: 10, lineHeight: 10, fontFamily: 'Gramatika-Regular', color: '#687076', alignSelf: 'flex-end' },
  textMuted: { opacity: 0.45 },

  mobileVideoBar: { backgroundColor: '#010101', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingVertical: 12, paddingHorizontal: 16, marginTop: 8, marginBottom: 24 },
  mobileVideoBarTextRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  mobileVideoBarIcon: { fontSize: 14 },
  mobileVideoBarText: { flex: 1, fontFamily: 'Gramatika-Regular', fontSize: 12, lineHeight: 16, color: '#fff' },
  mobileVideoBarButton: { backgroundColor: '#fff', paddingVertical: 10, paddingHorizontal: 16 },
  mobileVideoBarButtonText: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 13, color: '#010101' },

  overlay: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.4)', padding: 16 },
  overlayClose: { position: 'absolute', top: 24, right: 24 },
  overlayCloseText: { fontSize: 20, color: '#fff' },

  confirmCard: { width: '100%', maxWidth: 360, backgroundColor: '#fff', padding: 24 },
  confirmTitle: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 25, lineHeight: 28, color: '#010101', textTransform: 'uppercase', marginBottom: 12 },
  confirmText: { fontFamily: 'Gramatika-Regular', fontSize: 18, lineHeight: 22, color: '#687076', marginBottom: 24 },
  confirmBtnOutline: { borderWidth: 1, borderColor: '#1E1E1E', paddingVertical: 12, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  confirmBtnOutlineText: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 18, color: '#010101' },
  confirmBtnDanger: { backgroundColor: '#E02D2D', paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
  confirmBtnDangerText: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 18, color: '#fff' },
  confirmBtnDark: { backgroundColor: '#010101', paddingVertical: 12, alignItems: 'center', justifyContent: 'center' },
  confirmBtnDarkText: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 18, color: '#fff' },

  bookingModalCard: { width: '100%', maxWidth: 420, backgroundColor: '#fff', padding: 24 },
  bookingModalMeta: { fontSize: 18, fontFamily: 'Gramatika-Regular', color: '#687076', marginTop: 4 },
  bookingModalDate: { fontSize: 18, fontFamily: 'Gramatika-Regular', color: '#687076' },
  modalHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  modalTitle: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 25, lineHeight: 23, color: '#010101' },
  modalClose: { fontSize: 20, color: '#010101' },
  modalFooterRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 16 },
  modalCancelText: { fontFamily: 'Gramatika-Regular', fontSize: 18, color: '#687076' },
  modalSaveText: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 18, color: '#E02D2D' },
});
