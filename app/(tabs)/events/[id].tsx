import { TagList } from '@/components/web/tag-list';
import { eventFormatLabel, eventFilterPath } from '@/lib/event-filters';
import * as Clipboard from 'expo-clipboard';
import * as Linking from 'expo-linking';
import { Link, useLocalSearchParams, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import React, { useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Image,
    Modal,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
    useWindowDimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

function openUrl(url: string) {
  if (Platform.OS === 'web') {
    (globalThis as any).window?.open(url, '_blank', 'noopener,noreferrer');
  } else {
    Linking.openURL(url);
  }
}

import { API_BASE, endpoints } from '@/constants/env';
import { fetchPaymentBindingCallback, getPaymentMethods, type PaymentMethod } from '@/lib/api/student-payments';
import { getPublicTutorList } from '@/lib/api/tutor';
import { getAuthRole, getAuthToken } from '@/lib/auth';
import { authedFetch } from '@/lib/authed-fetch';
import { isRegisteredOnEventItem, parseFeedItems, unwrapApiData } from '@/lib/event-feed';
import { buildJitsiUrl, openJitsi } from '@/lib/jitsi';

function resolveUrl(url: unknown): string | null {
  if (!url || typeof url !== 'string') return null;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return `${API_BASE}${url}`;
}

const OFERTA_URL = Platform.OS === 'web' ? '/oferta.pdf' : 'https://platformaapp.ru/oferta.pdf';
const CONF_URL   = Platform.OS === 'web' ? '/conf.pdf'   : 'https://platformaapp.ru/conf.pdf';

// ─── Types ───────────────────────────────────────────────────────────────────

type EventDetail = {
  id: string;
  title: string;
  description?: string;
  datetimeStart?: string;
  price?: number;
  coverUrl?: string | null;
  mentor?: { id: string; name: string; avatarUrl?: string | null; bio?: string; shortBio?: string };
  status?: string;
  isRegistered?: boolean;
  isPaid?: boolean;
  maxParticipants?: number;
  registeredCount?: number;
  tags?: string[];
  format?: string;
  // Video conference fields
  canJoin?: boolean;
  videoRoom?: { url?: string | null; moderatorUrl?: string | null };
  recordingUrl?: string | null;
  currentUserParticipation?: {
    status?: string;       // "registered" | "pending" | "attended"
    paymentStatus?: string; // "paid" | "pending"
    createdAt?: string;
  };
};

type FeedItem = {
  id: string;
  title: string;
  description?: string;
  datetimeStart?: string;
  price?: number;
  coverUrl?: string | null;
  mentor?: { id: string; name: string; avatarUrl?: string | null };
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Normalize raw API response (snake_case + various nesting) into EventDetail */
function normalizeEvent(raw: Record<string, unknown>): EventDetail {
  // Unwrap { data: { ... } } or { event: { ... } } envelope
  const unwrapped = unwrapApiData<Record<string, unknown>>(raw) ?? raw;

  const r = unwrapped as Record<string, unknown>;

  const datetimeStart =
    (r.datetimeStart as string) ??
    (r.datetime_start as string) ??
    (r.startAt as string) ??
    (r.start_at as string) ??
    undefined;

  const price =
    typeof r.price === 'number' ? r.price :
    typeof (r as any).price === 'string' ? parseFloat((r as any).price) :
    undefined;

  // Mentor / teacher
  const mentorRaw = (r.mentor ?? r.teacher ?? r.tutor) as Record<string, unknown> | undefined;
  const mentor = mentorRaw ? (() => {
    const userRaw = (mentorRaw.user ?? mentorRaw.profile) as Record<string, unknown> | undefined;
    const avatarUrl = resolveUrl(
      mentorRaw.avatarUrl ?? mentorRaw.avatar_url ??
      mentorRaw.photo ?? mentorRaw.image ?? mentorRaw.picture ??
      mentorRaw.profilePhoto ?? mentorRaw.profile_photo ??
      mentorRaw.profileImage ?? mentorRaw.profile_image ??
      // also check top-level fields that some backends return flattened
      r.mentorAvatarUrl ?? r.mentor_avatar_url ?? r.tutorAvatarUrl ?? r.tutor_avatar_url ??
      // nested user object inside mentor
      userRaw?.avatarUrl ?? userRaw?.avatar_url ?? userRaw?.photo ?? userRaw?.image,
    );
    return {
      id: String(mentorRaw.id ?? mentorRaw.userId ?? mentorRaw.user_id ?? ''),
      name: String(mentorRaw.name ?? mentorRaw.fullName ?? mentorRaw.full_name ?? mentorRaw.displayName ?? ''),
      avatarUrl,
      bio: (mentorRaw.bio ?? mentorRaw.description ?? mentorRaw.about ?? '') as string,
      shortBio: (mentorRaw.shortBio ?? mentorRaw.short_bio ?? '') as string,
    };
  })() : undefined;

  // Cover image
  const coverUrl = resolveUrl(r.coverUrl ?? r.cover_url ?? r.imageUrl ?? r.image_url ?? r.cover);

  // Payment status + participation (extract before isRegistered so we can use it)
  const cupRaw = (r.currentUserParticipation ?? r.current_user_participation) as Record<string, unknown> | undefined;
  const currentUserParticipation = cupRaw ? {
    status: (cupRaw.status as string) ?? undefined,
    paymentStatus: (cupRaw.paymentStatus ?? cupRaw.payment_status) as string | undefined,
    createdAt: (cupRaw.createdAt ?? cupRaw.created_at ?? cupRaw.registeredAt ?? cupRaw.registered_at) as string | undefined,
  } : undefined;

  // Registration flag — check both top-level fields and current_user_participation
  // payment_status "pending" also means registered (payment in processing)
  const cupStatus = currentUserParticipation?.status?.toLowerCase();
  const cupPayStatus = currentUserParticipation?.paymentStatus?.toLowerCase();
  const registeredFromCup = cupStatus
    ? ['registered', 'confirmed', 'active', 'paid', 'attended', 'completed', 'pending'].includes(cupStatus)
    : (['paid', 'pending'].includes(cupPayStatus ?? ''));
  const isRegistered = isRegisteredOnEventItem(r) || registeredFromCup;

  const isPaid =
    currentUserParticipation?.paymentStatus?.toLowerCase() === 'paid' ||
    Boolean(r.isPaid ?? r.is_paid);

  // Video room
  const vrRaw = (r.videoRoom ?? r.video_room) as Record<string, unknown> | undefined;
  const videoRoom = vrRaw ? {
    url: (vrRaw.url ?? null) as string | null,
    moderatorUrl: (vrRaw.moderatorUrl ?? vrRaw.moderator_url ?? null) as string | null,
  } : undefined;

  const canJoin = Boolean(r.canJoin ?? r.can_join ?? false);
  const recordingUrl = (r.recordingUrl ?? r.recording_url ?? null) as string | null;

  return {
    id: String(r.id ?? ''),
    title: String(r.title ?? ''),
    tags: Array.isArray(r.tags) ? r.tags as string[] : [],
    format: eventFormatLabel((r.category ?? r.format) as string),
    description: (r.description as string) ?? undefined,
    datetimeStart,
    price,
    coverUrl,
    mentor,
    status: (r.status as string) ?? undefined,
    isRegistered,
    isPaid,
    maxParticipants: typeof r.maxParticipants === 'number' ? r.maxParticipants
      : typeof r.max_participants === 'number' ? r.max_participants : undefined,
    registeredCount: typeof r.registeredCount === 'number' ? r.registeredCount
      : typeof r.registered_count === 'number' ? r.registered_count : undefined,
    canJoin,
    videoRoom,
    recordingUrl,
    currentUserParticipation,
  };
}

const MONTHS_GEN = ['января','февраля','марта','апреля','мая','июня','июля','августа','сентября','октября','ноября','декабря'];

function formatDatetime(iso?: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const day = d.getDate();
    const month = MONTHS_GEN[d.getMonth()];
    const hh = d.getHours();
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${day} ${month} ${hh}:${mm}`;
  } catch { return iso ?? ''; }
}

function formatPrice(price?: number): string {
  if (price == null) return '';
  if (price === 0) return 'Бесплатно';
  return `${price.toLocaleString('ru-RU')} Р`;
}

// ─── Screen ───────────────────────────────────────────────────────────────────

// Module-level store — survives component remount (e.g. deep-link navigation after 3DS)
let _pendingYookassaPaymentId: string | null = null;

/** Web: redirect to confirmation URL in the same tab (required for YooKassa payment flow). */
function redirectToPaymentUrl(url: string): void {
  if (Platform.OS === 'web') {
    (globalThis as any).window.location.href = url;
  }
}

/** Store/restore yookassaPaymentId in localStorage before YooKassa redirect. */
// Payments older than this are considered stale — registration is auto-cancelled
const STALE_PAYMENT_MS = 2 * 60 * 60 * 1000; // 2 hours

function savePaymentIdToSession(paymentId: string, eventId: string): void {
  if (Platform.OS !== 'web') return;
  try {
    const ls = (globalThis as any).localStorage;
    if (!ls) return;
    ls.setItem('pending_payment_id', paymentId);
    ls.setItem('pending_payment_event_id', eventId);
    ls.setItem('pending_payment_initiated_at', String(Date.now()));
  } catch { /* ignore quota/privacy errors */ }
}
function loadPaymentIdFromSession(eventId: string): string | null {
  if (Platform.OS !== 'web') return null;
  try {
    const ls = (globalThis as any).localStorage;
    if (!ls) return null;
    if (ls.getItem('pending_payment_event_id') !== eventId) return null;
    return ls.getItem('pending_payment_id') ?? null;
  } catch { return null; }
}
function loadPaymentInitiatedAt(eventId: string): number | null {
  if (Platform.OS !== 'web') return null;
  try {
    const ls = (globalThis as any).localStorage;
    if (!ls) return null;
    if (ls.getItem('pending_payment_event_id') !== eventId) return null;
    const raw = ls.getItem('pending_payment_initiated_at');
    if (!raw) return null;
    const n = parseInt(raw, 10);
    return Number.isFinite(n) ? n : null;
  } catch { return null; }
}
function clearPaymentIdFromSession(): void {
  if (Platform.OS !== 'web') return;
  try {
    const ls = (globalThis as any).localStorage;
    if (!ls) return;
    ls.removeItem('pending_payment_id');
    ls.removeItem('pending_payment_event_id');
    ls.removeItem('pending_payment_initiated_at');
  } catch { /* ignore */ }
}

export default function EventDetailScreen() {
  const router = useRouter();
  const { id, payment } = useLocalSearchParams<{ id: string; payment?: string }>();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const [event, setEvent] = useState<EventDetail | null>(null);
  const [otherEvents, setOtherEvents] = useState<FeedItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);

  const [isCardModalVisible, setCardModalVisible] = useState(false);
  const [isCardModalDoneVisible, setCardModalDoneVisible] = useState(false);
  const [isDonePaymentPending, setDonePaymentPending] = useState(false);
  const [isDoneFree, setIsDoneFree] = useState(false);
  const [isPollingPayment, setIsPollingPayment] = useState(false);
  const [isJoinBlockedVisible, setJoinBlockedVisible] = useState(false);
  const [isLinkTutorVisible, setLinkTutorVisible] = useState(false);
  const [isShareEventVisible, setShareEventVisible] = useState(false);
  const [isShareCopied, setIsShareCopied] = useState(false);
  const [isPaying, setIsPaying] = useState(false);
  const [payError, setPayError] = useState('');
  const [isPaymentFailedModalVisible, setPaymentFailedModalVisible] = useState(false);
  const [isJoining, setIsJoining] = useState(false);
  const [joinErrorMessage, setJoinErrorMessage] = useState('');
  const [isJoinErrorVisible, setJoinErrorVisible] = useState(false);
  const [isCancellingStalePayment, setIsCancellingStalePayment] = useState(false);

  // Kept in sync with module-level _pendingYookassaPaymentId
  const yookassaPaymentIdRef = React.useRef<string | null>(_pendingYookassaPaymentId);

  // On web: restore payment ID from localStorage (survives YooKassa redirect)
  useEffect(() => {
    if (!id) return;
    const stored = loadPaymentIdFromSession(id);
    if (stored && !yookassaPaymentIdRef.current) {
      _pendingYookassaPaymentId = stored;
      yookassaPaymentIdRef.current = stored;
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const loadEvent = async (active: { value: boolean }) => {
    try {
      // Public requests — no auth header (backend rejects auth on public routes)
      const [detailRes, feedRes] = await Promise.allSettled([
        fetch(`${endpoints.events}/${id}`),
        fetch(endpoints.eventsFeed),
      ]);

      if (detailRes.status === 'fulfilled' && detailRes.value.ok) {
        const raw = await detailRes.value.json();
        const normalized = normalizeEvent(raw as Record<string, unknown>);

        // Enrich mentor shortBio + avatarUrl from public tutor sources
        if (normalized.mentor?.id) {
          try {
            const mid = normalized.mentor.id;
            let enriched = false;

            // Source 1: /api/users/tutors — dedicated public tutors list
            const tutorsRes = await fetch(endpoints.tutors).catch(() => null);
            if (tutorsRes?.ok) {
              const raw = await tutorsRes.json().catch(() => null);
              const arr: any[] = Array.isArray(raw) ? raw
                : Array.isArray(raw?.data) ? raw.data
                : Array.isArray(raw?.items) ? raw.items : [];
              const t = arr.find((u: any) => String(u.id ?? '') === mid);
              if (t) {
                const sb = t.shortBio ?? t.short_bio ?? t.tagline ?? t.role ?? t.position ?? t.headline ?? '';
                normalized.mentor = {
                  ...normalized.mentor,
                  avatarUrl: normalized.mentor.avatarUrl ?? resolveUrl(t.avatarUrl ?? t.avatar_url ?? t.photo),
                  shortBio: normalized.mentor.shortBio || sb,
                  bio: normalized.mentor.bio || t.bio || '',
                };
                enriched = true;
              }
            }

            // Source 2: /api/users — full users list (same as mentor profile page uses)
            if (!enriched || !normalized.mentor.shortBio) {
              const tutorList = await getPublicTutorList();
              const tutor = tutorList.find((t) => t.id === mid) as any;
              if (tutor) {
                normalized.mentor = {
                  ...normalized.mentor,
                  avatarUrl: normalized.mentor.avatarUrl ?? tutor.avatarUrl ?? null,
                  shortBio: normalized.mentor.shortBio || tutor.shortBio || tutor.short_bio || '',
                  bio: normalized.mentor.bio || tutor.bio || '',
                };
              }
            }
          } catch { /* ignore */ }
        }

        if (active.value) setEvent(normalized);
      }

      if (feedRes.status === 'fulfilled' && feedRes.value.ok) {
        const d = await feedRes.value.json();
        const items: FeedItem[] = parseFeedItems(d) as FeedItem[];
        if (active.value) setOtherEvents(items.filter((e) => e.id !== id).slice(0, 4));
      }

      // Overlay user-specific registration state (authenticated request to a private endpoint)
      const token = await getAuthToken();
      if (token && active.value) {
        const { getUserProfile } = await import('@/lib/auth');
        const profile = await getUserProfile().catch(() => null);
        if (active.value && profile?.id) setCurrentUserId(profile.id);

        // Fetch the same event with auth to get current_user_participation
        const authRes = await fetch(`${endpoints.events}/${id}`, {
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => null);
        if (authRes?.ok && active.value) {
          const raw = await authRes.json();
          const normalized = normalizeEvent(raw as Record<string, unknown>);

          // Re-apply enrichment: shortBio + avatar must survive auth re-fetch
          if (normalized.mentor?.id && (!normalized.mentor.avatarUrl || !normalized.mentor.shortBio)) {
            try {
              const mid = normalized.mentor.id;
              const tutorsRes = await fetch(endpoints.tutors).catch(() => null);
              if (tutorsRes?.ok) {
                const raw = await tutorsRes.json().catch(() => null);
                const arr: any[] = Array.isArray(raw) ? raw
                  : Array.isArray(raw?.data) ? raw.data
                  : Array.isArray(raw?.items) ? raw.items : [];
                const t = arr.find((u: any) => String(u.id ?? '') === mid);
                if (t) {
                  const sb = t.shortBio ?? t.short_bio ?? t.tagline ?? t.role ?? t.position ?? t.headline ?? '';
                  normalized.mentor = {
                    ...normalized.mentor,
                    avatarUrl: normalized.mentor.avatarUrl ?? resolveUrl(t.avatarUrl ?? t.avatar_url ?? t.photo),
                    shortBio: normalized.mentor.shortBio || sb,
                    bio: normalized.mentor.bio || t.bio || '',
                  };
                }
              }
              if (!normalized.mentor.shortBio) {
                const tutorList = await getPublicTutorList();
                const tutor = tutorList.find((t) => t.id === mid) as any;
                if (tutor) {
                  normalized.mentor = {
                    ...normalized.mentor,
                    avatarUrl: normalized.mentor.avatarUrl ?? tutor.avatarUrl ?? null,
                    shortBio: normalized.mentor.shortBio || tutor.shortBio || tutor.short_bio || '',
                  };
                }
              }
            } catch { /* ignore */ }
          }

          if (active.value) setEvent(normalized);
        }
      }
    } catch { /* ignore */ } finally {
      if (active.value) setLoading(false);
    }
  };

  useEffect(() => {
    if (!id) return;
    const active = { value: true };
    loadEvent(active);
    return () => { active.value = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // After YooKassa redirects back with ?payment=callback — poll GET /api/student/payments/callback
  useEffect(() => {
    if (!id || payment !== 'callback') return;

    let stopped = false;
    const POLL_INTERVAL_MS = 3000;
    const POLL_TIMEOUT_MS = 60000;
    const startMs = Date.now();

    setIsPollingPayment(true);

    const poll = async () => {
      if (stopped) return;
      const paymentId = yookassaPaymentIdRef.current ?? _pendingYookassaPaymentId;

      // No payment ID stored — fall back to event status endpoint
      if (!paymentId) {
        const { status } = await fetchPaymentStatus(id);
        if (!stopped) {
          if (status === 'paid') {
            clearPaymentIdFromSession();
            const active = { value: true };
            await loadEvent(active);
            setDonePaymentPending(false);
            setIsDoneFree(false);
            setCardModalDoneVisible(true);
          } else if (status === 'failed') {
            clearPaymentIdFromSession();
            setPaymentFailedModalVisible(true);
          }
          setIsPollingPayment(false);
        }
        return;
      }

      try {
        const result = await fetchPaymentBindingCallback(paymentId);
        if (stopped) return;

        const s = (result.status ?? '').toLowerCase();
        if (s === 'succeeded' || s === 'paid' || s === 'success') {
          _pendingYookassaPaymentId = null;
          yookassaPaymentIdRef.current = null;
          clearPaymentIdFromSession();
          const active = { value: true };
          await loadEvent(active);
          setIsPollingPayment(false);
          setDonePaymentPending(false);
          setIsDoneFree(false);
          setCardModalDoneVisible(true);
          return;
        }

        if (s === 'failed' || s === 'canceled' || s === 'cancelled') {
          _pendingYookassaPaymentId = null;
          yookassaPaymentIdRef.current = null;
          clearPaymentIdFromSession();
          setIsPollingPayment(false);
          setPaymentFailedModalVisible(true);
          return;
        }

        // pending — keep polling until timeout
        if (Date.now() - startMs < POLL_TIMEOUT_MS) {
          setTimeout(poll, POLL_INTERVAL_MS);
        } else {
          // Timed out — show payment as pending (user can refresh)
          setIsPollingPayment(false);
          setEvent((prev) => prev ? {
            ...prev,
            isRegistered: true,
            isPaid: false,
            currentUserParticipation: { status: 'pending', paymentStatus: 'pending' },
          } : prev);
        }
      } catch {
        if (!stopped) setIsPollingPayment(false);
      }
    };

    poll();
    return () => { stopped = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, payment]);

  // Auto-cancel stale pending payments so the user can pay again.
  // Staleness is computed from `event` (state) to avoid TDZ — isPaymentStale
  // is declared after the if(!event) guard and cannot be used in a dep array.
  useEffect(() => {
    if (!event || event.isPaid || !event.isRegistered || isPollingPayment || isCancellingStalePayment || !id) return;
    if (event.currentUserParticipation?.paymentStatus !== 'pending') return;
    const cupCreatedAt = event.currentUserParticipation?.createdAt;
    const initiatedMs = cupCreatedAt
      ? new Date(cupCreatedAt).getTime()
      : loadPaymentInitiatedAt(id);
    const isStale = initiatedMs === null || (Date.now() - initiatedMs) > STALE_PAYMENT_MS;
    if (!isStale) return;
    cancelStalePayment(id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event, id, isPollingPayment, isCancellingStalePayment]);

  // ─── Helpers ─────────────────────────────────────────────────────────────

  /**
   * GET /api/student/payments/event/:id/status?yookassa_payment_id=<ID>
   * yookassa_payment_id is required by backend to sync status with YooKassa.
   */
  const fetchPaymentStatus = async (
    eventId: string,
    paymentId?: string | null,
  ): Promise<{ status: 'paid' | 'pending' | 'failed' | null; confirmationUrl?: string }> => {
    const token = await getAuthToken();
    if (!token) return { status: null };
    try {
      const effectiveId = paymentId ?? yookassaPaymentIdRef.current ?? _pendingYookassaPaymentId;
      const params = new URLSearchParams();
      if (effectiveId) params.set('yookassa_payment_id', effectiveId);
      const qs = params.toString() ? `?${params.toString()}` : '';
      const res = await fetch(
        `${endpoints.studentPaymentEventStatusBase}/${eventId}/status${qs}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (!res.ok) return { status: null };
      const data = await res.json();
      if (!data?.success) return { status: null };
      const s = (data.paymentStatus as string)?.toLowerCase();
      const confirmationUrl: string | undefined =
        data.confirmation_url ?? data.confirmationUrl ?? data.redirect_url ?? undefined;
      if (s === 'paid') return { status: 'paid' };
      if (s === 'failed') return { status: 'failed' };
      return { status: 'pending', confirmationUrl };
    } catch {
      return { status: null };
    }
  };

  /** Poll payment status every 5s (up to 2 min). Opens 3DS browser if confirmationUrl appears. */
  const pollUntilPaid = async (eventId: string) => {
    setIsPollingPayment(true);
    const INTERVAL = 5000;
    const MAX = 24; // 24 × 5s = 120s
    try {
      for (let i = 0; i < MAX; i++) {
        await new Promise((r) => setTimeout(r, INTERVAL));
        const { status, confirmationUrl } = await fetchPaymentStatus(eventId);
        if (status === 'paid') {
          _pendingYookassaPaymentId = null;
          yookassaPaymentIdRef.current = null;
          clearPaymentIdFromSession();
          const active = { value: true };
          await loadEvent(active);
          return;
        }
        if (status === 'failed') {
          _pendingYookassaPaymentId = null;
          yookassaPaymentIdRef.current = null;
          clearPaymentIdFromSession();
          setEvent((prev) => prev ? {
            ...prev,
            isPaid: false,
            currentUserParticipation: { status: 'failed', paymentStatus: 'failed' },
          } : prev);
          setIsPollingPayment(false);
          setPaymentFailedModalVisible(true);
          return;
        }
        // 3DS required: open confirmation page, then re-check status immediately
        if (confirmationUrl) {
          setIsPollingPayment(false);
          if (Platform.OS === 'web') {
            redirectToPaymentUrl(confirmationUrl);
            return;
          }
          await WebBrowser.openBrowserAsync(confirmationUrl);
          setIsPollingPayment(true);
          const { status: afterStatus } = await fetchPaymentStatus(eventId);
          if (afterStatus === 'paid') {
            _pendingYookassaPaymentId = null;
            yookassaPaymentIdRef.current = null;
            clearPaymentIdFromSession();
            const active = { value: true };
            await loadEvent(active);
            return;
          }
          if (afterStatus === 'failed') {
            _pendingYookassaPaymentId = null;
            yookassaPaymentIdRef.current = null;
            clearPaymentIdFromSession();
            setEvent((prev) => prev ? {
              ...prev,
              isPaid: false,
              currentUserParticipation: { status: 'failed', paymentStatus: 'failed' },
            } : prev);
            setIsPollingPayment(false);
            setPaymentFailedModalVisible(true);
            return;
          }
          // Still pending after 3DS — continue polling
        }
      }
      // Polling timed out — payment still pending on backend side.
    } finally {
      setIsPollingPayment(false);
    }
  };

  // ─── Handlers ────────────────────────────────────────────────────────────

  async function handleLinkNow() {
    const token = await getAuthToken();
    if (!token) { router.push(`/login?redirect=/events/${id}` as any); return; }
    setCardModalVisible(true);
    setIsShareCopied(false);
    setPayError('');
  }

  // Free events (price 0) register in one tap — no point showing the "Оплатить"
  // card modal when there's nothing to pay.
  async function handleFreeRegister() {
    const token = await getAuthToken();
    if (!token) { router.push(`/login?redirect=/events/${id}` as any); return; }
    setPayError('');
    await handleGetPay();
  }

  function handleLinkTutor() { setLinkTutorVisible(true); }
  function handleShareEventTutor() { setIsShareCopied(false); setShareEventVisible(true); }

  async function handleGetPay() {
    if (isPaying || !event) return;
    setIsPaying(true);
    setPayError('');
    try {
      const [token, , cards] = await Promise.all([
        getAuthToken(),
        getAuthRole(),
        getPaymentMethods().catch(() => [] as PaymentMethod[]),
      ]);
      if (!token) throw new Error('Для оплаты нужно войти в аккаунт');

      // Send payment_method_id only when a card is already linked.
      // Backend handles the no-card case by returning confirmation_url for YooKassa checkout.
      const defaultCard = cards.find((c) => c.isDefault) ?? cards[0] ?? null;
      const body: Record<string, unknown> = {};
      if (defaultCard) body.payment_method_id = defaultCard.id;

      const res = await fetch(`${endpoints.events}/${event.id}/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        if (res.status === 409) {
          // Already registered — treat as success
          setEvent((prev) => prev ? { ...prev, isRegistered: true, isPaid: true } : prev);
          setCardModalVisible(false);
          setDonePaymentPending(false);
          setIsDoneFree(event.price === 0);
          setCardModalDoneVisible(true);
          return;
        }
        throw new Error(data?.message ?? `Ошибка регистрации (${res.status})`);
      }

      // ── Step 1: free event or card auto-charged — immediate success ──────────
      if (!data?.payment_required) {
        setEvent((prev) => prev ? { ...prev, isRegistered: true, isPaid: true } : prev);
        setCardModalVisible(false);
        setDonePaymentPending(false);
        setIsDoneFree(event.price === 0);
        setCardModalDoneVisible(true);
        return;
      }

      // ── Step 2: payment required — save payment ID then redirect ─────────────
      const yid: string | null =
        data?.yookassa_payment_id ?? data?.payment_id ??
        data?.userEvent?.yookassa_payment_id ?? data?.userEvent?.payment_id ?? null;
      if (yid) {
        yookassaPaymentIdRef.current = yid;
        _pendingYookassaPaymentId = yid;
        // Save to localStorage so callback page can retrieve it after redirect
        savePaymentIdToSession(yid, event.id);
      }

      const confirmUrl: string | null =
        data?.confirmation_url ?? data?.confirmationUrl ??
        data?.redirect_url ?? data?.userEvent?.confirmation_url ??
        data?.userEvent?.redirect_url ?? null;

      if (confirmUrl) {
        setCardModalVisible(false);
        if (Platform.OS === 'web') {
          // Web: redirect in same tab; returns to /events/:id?payment=callback
          redirectToPaymentUrl(confirmUrl);
          return;
        }
        // Native: open in-app browser, then check status
        await WebBrowser.openBrowserAsync(confirmUrl);
        const { status: afterStatus } = await fetchPaymentStatus(event.id, yid);
        if (afterStatus === 'paid') {
          _pendingYookassaPaymentId = null;
          yookassaPaymentIdRef.current = null;
          clearPaymentIdFromSession();
          const active = { value: true };
          await loadEvent(active);
          return;
        }
        if (afterStatus === 'failed') {
          _pendingYookassaPaymentId = null;
          yookassaPaymentIdRef.current = null;
          clearPaymentIdFromSession();
          setPaymentFailedModalVisible(true);
          return;
        }
        pollUntilPaid(event.id);
        return;
      }

      // ── Step 3: payment required but no URL — backend error ───────────────────
      throw new Error(data?.payment_error ?? data?.message ?? 'Ошибка оплаты: не получена ссылка для оплаты');
    } catch (e: any) {
      const rawMessage = e?.message ?? 'Не удалось зарегистрироваться';
      const message = rawMessage.toLowerCase().includes('token expired') ? 'Авторизуйтесь заново' : rawMessage;
      setPayError(message);
      setPaymentFailedModalVisible(true);
    } finally {
      setIsPaying(false);
    }
  }

  async function handleJoin() {
    if (isJoining || !event) return;
    setIsJoining(true);
    try {
      const res = await authedFetch(`${endpoints.events}/${event.id}/join`);
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        const url = data?.join_url ?? data?.joinUrl ?? data?.url;
        if (url) { await openJitsi(url, { title: event.title }); return; }
      }
      if (res.status === 403) {
        const errData = await res.json().catch(() => ({}));
        const msg: string = (errData?.message ?? errData?.error ?? '').toLowerCase();
        if (msg.includes('оплата не прошла') || msg.includes('payment failed') || msg.includes('payment_failed')) {
          setPaymentFailedModalVisible(true);
        } else {
          setJoinBlockedVisible(true);
        }
        return;
      }
      if (res.status === 404) {
        const errData = await res.json().catch(() => ({}));
        setJoinErrorMessage(errData?.message ?? 'Видеокомната не найдена. Попробуйте позже или обратитесь к организатору.');
        setJoinErrorVisible(true);
        return;
      }
      // Fallback 1: video_room.url from event detail
      const backendUrl = event.videoRoom?.url;
      if (backendUrl) { await openJitsi(backendUrl, { title: event.title }); return; }
      // Fallback 2: deterministic meet.jit.si room
      await openJitsi(buildJitsiUrl('event', event.id), { title: event.title });
    } catch { /* ignore */ } finally {
      setIsJoining(false);
    }
  }

  function handleCloseCard() {
    setCardModalDoneVisible(false);
    router.replace('/(tabs)/events');
  }

  // Cancel stale pending payment and let the user pay again
  async function cancelStalePayment(eventId: string) {
    setIsCancellingStalePayment(true);
    try {
      const attempts = [
        () => authedFetch(`${endpoints.events}/${eventId}/registration`, { method: 'DELETE' }),
        () => authedFetch(`${endpoints.events}/${eventId}/cancel`, { method: 'POST' }),
        () => authedFetch(`${endpoints.studentBookings}/${eventId}`, { method: 'DELETE' }),
        () => authedFetch(`${endpoints.events}/${eventId}/unregister`, { method: 'POST' }),
      ];
      let res = await attempts[0]();
      if (res.status === 404 || res.status === 405) {
        for (const attempt of attempts.slice(1)) {
          res = await attempt();
          if (res.status !== 404 && res.status !== 405) break;
        }
      }
      clearPaymentIdFromSession();
      // Reload event so isRegistered / paymentStatus reflect cancellation
      const active = { value: true };
      await loadEvent(active);
    } catch { /* ignore — user can retry manually */ } finally {
      setIsCancellingStalePayment(false);
    }
  }

  const eventUrl = `https://platformaapp.ru/events/${id}`;
  const handleCopyLink = async () => {
    await Clipboard.setStringAsync(eventUrl);
    setIsShareCopied(true);
  };

  // ─── Loading / not-found ─────────────────────────────────────────────────

  if (loading) {
    return (
      <View style={[styles.container, styles.centered]}>
        <ActivityIndicator size="large" color="#181818" />
      </View>
    );
  }

  if (!event) {
    return (
      <View style={styles.container}>
        <Pressable style={[styles.backButton, { top: insets.top + 12 }]} onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)/events')}>
          <Svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <Path d="M17.1436 21.9004L7.22266 12.0103L17.1436 2.09918" stroke="#181818"/>
          </Svg>
        </Pressable>
        <Text style={styles.errorText}>Событие не найдено</Text>
      </View>
    );
  }

  const isOwnEvent = currentUserId != null && event.mentor?.id === currentUserId;
  const paymentPending =
    event.isRegistered &&
    !event.isPaid &&
    event.currentUserParticipation?.paymentStatus === 'pending';

  // Determine if the pending payment is stale (older than threshold).
  // Priority: createdAt from backend → stored timestamp in session → no timestamp = treat as stale.
  const paymentStaleMs: number | null = (() => {
    if (!paymentPending) return null;
    const cupCreatedAt = event.currentUserParticipation?.createdAt;
    if (cupCreatedAt) return new Date(cupCreatedAt).getTime();
    const stored = id ? loadPaymentInitiatedAt(id) : null;
    if (stored) return stored;
    return null; // unknown age
  })();
  const isPaymentStale = paymentPending && (
    paymentStaleMs === null || // no timestamp at all — likely old, treat as stale
    (Date.now() - paymentStaleMs) > STALE_PAYMENT_MS
  );

  const MEETING_DURATION_MS = 90 * 60 * 1000;
  const eventStartMs = event.datetimeStart ? new Date(event.datetimeStart).getTime() : null;
  const isEventOver = eventStartMs !== null && Date.now() > eventStartMs + MEETING_DURATION_MS;

  // Show join button for registered participants/owner only while event hasn't ended.
  // 90-minute window after start matches the backend's own join guard.
  const canJoinEffective = !paymentPending && !isEventOver && (event.isRegistered || isOwnEvent);

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.contentContainer}>
      <Pressable style={[styles.backButton, { top: insets.top + 12 }]} onPress={() => router.replace('/(tabs)/events')}>
        <Svg width="24" height="24" viewBox="0 0 24 24" fill="none">
          <Path d="M17.1436 21.9004L7.22266 12.0103L17.1436 2.09918" stroke="#181818"/>
        </Svg>
      </Pressable>

      {/* Main Event Card */}
      <View style={[styles.mainCard, { marginTop: insets.top + 60 }]}>
        {event.coverUrl ? (
          <Image source={{ uri: event.coverUrl }} style={styles.mainImage} resizeMode="cover" />
        ) : (
          <View style={[styles.mainImage, styles.mainImagePlaceholder]} />
        )}
        <View style={styles.mainCardBody}>
          <Text style={styles.mainTitle}>{event.title}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 4, marginBottom: 16 }}>
            {event.format ? <Pressable onPress={() => router.push(eventFilterPath('format', event.format!) as any)}><Text>{event.format}</Text></Pressable> : null}
            <TagList tags={event.tags} onTagPress={t => router.push(eventFilterPath('tag', t) as any)} />
          </View>
          {event.description ? (
            <Text style={styles.mainDescription}>{event.description}</Text>
          ) : null}
        </View>
        <View style={styles.mainFooter}>
          <Text style={styles.mainFooterTime}>{formatDatetime(event.datetimeStart)}</Text>
          {event.price != null ? (
            <View style={styles.mainPriceContainer}>
              <Text style={styles.mainFooterPrice}>{formatPrice(event.price)}</Text>
            </View>
          ) : null}
        </View>
      </View>

      {/* Join / Recording / Register button */}
      {event.recordingUrl ? (
        // Event ended — show recording
        <Pressable
          style={styles.joinButton}
          onPress={() => Linking.openURL(event.recordingUrl!)}
        >
          <Text style={styles.joinButtonText}>Смотреть запись</Text>
        </Pressable>
      ) : canJoinEffective ? (
        // Event is live (or starts in <15 min) — show join button
        <Pressable
          style={[styles.joinButton, isJoining && styles.joinButtonDisabled]}
          onPress={handleJoin}
          disabled={isJoining}
        >
          {isJoining ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <Text style={styles.joinButtonText}>Войти в конференцию</Text>
          )}
        </Pressable>
      ) : isOwnEvent ? (
        <View style={[styles.registerButton, styles.registerButtonDisabled]}>
          <Text style={styles.registerButtonText}>Вы не можете зарегистрироваться на своё мероприятие</Text>
        </View>
      ) : event.isRegistered ? (
        <View style={[styles.registerButton, styles.registerButtonDisabled]}>
          <Text style={styles.registerButtonText}>Вы уже зарегистрированы</Text>
        </View>
      ) : Platform.OS === 'ios' ? (
        // iOS: open external Safari to avoid Apple's 30% IAP commission.
        // Cannot use WebBrowser (SFSafariViewController) — the website
        // redirects unauthenticated users, causing a blank-page loop there.
        <Pressable
          style={styles.registerButton}
          onPress={() => Linking.openURL(`https://platformaapp.ru/events/${id}`)}
        >
          <Text style={styles.registerButtonText}>Зарегистрироваться</Text>
        </Pressable>
      ) : event.price === 0 ? (
        // Free event — register immediately, skip the "Оплатить" card modal.
        <Pressable
          style={[styles.registerButton, isPaying && styles.registerButtonDisabled]}
          onPress={handleFreeRegister}
          disabled={isPaying}
        >
          {isPaying ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <Text style={styles.registerButtonText}>Зарегистрироваться</Text>
          )}
        </Pressable>
      ) : (
        <Pressable style={styles.registerButton} onPress={handleLinkNow}>
          <Text style={styles.registerButtonText}>Зарегистрироваться</Text>
        </Pressable>
      )}
      {event.price === 0 && payError ? <Text style={styles.payErrorText}>{payError}</Text> : null}

      {/* Payment pending notice */}
      {paymentPending ? (
        <View style={styles.paymentPendingBadge}>
          <Text style={styles.paymentPendingText}>
            {isPollingPayment
              ? 'Ожидаем подтверждения оплаты...'
              : isCancellingStalePayment
                ? 'Отменяем устаревший платёж...'
                : isPaymentStale
                  ? 'Платёж не был подтверждён'
                  : 'Оплата в обработке'}
          </Text>
          {!isPollingPayment && !isCancellingStalePayment && (
            isPaymentStale ? (
              <Pressable
                style={styles.paymentPendingRetry}
                onPress={() => id && cancelStalePayment(id)}
              >
                <Text style={styles.paymentPendingRetryText}>Отменить и оплатить снова</Text>
              </Pressable>
            ) : (
              <Pressable
                style={styles.paymentPendingRetry}
                onPress={() => { const a = { value: true }; loadEvent(a); }}
              >
                <Text style={styles.paymentPendingRetryText}>Обновить статус</Text>
              </Pressable>
            )
          )}
        </View>
      ) : null}

      {/* Curator Section */}
      {event.mentor && (
        <View style={styles.curatorSection}>
          <Pressable
            style={styles.curatorSectionWrapper}
            onPress={() => event.mentor?.id ? router.push(`/(tabs)/explore/${event.mentor.id}` as any) : undefined}
          >
            {event.mentor.avatarUrl ? (
              <Image source={{ uri: event.mentor.avatarUrl }} style={styles.curatorAvatar} />
            ) : (
              <View style={[styles.curatorAvatar, styles.curatorAvatarPlaceholder]} />
            )}
            <View style={styles.curatorNameWrapper}>
              <Text style={styles.curatorName}>{event.mentor.name}</Text>
              {event.mentor.shortBio ? (
                <Text style={styles.curatorRole}>{event.mentor.shortBio}</Text>
              ) : null}
            </View>
          </Pressable>
          {isOwnEvent ? (
            <Pressable style={styles.writeToCuratorButton} onPress={() => event.mentor?.id ? router.push(`/(tabs)/explore/${event.mentor.id}` as any) : undefined}>
              <Text style={styles.writeToCuratorText}>Перейти в профиль</Text>
            </Pressable>
          ) : (
            <Pressable style={styles.writeToCuratorButton} onPress={handleLinkTutor}>
              <Text style={styles.writeToCuratorText}>Написать наставнику</Text>
            </Pressable>
          )}
        </View>
      )}

      {/* Share Button */}
      <Pressable style={styles.shareButton} onPress={handleShareEventTutor}>
        <Text style={styles.shareButtonText}>Поделиться событием</Text>
        <View style={styles.shareButtonIcon}>
          <Svg width="25" height="25" viewBox="0 0 25 25" fill="none">
            <Path d="M16.0961 11.2467H19.7603V22.203H5.10352V11.2467H8.76772M12.4319 2.66064L17.0381 7.26684M12.4319 2.66064L7.82569 7.26684M12.4319 2.66064V15.9086" stroke="#181818"/>
          </Svg>
        </View>
      </Pressable>

      {/* Other Events */}
      {otherEvents.length > 0 && (
        <>
          <Text style={styles.otherEventsTitle}>ДРУГИЕ СОБЫТИЯ</Text>
          {otherEvents.map((item) => (
            <Pressable
              key={item.id}
              style={styles.otherCard}
              onPress={() => router.replace(`/(tabs)/events/${item.id}`)}
            >
              {item.coverUrl ? (
                <Image source={{ uri: item.coverUrl }} style={styles.otherImage} resizeMode="cover" />
              ) : (
                <View style={[styles.otherImage, styles.otherImagePlaceholder]} />
              )}
              <View style={styles.otherCardBody}>
                <Text style={styles.otherCardTitleText}>{item.title}</Text>
                {item.description ? (
                  <Text style={styles.otherDescription} numberOfLines={2}>{item.description}</Text>
                ) : null}
              </View>
              <View style={styles.otherFooter}>
                <Text style={styles.otherFooterTime}>{formatDatetime(item.datetimeStart)}</Text>
                {item.price != null ? (
                  <View style={styles.otherPriceContainer}>
                    <Text style={styles.otherFooterPrice}>{formatPrice(item.price)}</Text>
                  </View>
                ) : null}
              </View>
            </Pressable>
          ))}
        </>
      )}

      {/* ── Modals ─────────────────────────────────────────────────────────── */}

      {/* Registration modal */}
      <Modal transparent animationType="fade" visible={isCardModalVisible} onRequestClose={() => setCardModalVisible(false)}>
        <Pressable style={styles.modalOverlay} onPress={() => setCardModalVisible(false)}>
          <Pressable style={styles.modalSheet} onPress={() => {}}>
            <Text style={styles.modalTitle}>РЕГИСТРАЦИЯ</Text>
            <View style={styles.modalEventCard}>
              <Text style={styles.modalEventTitle}>{event.title}</Text>
              <View style={styles.modalEventFooter}>
                <View style={styles.modalEventCell}>
                  <Text style={styles.modalEventText}>{formatDatetime(event.datetimeStart)}</Text>
                </View>
                <View style={[styles.modalEventCell, styles.modalEventCellRight]}>
                  <Text style={styles.modalEventText}>{formatPrice(event.price)}</Text>
                </View>
              </View>
            </View>
            {payError ? <Text style={styles.payErrorText}>{payError}</Text> : null}
            <Pressable
              style={[styles.modalPayButton, isPaying && styles.modalPayButtonDisabled]}
              onPress={handleGetPay}
              disabled={isPaying}
            >
              <Text style={styles.modalPayButtonText}>{isPaying ? 'Оплата...' : 'Оплатить'}</Text>
            </Pressable>
            <Text style={styles.legalText}>
              {'Нажимая кнопку «Далее», вы принимаете пользовательское, лицензионное и другие важные нам для работы соглашения.'}
            </Text>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Share event modal */}
      <Modal transparent animationType="fade" visible={isShareEventVisible} onRequestClose={() => setShareEventVisible(false)}>
        <Pressable style={styles.modalOverlay} onPress={() => setShareEventVisible(false)}>
          <Pressable style={styles.modalSheet} onPress={() => {}}>
            <Text style={styles.modalTitle}>Поделиться событием</Text>
            <View style={styles.modalEventCard}>
              <Text style={styles.modalEventTitle}>{eventUrl}</Text>
            </View>
            {isShareCopied ? <Text style={styles.shareCopiedText}>Ссылка скопирована</Text> : null}
            <Pressable style={styles.modalPayButton} onPress={handleCopyLink}>
              <Text style={styles.modalPayButtonText}>Скопировать ссылку</Text>
            </Pressable>
            <Pressable style={[styles.writeToCuratorButton, { marginTop: 12 }]} onPress={() => setShareEventVisible(false)}>
              <Text style={styles.writeToCuratorText}>Закрыть</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Payment done / pending modal */}
      <Modal transparent animationType="fade" visible={isCardModalDoneVisible} onRequestClose={() => setCardModalDoneVisible(false)}>
        <Pressable style={styles.modalOverlay} onPress={() => setCardModalDoneVisible(false)}>
          <Pressable style={styles.modalSheet} onPress={() => {}}>
            <Text style={styles.modalTitle}>
              {isDonePaymentPending ? 'Оплата в обработке' : isDoneFree ? 'ВЫ ЗАРЕГИСТРИРОВАНЫ' : 'ОПЛАТА ПРОШЛА'}
            </Text>
            <View style={styles.modalEventCard}>
              <Text style={styles.modalEventTitle}>
                {isDonePaymentPending
                  ? 'Вы успешно зарегистрированы.\n\nОплата обрабатывается — это может занять несколько минут. Вы получите уведомление, когда платёж будет подтверждён.'
                  : isDoneFree
                    ? 'До встречи на событии!'
                    : 'Чек отправили вам на почту.'}
              </Text>
            </View>
            <Pressable style={styles.modalPayButton} onPress={handleCloseCard}>
              <Text style={styles.modalPayButtonText}>Закрыть</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Write to tutor modal */}
      <Modal transparent animationType="fade" visible={isLinkTutorVisible} onRequestClose={() => setLinkTutorVisible(false)}>
        <Pressable style={styles.modalOverlay} onPress={() => setLinkTutorVisible(false)}>
          <Pressable style={styles.modalSheet} onPress={() => {}}>
            <Text style={styles.modalTitle}>Пожалуйста, проводите встречи на платформе</Text>
            <View style={styles.modalEventCard}>
              <Text style={styles.modalEventTitle}>
                Мы оставили вам возможность связаться напрямую и уточнить нужные вопросы, но просим итоговые встречи проводить на нашей платформе.{'\n\n'}Иначе мы обидимся и не будем с вами дружить.
              </Text>
            </View>
            <Link href="https://t.me/p34forma" asChild>
              <Pressable style={styles.modalPayButton}>
                <Text style={styles.modalPayButtonText}>Окей, давайте дружить</Text>
              </Pressable>
            </Link>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Join blocked (payment pending) modal */}
      <Modal transparent animationType="fade" visible={isJoinBlockedVisible} onRequestClose={() => setJoinBlockedVisible(false)}>
        <Pressable style={styles.modalOverlay} onPress={() => setJoinBlockedVisible(false)}>
          <Pressable style={styles.modalSheet} onPress={() => {}}>
            <Text style={styles.modalTitle}>Оплата не подтверждена</Text>
            <View style={styles.modalEventCard}>
              <Text style={styles.modalEventTitle}>
                Платёж ещё обрабатывается. Обычно это занимает несколько минут.{'\n\n'}Попробуйте войти в конференцию снова через пару минут или нажмите «Обновить статус» на странице события.
              </Text>
            </View>
            <Pressable
              style={styles.modalPayButton}
              onPress={() => {
                setJoinBlockedVisible(false);
                const a = { value: true };
                loadEvent(a);
              }}
            >
              <Text style={styles.modalPayButtonText}>Обновить статус</Text>
            </Pressable>
            <Pressable
              style={styles.modalSecondaryButton}
              onPress={() => setJoinBlockedVisible(false)}
            >
              <Text style={styles.modalSecondaryButtonText}>Закрыть</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Join error (e.g. video room not found) modal */}
      <Modal transparent animationType="fade" visible={isJoinErrorVisible} onRequestClose={() => setJoinErrorVisible(false)}>
        <Pressable style={styles.modalOverlay} onPress={() => setJoinErrorVisible(false)}>
          <Pressable style={styles.modalSheet} onPress={() => {}}>
            <Text style={styles.modalTitle}>Ошибка</Text>
            <View style={styles.modalEventCard}>
              <Text style={styles.modalEventTitle}>{joinErrorMessage}</Text>
            </View>
            <Pressable style={styles.modalPayButton} onPress={() => setJoinErrorVisible(false)}>
              <Text style={styles.modalPayButtonText}>Закрыть</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Payment failed modal */}
      <Modal transparent animationType="fade" visible={isPaymentFailedModalVisible} onRequestClose={() => setPaymentFailedModalVisible(false)}>
        <Pressable style={styles.modalOverlay} onPress={() => setPaymentFailedModalVisible(false)}>
          <Pressable style={styles.modalSheet} onPress={() => {}}>
            <Text style={styles.paymentFailedTitle}>ОПЛАТА НЕ ПРОШЛА</Text>
            <Text style={styles.paymentFailedMessage}>
              Повторите попытку или попробуйте заплатить с другой карты.
            </Text>
            <Pressable
              style={styles.modalPayButton}
              onPress={() => { setPaymentFailedModalVisible(false); setCardModalVisible(true); }}
            >
              <Text style={styles.modalPayButtonText}>Попробовать еще раз</Text>
            </Pressable>
            <Pressable
              style={styles.modalSecondaryButton}
              onPress={() => {
                setPaymentFailedModalVisible(false);
                setCardModalVisible(false);
                router.push('/(tabs)/profile/payments');
              }}
            >
              <Text style={styles.modalSecondaryButtonText}>Сменить карту</Text>
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>
    </ScrollView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  centered: { justifyContent: 'center', alignItems: 'center' },
  contentContainer: { paddingBottom: 24, marginHorizontal: 16 },
  backButton: { position: 'absolute', top: 12, left: 0, zIndex: 1, padding: 8, backgroundColor: 'rgba(255,255,255,0.9)', borderRadius: 20 },
  errorText: { padding: 24, textAlign: 'center', fontFamily: 'Gramatika-Regular', fontSize: 16, color: '#181818', marginTop: 60 },

  mainCard: { backgroundColor: '#fff', marginTop: 60, marginBottom: 0, borderWidth: 1, borderColor: '#1E1E1E' },
  mainImage: { width: '100%', height: 250, borderBottomWidth: 1, borderColor: '#1E1E1E' },
  mainImagePlaceholder: { backgroundColor: '#E5E5E5' },
  mainCardBody: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 24, backgroundColor: '#fff' },
  mainTitle: { marginBottom: 14, fontSize: 20, lineHeight: 24, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#1E1E1E' },
  mainDescription: { fontSize: 14, lineHeight: 20, fontFamily: 'Gramatika-Regular', color: '#1E1E1E' },
  mainFooter: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, alignItems: 'flex-end', minHeight: 46 },
  mainFooterTime: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#1E1E1E', borderColor: '#1E1E1E', backgroundColor: '#fff', paddingHorizontal: 16, paddingVertical: 10, borderWidth: 1, borderBottomWidth: 0, borderLeftWidth: 0 },
  mainPriceContainer: { borderWidth: 1, borderColor: '#1E1E1E', paddingHorizontal: 14, paddingVertical: 8, borderBottomWidth: 0, borderRightWidth: 0 },
  mainFooterPrice: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#1E1E1E' },

  // Join conference / recording button (prominent, dark red)
  joinButton: { backgroundColor: '#E02D2D', paddingVertical: 16, alignItems: 'center', marginBottom: 8, minHeight: 52, justifyContent: 'center' },
  joinButtonDisabled: { opacity: 0.6 },
  joinButtonText: { fontSize: 16, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#FFFFFF' },

  // Register button
  registerButton: { backgroundColor: '#181818', paddingVertical: 16, alignItems: 'center', marginBottom: 0 },
  registerButtonDisabled: { backgroundColor: '#9B9B9B' },
  registerButtonText: { fontSize: 16, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#FFFFFF', paddingHorizontal: 16, textAlign: 'center' },
  iosPaymentBlock: { paddingHorizontal: 16, alignItems: 'center' },
  iosPaymentNote: { fontSize: 11, fontFamily: 'Gramatika-Regular', color: '#9B9B9B', textAlign: 'center', marginTop: 6, marginBottom: 8 },

  // Payment pending badge
  paymentPendingBadge: { backgroundColor: '#FFF3CD', borderWidth: 1, borderColor: '#F0C040', paddingVertical: 10, paddingHorizontal: 12, marginBottom: 16, alignItems: 'center' },
  paymentPendingText: { fontSize: 13, fontFamily: 'Gramatika-Regular', color: '#856404', textAlign: 'center' },
  paymentPendingRetry: { marginTop: 8, borderWidth: 1, borderColor: '#856404', paddingVertical: 6, paddingHorizontal: 16 },
  paymentPendingRetryText: { fontSize: 12, fontFamily: 'Gramatika-Regular', color: '#856404' },

  curatorSection: { alignItems: 'center', marginBottom: 24, width: '100%', marginTop: 16 },
  curatorSectionWrapper: { flexDirection: 'row', borderWidth: 1, borderColor: '#1E1E1E', width: '100%', borderBottomWidth: 0 },
  curatorAvatar: { width: 96, alignSelf: 'stretch', borderRightWidth: 1, borderColor: '#1E1E1E' },
  curatorAvatarPlaceholder: { backgroundColor: '#E5E5E5' },
  curatorNameWrapper: { flex: 1, flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 16 },
  curatorName: { fontSize: 18, fontWeight: 'normal', fontFamily: 'Gramatika-Regular', color: '#181818', marginBottom: 4 },
  curatorRole: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#181818', textAlign: 'center' },
  writeToCuratorButton: { backgroundColor: '#181818', paddingVertical: 16, width: '100%', justifyContent: 'center', alignItems: 'center' },
  writeToCuratorText: { fontSize: 16, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#FFFFFF' },

  shareButton: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderWidth: 1, borderColor: '#1E1E1E', marginBottom: 32 },
  shareButtonIcon: { width: 80, height: 80, justifyContent: 'center', alignItems: 'center', borderLeftWidth: 1, borderColor: '#1E1E1E' },
  shareButtonText: { fontSize: 20, fontFamily: 'Gramatika-Regular', color: '#181818', flex: 1, textAlign: 'center' },

  otherEventsTitle: { fontSize: 24, fontWeight: 'normal', fontFamily: 'Gramatika-Regular', color: '#181818', marginBottom: 16 },
  otherCard: { backgroundColor: '#fff', marginBottom: 12, borderWidth: 1, borderColor: '#1E1E1E' },
  otherImage: { width: '100%', height: 200, borderBottomWidth: 1, borderColor: '#1E1E1E' },
  otherImagePlaceholder: { backgroundColor: '#E5E5E5' },
  otherCardBody: { paddingHorizontal: 20, paddingTop: 20, paddingBottom: 24 },
  otherCardTitleText: { marginBottom: 14, fontSize: 20, lineHeight: 24, fontFamily: 'Gramatika-Regular', color: '#1E1E1E' },
  otherDescription: { fontSize: 14, lineHeight: 24, fontFamily: 'Gramatika-Regular', color: '#1E1E1E' },
  otherFooter: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', minHeight: 44 },
  otherFooterTime: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#FFFFFF', backgroundColor: '#1E1E1E', paddingHorizontal: 16, paddingVertical: 10 },
  otherPriceContainer: { borderWidth: 1, borderColor: '#1E1E1E', paddingHorizontal: 14, paddingVertical: 8 },
  otherFooterPrice: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#1E1E1E' },

  // Modals
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  modalSheet: { backgroundColor: '#FFFFFF', paddingHorizontal: 16, paddingTop: 20, paddingBottom: 24 },
  modalTitle: { marginBottom: 8, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 28, textTransform: 'uppercase', lineHeight: 36, letterSpacing: -1, color: '#181818' },
  modalEventCard: { borderWidth: 1, borderColor: '#1E1E1E', backgroundColor: '#FFFFFF' },
  modalEventTitle: { paddingHorizontal: 16, paddingVertical: 16, fontSize: 16, lineHeight: 22, fontFamily: 'Gramatika-Regular', color: '#1E1E1E' },
  modalEventFooter: { flexDirection: 'row', borderTopWidth: 1, borderColor: '#1E1E1E' },
  modalEventCell: { flex: 1, paddingHorizontal: 12, paddingVertical: 10, justifyContent: 'center' },
  modalEventCellRight: { borderLeftWidth: 1, borderColor: '#1E1E1E' },
  modalEventText: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#1E1E1E' },
  modalPayButton: { marginTop: 16, backgroundColor: '#1E1E1E', paddingVertical: 14, alignItems: 'center' },
  modalPayButtonDisabled: { opacity: 0.6 },
  modalPayButtonText: { fontSize: 16, fontFamily: 'Gramatika-Regular', color: '#FFFFFF' },
  modalSecondaryButton: { marginTop: 12, borderWidth: 1, borderColor: '#1E1E1E', paddingVertical: 14, alignItems: 'center', backgroundColor: '#fff' },
  modalSecondaryButtonText: { fontSize: 16, fontFamily: 'Gramatika-Regular', color: '#181818' },
  payErrorText: { marginTop: 8, fontSize: 14, lineHeight: 20, fontFamily: 'Gramatika-Regular', color: '#E02D2D' },
  paymentFailedTitle: { marginBottom: 12, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 28, textTransform: 'uppercase', lineHeight: 36, letterSpacing: -1, color: '#E2372A' },
  paymentFailedMessage: { fontSize: 16, lineHeight: 22, fontFamily: 'Gramatika-Regular', color: '#E2372A', marginBottom: 4 },
  shareCopiedText: { marginTop: 4, fontFamily: 'Gramatika-Regular', fontSize: 14, lineHeight: 20, color: '#181818' },
  legalText: { marginTop: 10, fontSize: 11, lineHeight: 16, fontFamily: 'Gramatika-Regular', color: '#9B9B9B', textAlign: 'center' },
  legalLink: { color: '#181818', textDecorationLine: 'underline' },
});
