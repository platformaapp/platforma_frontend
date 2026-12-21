import { preventOrphanLastWord } from '@/lib/typography';
import { RECOMMENDATION_GAP } from '@/lib/recommendation-spacing';
import { parseInlineMarkdown } from '@/lib/markdown-inline';
import { EVENT_GRID, EVENT_FEATURED_ASPECTS, EVENT_TRIPLE_ASPECTS } from '@/lib/event-grid-layout';
import { eventFormatLabel } from '@/lib/event-filters';
import { mentorPath } from '@/lib/public-paths';
import { publicId } from '@/lib/public-paths';
import { eventPath } from '@/lib/public-paths';
import * as Linking from 'expo-linking';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import Head from 'expo-router/head';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { SiteFooter } from '@/components/web/site-footer';
import { SiteShell, useIsMobileWeb } from '@/components/web/site-shell';
import { TagList } from '@/components/web/tag-list';
import { TutorSlotsModal } from '@/components/web/tutor-slots-modal';
import { API_BASE, endpoints } from '@/constants/env';
import { getArticles } from '@/lib/api/journal';
import { getPublicTutorList } from '@/lib/api/tutor';
import { getAuthToken, getUserProfile } from '@/lib/auth';

const PLACEHOLDER_AVATAR = require('@/assets/images/avatar.png');

type MentorEvent = { excerpt?: string; slug?: string; id: string; title: string; datetimeStart?: string; price?: number; coverUrl?: string | null; format?: string };
// "О чём пишет" — статьи этого наставника в журнале (см. GET
// /api/articles?author_id=...), тот же формат блоков, что у "События
// наставника" ниже, см. renderMentorArticlesGrid/renderArticleCardMobile.
type MentorArticle = { id: string; slug: string; title: string; coverUrl: string | null; category: string | null };

function resolveCover(url: unknown): string | null {
  if (!url || typeof url !== 'string') return null;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return `${API_BASE}${url}`;
}

// Формат события хранится в поле category (enum EventCategory на бэкенде) —
// фид отдаёт английский слаг ('lecture', 'practices', ...), те же подписи,
// что и в /events (единый список в lib/event-filters).
function resolveFormat(raw: Record<string, unknown>): string | undefined {
  return eventFormatLabel(raw.category as string) ?? eventFormatLabel(raw.format as string) ?? eventFormatLabel(raw.type as string);
}

// Карточки в строке "События наставника" — 3 на ряд, каждая со своим
// соотношением сторон картинки (та же сетка 403/365/340, что в rowThree на
// /events, но со своими колонками-зазорами — см. mentorEventsRow).
const MENTOR_ROW_ASPECTS: [number, number, number] = EVENT_TRIPLE_ASPECTS;
const MENTOR_ROW_COLUMNS: [string, string, string] = ['1', '3', '5'];
// Та же пара соотношений, что у featured-строк (пара карточек) на /events
// (FEATURED_ASPECT) — используется в pairA/pairB-строках ниже.
const MENTOR_FEATURED_ASPECT: [number, number] = EVENT_FEATURED_ASPECTS;

function formatEventDate(iso?: string): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  } catch {
    return iso;
  }
}

/**
 * Веб-версия профиля наставника. Звонок "Instagram" показывается, только
 * если у наставника реально есть это поле (сейчас его нет в API — бэкенду
 * нужно добавить, если ссылка на Instagram должна отображаться).
 */
export default function TutorCardScreenWeb() {
  const router = useRouter();
  const { id: routeId } = useLocalSearchParams<{ id: string }>();
  const [id, setId] = useState('');
  const [canonical, setCanonical] = useState('');
  const isMobile = useIsMobileWeb();

  const [displayName, setDisplayName] = useState('');
  const [displayBio, setDisplayBio] = useState('');
  const [socialUrl, setSocialUrl] = useState('');
  const [displayRole, setDisplayRole] = useState('');
  const [displayPrice, setDisplayPrice] = useState('');
  const [avatarUrl, setAvatarUrl] = useState('');
  const [instagramUrl, setInstagramUrl] = useState('');
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [isOwnProfile, setIsOwnProfile] = useState(false);
  const [isMentorVerified, setIsMentorVerified] = useState(true);
  const [telegramHandle, setTelegramHandle] = useState('');
  const [mentorEvents, setMentorEvents] = useState<MentorEvent[]>([]);
  const [mentorArticles, setMentorArticles] = useState<MentorArticle[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  // "Записаться" открывает TutorSlotsModal прямо здесь (не переходом по
  // ссылке на /explore/:id/slots) — страница наставника остаётся
  // смонтированной и видна затемнённой позади модалки.
  const [showSlotsModal, setShowSlotsModal] = useState(false);
  const { book } = useLocalSearchParams<{ book?: string }>();
  useEffect(() => {
    if (book !== '1') return;
    setShowSlotsModal(true);
    router.setParams({ book: '' });
  }, [book, router]);

  useEffect(() => {
    if (!routeId) return;
    setLoadingProfile(true);
    setId('');
    setCanonical('');
    setMentorEvents([]);
    setMentorArticles([]);
    setSocialUrl('');
    let active = true;
    (async () => {
      try {
        const [profile, tutors] = await Promise.all([getUserProfile().catch(() => null), getPublicTutorList()]);
        if (!active) return;
        const tutor = tutors.find(t => t.mentorSlug === routeId || t.id === publicId(routeId));
        if (!tutor) return;
        const id = tutor.id;
        setId(id);
        setIsOwnProfile(profile?.id === id);
        setSocialUrl(tutor.socialUrl ?? '');
        setLoadingProfile(false);

        if (tutor) {
          setDisplayName(tutor.fullName ?? '');
          const canonicalPath = mentorPath(tutor);
          setCanonical(canonicalPath);
          if (`/explore/${routeId}` !== canonicalPath) router.replace(canonicalPath as any);
          setDisplayRole((tutor as any).shortBio ?? (tutor as any).short_bio ?? '');
          setDisplayBio((tutor as any).bio ?? '');
          setAvatarUrl(tutor.avatarUrl ?? '');
          setInstagramUrl((tutor as any).instagramUrl ?? (tutor as any).instagram_url ?? '');
          const rateRaw = (tutor as any).hourlyRate ?? (tutor as any).hourly_rate ?? (tutor as any).pricePerHour;
          // decimal-колонки в TypeORM/pg нередко приходят строкой ("2500.00"),
          // а не числом — принимаем оба варианта.
          const rate = typeof rateRaw === 'number' ? rateRaw : typeof rateRaw === 'string' ? parseFloat(rateRaw) : NaN;
          if (!isNaN(rate) && rate > 0) setDisplayPrice(`${rate.toLocaleString('ru-RU')} Р в час`);
          setTelegramHandle(((tutor as any).telegram ?? (tutor as any).telegramUsername ?? '').replace(/^@/, ''));
          setIsMentorVerified((tutor as any).isVerified !== false);
          setTags(Array.isArray((tutor as any).tags) ? (tutor as any).tags : []);
        }

        void getArticles({ authorId: id, perPage: 50 }).then(({ items }) => {
          if (active) setMentorArticles(items.map(a => ({ id: a.id, slug: a.slug, title: a.title, coverUrl: a.coverUrl, category: a.category })));
        }).catch(() => {});
        try {
          const list: any[] = [];
          for (let page = 1; page <= 100; page++) {
            const feedRes = await fetch(`${endpoints.eventsFeed}?mentor_id=${id}&include_past=true&limit=100&page=${page}`);
            if (!feedRes.ok) throw new Error('Не удалось загрузить события');
            const data = await feedRes.json();
            const items = Array.isArray(data) ? data : data.items ?? data.data ?? [];
            list.push(...items);
            if (data.pagination?.hasNext === false || items.length < 100) break;
          }
            const events: MentorEvent[] = list
              .filter((r: any) => {
                const mentorRaw = r.mentor ?? r.teacher ?? r.tutor;
                const mId = String(mentorRaw?.id ?? mentorRaw?.userId ?? r.tutorId ?? r.mentorId ?? '');
                return mId === String(id);
              })
              .map((r: any) => ({
                id: String(r.id ?? ''),
                slug: typeof r.slug === 'string' ? r.slug : undefined,
                title: String(r.title ?? ''),
                excerpt: typeof r.excerpt === 'string' ? r.excerpt : undefined,
                datetimeStart: r.datetimeStart ?? r.datetime_start ?? r.startAt ?? r.start_at ?? undefined,
                price: typeof r.price === 'number' ? r.price : undefined,
                coverUrl: resolveCover(r.coverUrl ?? r.cover_url ?? r.imageUrl ?? r.image_url),
                format: resolveFormat(r),
              }))
              .filter((e: MentorEvent) => e.id);
            if (active) setMentorEvents(events);
        } catch { /* events section stays empty */ }


      } catch { /* network failure — show empty/placeholder profile instead of crashing */ }
      finally {
        if (active) setLoadingProfile(false);
      }
    })();
    return () => { active = false; };
  }, [routeId]);

  const imageSource = avatarUrl && !avatarUrl.startsWith('blob:') ? { uri: avatarUrl } : PLACEHOLDER_AVATAR;

  async function handleWrite() {
    const token = await getAuthToken();
    if (!token) { router.push('/login' as any); return; }
    if (telegramHandle) {
      const w = (globalThis as any).window;
      if (w) w.open(`https://t.me/${telegramHandle}`, '_blank', 'noopener,noreferrer');
      else Linking.openURL(`https://t.me/${telegramHandle}`);
    } else {
      Alert.alert('Контакт', 'Наставник пока не указал способ связи');
    }
  }

  const now = Date.now();
  const upcomingEvents = mentorEvents.filter((e) => !e.datetimeStart || new Date(e.datetimeStart).getTime() > now)
    .sort((a, b) => (a.datetimeStart ?? '').localeCompare(b.datetimeStart ?? ''));
  const pastEvents = mentorEvents.filter((e) => e.datetimeStart && new Date(e.datetimeStart).getTime() <= now);

  // Раньше сетка "События наставника"/"О чём пишет" была просто строками по
  // 3 карточки одного и того же размера подряд — блоки получались
  // одинаковыми по размеру во всех строках. По просьбе пользователя взят
  // тот же подход, что на главной странице событий (/events): повторяющийся
  // цикл из 4 строк — 1) пара 649:84:716 ("pairA"), 2) тройка 403:365:340,
  // 3) пара 481:165:611 ("pairB"), 4) снова тройка — см.
  // renderMentorEventsGrid/renderMentorArticlesGrid ниже.
  type MentorRow<T> = { type: 'pairA' | 'triple' | 'pairB'; items: T[] };
  function buildMentorRows<T>(items: T[]): MentorRow<T>[] {
    const rows: MentorRow<T>[] = [];
    const cycle: ('pairA' | 'triple' | 'pairB')[] = ['pairA', 'triple', 'pairB', 'triple'];
    let i = 0;
    let cycleIdx = 0;
    while (i < items.length) {
      const type = cycle[cycleIdx % cycle.length];
      const count = type === 'triple' ? 3 : 2;
      const slice = items.slice(i, i + count);
      if (slice.length === 0) break;
      rows.push({ type, items: slice });
      i += slice.length;
      cycleIdx++;
    }
    return rows;
  }

  // Карточка пары ("pairA"/"pairB") — та же разметка, что renderFeaturedCard
  // на /events: обложка, имя автора, заголовок и дата/категория.
  function renderMentorFeaturedCard(args: {
    key: string; coverUrl: string | null; title: string; meta: string; excerpt?: string;
    href: string; index: 0 | 1; variant: 'A' | 'B'; dimmed?: boolean;
  }) {
    const { key, coverUrl, title, meta, href, index, variant, dimmed, excerpt } = args;
    const isSecond = index === 1;
    const cardStyle = [isSecond ? styles.mentorFeaturedCardTwo : styles.mentorFeaturedCardOne, dimmed && styles.eventDimmed];
    const innerStyle = isSecond ? (variant === 'B' ? styles.mentorFeaturedInnerTwoB : styles.mentorFeaturedInnerTwo) : undefined;
    const imageStyle = isSecond && variant === 'A' ? styles.mentorFeaturedImageTwo : { aspectRatio: MENTOR_FEATURED_ASPECT[index] };
    const labelStyle = variant === 'B'
      ? (isSecond ? styles.mentorFeaturedLabelTwoB : styles.mentorFeaturedLabelOneB)
      : (isSecond ? styles.mentorFeaturedLabelTwo : styles.mentorFeaturedLabelOne);
    const titleStyle = variant === 'B'
      ? (isSecond ? styles.mentorFeaturedTitleTwoB : styles.mentorFeaturedTitleOneB)
      : (isSecond ? styles.mentorFeaturedTitleTwo : styles.mentorFeaturedTitleOne);
    return (
      <Pressable key={key} style={cardStyle} {...({ href } as any)}>
        <View style={innerStyle}>
          {coverUrl ? (
            <Image source={{ uri: coverUrl }} style={[styles.mentorFeaturedImage, imageStyle]} resizeMode="cover" />
          ) : (
            <View style={[styles.mentorFeaturedImage, styles.eventCoverPlaceholder, imageStyle]} />
          )}
          <View style={labelStyle}><Text style={styles.mentorCardAuthor} numberOfLines={1}>{displayName}</Text></View>
          <Text style={[styles.mentorCardTitleText, titleStyle]}>{preventOrphanLastWord(title)}</Text>
          {excerpt ? <Text style={styles.mentorCardExcerpt} numberOfLines={3}>{excerpt}</Text> : null}
          {meta ? <Text style={styles.mentorCardDate}>{meta}</Text> : null}
        </View>
      </Pressable>
    );
  }

  // Mobile: одно событие — одна полноширинная строка (миниатюра слева,
  // текст справа, дата/цена прижаты к низу справа) — не карточка в сетке
  // 2 в ряд, см. референс мобильной страницы наставника.
  // Прошедшие события — полностью осветлённые (тот же opacity:0.5, что у
  // глобального hover-затемнения любого Pressable, см. app/_layout.tsx
  // HoverDimCalibrator, но здесь — постоянно, не по hover) и некликабельные
  // (disabled снимает курсор/hover у Pressable, см. тот же _layout.tsx).
  function renderEventCardMobile(ev: MentorEvent, isPast = false) {
    return (
      <Pressable
        key={ev.id}
        style={[styles.eventRowMobile, isPast && styles.eventDimmed]}
        {...({ href: eventPath(ev) } as any)}
        {...({ dataSet: { card: 'app/(tabs)/explore/[id].web.tsx:renderEventCardMobile' } } as any)}
      >
        {ev.coverUrl ? <Image source={{ uri: ev.coverUrl }} style={styles.eventThumbMobile} resizeMode="cover" /> : <View style={[styles.eventThumbMobile, styles.eventCoverPlaceholder]} />}
        <View style={styles.eventRowBodyMobile}>
          <View>
            <Text style={styles.eventCardTitleMobile}>{ev.title}</Text>
          </View>
          <Text style={styles.eventRowDateMobile}>{formatEventDate(ev.datetimeStart)}</Text>
        </View>
      </Pressable>
    );
  }

  function renderEventCard(ev: MentorEvent, widthVariant: 'grid3' | 'half' | 'full' = 'grid3', isPast = false) {
    return (
      <Pressable
        key={ev.id}
        style={[
          styles.eventCard,
          isMobile && styles.eventCardMobile,
          !isMobile && widthVariant === 'half' && styles.eventCardHalf,
          !isMobile && widthVariant === 'full' && styles.eventCardFull,
          isPast && styles.eventDimmed,
        ]}
        {...({ href: eventPath(ev) } as any)}
      >
        {ev.coverUrl ? <Image source={{ uri: ev.coverUrl }} style={styles.eventCover} resizeMode="cover" /> : <View style={[styles.eventCover, styles.eventCoverPlaceholder]} />}
        <View style={styles.eventCardBody}>
          <Text style={styles.eventCardTitle}>{ev.title}</Text>
          <Text style={styles.eventCardMeta}>
            {formatEventDate(ev.datetimeStart)}
            {isMobile && ev.price != null ? ` · ${ev.price.toLocaleString('ru-RU')} Р` : ''}
          </Text>
        </View>
      </Pressable>
    );
  }

  const eventsSections = (
    <>
      {upcomingEvents.length > 0 ? (
        <View style={styles.eventsSection}>
          <Text style={[styles.eventsSectionTitle, isMobile && styles.eventsSectionTitleMobile]}>События наставника</Text>
          {isMobile ? (
            <View style={styles.eventsListMobile}>{upcomingEvents.map((e) => renderEventCardMobile(e))}</View>
          ) : (
            <View style={styles.eventsGrid}>{upcomingEvents.map((e) => renderEventCard(e))}</View>
          )}
        </View>
      ) : null}

      {pastEvents.length > 0 ? (
        <View style={styles.eventsSection}>
          <Text style={[styles.eventsSectionTitle, isMobile && styles.eventsSectionTitleMobile]}>Прошедшие события</Text>
          {isMobile ? (
            <View style={styles.eventsListMobile}>{pastEvents.map((e) => renderEventCardMobile(e, true))}</View>
          ) : (
            <View style={styles.eventsGrid}>{pastEvents.map((e) => renderEventCard(e, 'grid3', true))}</View>
          )}
        </View>
      ) : null}
    </>
  );

  function renderMentorGridCard(ev: MentorEvent, posInRow: 0 | 1 | 2, isPast = false) {
    return (
      <Pressable
        key={ev.id}
        style={[{ gridColumn: MENTOR_ROW_COLUMNS[posInRow] } as any, isPast && styles.eventDimmed]}
        {...({ href: eventPath(ev) } as any)}
      >
        {ev.coverUrl ? (
          <Image
            source={{ uri: ev.coverUrl }}
            style={[styles.mentorGridImage, { aspectRatio: MENTOR_ROW_ASPECTS[posInRow] }]}
            resizeMode="cover"
          />
        ) : (
          <View style={[styles.mentorGridImage, styles.eventCoverPlaceholder, { aspectRatio: MENTOR_ROW_ASPECTS[posInRow] }]} />
        )}
        <View style={styles.mentorRowLabel}><Text style={styles.mentorCardAuthor} numberOfLines={1}>{displayName}</Text></View>
        <Text style={[styles.mentorCardTitleText, styles.mentorRowTitle]}>{preventOrphanLastWord(ev.title)}</Text>
        {ev.excerpt ? <Text style={styles.mentorCardExcerpt} numberOfLines={3}>{ev.excerpt}</Text> : null}
        <Text style={styles.mentorCardDate}>{formatEventDate(ev.datetimeStart)}</Text>
      </Pressable>
    );
  }

  function renderMentorEventsGrid(title: string, events: MentorEvent[], isPast = false) {
    if (events.length === 0) return null;
    const rows = buildMentorRows(events);
    return (
      <View style={styles.mentorEventsSection}>
        <Text style={styles.eventsSectionTitle}>{title}</Text>
        {rows.map((row, rowIdx) => (
          <View
            key={row.items.map((r) => r.id).join('-')}
            style={[row.type === 'triple' ? styles.mentorEventsRow : row.type === 'pairA' ? styles.mentorFeaturedRow : styles.mentorPairBRow, rowIdx > 0 && styles.mentorEventsRowSpacing]}
          >
            {row.type === 'triple' ? (
              row.items.map((ev, pos) => renderMentorGridCard(ev, pos as 0 | 1 | 2, isPast))
            ) : (
              <>
                {renderMentorFeaturedCard({
                  key: row.items[0].id,
                  coverUrl: row.items[0].coverUrl ?? null,
                  title: row.items[0].title,
                  excerpt: row.items[0].excerpt,
                  meta: formatEventDate(row.items[0].datetimeStart),
                  href: eventPath(row.items[0]),
                  index: 0,
                  variant: row.type === 'pairB' ? 'B' : 'A',
                  dimmed: isPast,
                })}
                {row.items.length > 1 ? <View /> : null}
                {row.items.length > 1 ? renderMentorFeaturedCard({
                  key: row.items[1].id,
                  coverUrl: row.items[1].coverUrl ?? null,
                  title: row.items[1].title,
                  excerpt: row.items[1].excerpt,
                  meta: formatEventDate(row.items[1].datetimeStart),
                  href: eventPath(row.items[1]),
                  index: 1,
                  variant: row.type === 'pairB' ? 'B' : 'A',
                  dimmed: isPast,
                }) : null}
              </>
            )}
          </View>
        ))}
      </View>
    );
  }

  // "О чём пишет" — тот же формат блоков (карточка/сетка), что у "События
  // наставника" выше, но статьи ведут на /journal/:id, не "прошедших" нет.
  function renderArticleCardMobile(a: MentorArticle) {
    return (
      <Pressable key={a.id} style={styles.eventRowMobile} {...({ href: `/journal/${a.slug || a.id}` } as any)} {...({ dataSet: { card: 'app/(tabs)/explore/[id].web.tsx:renderArticleCardMobile' } } as any)}>
        {a.coverUrl ? <Image source={{ uri: a.coverUrl }} style={styles.eventThumbMobile} resizeMode="cover" /> : <View style={[styles.eventThumbMobile, styles.eventCoverPlaceholder]} />}
        <View style={styles.eventRowBodyMobile}>
          <View>
            <Text style={styles.eventCardTitleMobile}>{a.title}</Text>
          </View>
          {a.category ? <Text style={styles.eventRowMetaMobile}>{a.category}</Text> : null}
        </View>
      </Pressable>
    );
  }

  function renderMentorArticleGridCard(a: MentorArticle, posInRow: 0 | 1 | 2) {
    return (
      <Pressable key={a.id} style={{ gridColumn: MENTOR_ROW_COLUMNS[posInRow] } as any} {...({ href: `/journal/${a.slug || a.id}` } as any)}>
        {a.coverUrl ? (
          <Image
            source={{ uri: a.coverUrl }}
            style={[styles.mentorGridImage, { aspectRatio: MENTOR_ROW_ASPECTS[posInRow] }]}
            resizeMode="cover"
          />
        ) : (
          <View style={[styles.mentorGridImage, styles.eventCoverPlaceholder, { aspectRatio: MENTOR_ROW_ASPECTS[posInRow] }]} />
        )}
        <View style={styles.mentorRowLabel}><Text style={styles.mentorCardAuthor} numberOfLines={1}>{displayName}</Text></View>
        <Text style={[styles.mentorCardTitleText, styles.mentorRowTitle]}>{a.title}</Text>
        {a.category ? <Text style={styles.mentorCardDate}>{a.category}</Text> : null}
      </Pressable>
    );
  }

  function renderMentorArticlesGrid() {
    if (mentorArticles.length === 0) return null;
    const rows = buildMentorRows(mentorArticles);
    return (
      <View style={styles.mentorEventsSection}>
        <Text style={styles.eventsSectionTitle}>О чём пишет</Text>
        {rows.map((row, rowIdx) => (
          <View
            key={row.items.map((r) => r.id).join('-')}
            style={[row.type === 'triple' ? styles.mentorEventsRow : row.type === 'pairA' ? styles.mentorFeaturedRow : styles.mentorPairBRow, rowIdx > 0 && styles.mentorEventsRowSpacing]}
          >
            {row.type === 'triple' ? (
              row.items.map((a, pos) => renderMentorArticleGridCard(a, pos as 0 | 1 | 2))
            ) : (
              <>
                {renderMentorFeaturedCard({
                  key: row.items[0].id,
                  coverUrl: row.items[0].coverUrl,
                  title: row.items[0].title,
                  meta: row.items[0].category ?? '',
                  href: `/journal/${row.items[0].slug || row.items[0].id}`,
                  index: 0,
                  variant: row.type === 'pairB' ? 'B' : 'A',
                })}
                {row.items.length > 1 ? <View /> : null}
                {row.items.length > 1 ? renderMentorFeaturedCard({
                  key: row.items[1].id,
                  coverUrl: row.items[1].coverUrl,
                  title: row.items[1].title,
                  meta: row.items[1].category ?? '',
                  href: `/journal/${row.items[1].slug || row.items[1].id}`,
                  index: 1,
                  variant: row.type === 'pairB' ? 'B' : 'A',
                }) : null}
              </>
            )}
          </View>
        ))}
      </View>
    );
  }

  const articlesSectionMobile = mentorArticles.length > 0 ? (
    <View style={styles.eventsSection}>
      <Text style={[styles.eventsSectionTitle, isMobile && styles.eventsSectionTitleMobile]}>О чём пишет</Text>
      <View style={styles.eventsListMobile}>{mentorArticles.map((a) => renderArticleCardMobile(a))}</View>
    </View>
  ) : null;

  const actions = (
    <>
      {!isOwnProfile && isMentorVerified ? (
        <Pressable
          style={isMobile && styles.chipHalf}
          onPress={() => setShowSlotsModal(true)}
        >
          <Text style={isMobile ? styles.chipHalfText : styles.actionLink}>Записаться</Text>
        </Pressable>
      ) : null}
      {!isOwnProfile ? (
        <Pressable style={isMobile && styles.chipHalf} onPress={handleWrite}>
          <Text style={isMobile ? styles.chipHalfText : styles.actionLink}>{isMobile ? 'Связаться' : 'Написать'}</Text>
        </Pressable>
      ) : null}
      {instagramUrl ? (
        <Pressable style={isMobile && styles.chipHalf} onPress={() => Linking.openURL(instagramUrl)}>
          <Text style={isMobile ? styles.chipHalfText : styles.actionLink}>Instagram</Text>
        </Pressable>
      ) : null}
    </>
  );

  if (loadingProfile) {
    return <SiteShell><View style={styles.centered}><ActivityIndicator size="large" color="#010101" /></View></SiteShell>;
  }

  if (!id) return (
    <SiteShell>
      <Head><meta name="robots" content="noindex" /></Head>
      <View style={styles.centered}>
        <Text>Не удалось открыть профиль наставника.</Text>
        <Pressable onPress={() => router.replace('/explore' as any)}>
          <Text style={styles.actionLink}>Вернуться в каталог</Text>
        </Pressable>
      </View>
    </SiteShell>
  );

  // Keep client navigation metadata consistent with generated public SEO HTML.
  const pageDescription = [displayRole, displayBio.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/<[^>]*>/g, '')].filter(Boolean).join('. ').replace(/\s+/g, ' ').trim();
  const headElement = displayName ? (
    <Head>
      <title>{displayName}</title>
      <meta name="robots" content="index,follow" />
      <script type="application/ld+json">{JSON.stringify({
        '@context': 'https://schema.org', '@type': 'Person', name: displayName,
        description: pageDescription, url: `https://platformaapp.ru${canonical || '/explore/' + routeId}`,
        ...(avatarUrl ? { image: avatarUrl } : {}),
      }).replace(/</g, '\\u003c')}</script>
      {pageDescription ? <meta name="description" content={pageDescription.slice(0, 160)} /> : null}
      <meta property="og:type" content="profile" />
      <meta property="og:title" content={displayName} />
      {pageDescription ? <meta property="og:description" content={pageDescription.slice(0, 160)} /> : null}
      <link rel="canonical" href={`https://platformaapp.ru${canonical || '/explore/' + routeId}`} />
      <meta property="og:url" content={`https://platformaapp.ru${canonical || '/explore/' + routeId}`} />
      {avatarUrl && !avatarUrl.startsWith('blob:') ? <meta property="og:image" content={avatarUrl} /> : null}
      <meta name="twitter:card" content={avatarUrl && !avatarUrl.startsWith('blob:') ? 'summary_large_image' : 'summary'} />
      <meta name="twitter:title" content={displayName} />
      <meta name="twitter:description" content={pageDescription.slice(0, 160)} />
    </Head>
  ) : null;

  const roleStyle = [styles.role, isMobile && styles.roleMobile];
  const socialLink = /^https?:\/\//i.test(socialUrl) ? (
    <Pressable {...({ href: socialUrl, hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' } } as any)}>
      <Text style={styles.actionLink}>Соцсети</Text>
    </Pressable>
  ) : null;
  const roleLine = displayRole || tags.length > 0 ? (
    <View style={[styles.roleRow, !isMobile && styles.roleRowDesktop]}>
      {displayRole ? <Text style={[roleStyle, styles.roleDescription]}>{displayRole}</Text> : null}
      {tags.length > 0 ? <View style={styles.roleTags}>
        <TagList tags={tags} textStyle={roleStyle} onTagPress={(t) => router.push(`/explore?tag=${encodeURIComponent(t)}` as any)} />
      </View> : null}
    </View>
  ) : null;

  return (
    <SiteShell>
      {headElement}
      <ScrollView contentContainerStyle={isMobile ? styles.scrollContentMobile : styles.scrollContent}>
      <View style={[styles.pageContent, isMobile && styles.pageContentMobile]}>
        {isMobile ? (
          <View>
            <Text style={[styles.name, styles.nameMobile]}>{displayName || 'Наставник'}</Text>

            <View style={styles.headerRowMobile}>
              {/* Без data-mentor-avatar — на собственной странице наставника
                  фото всегда цветное (чб-эффект — только в сетке на
                  /explore, см. комментарий у правила в app/+html.tsx). */}
              <View style={styles.avatarWithSocial}><Image source={imageSource} style={styles.avatarMobile} />{socialLink}</View>
              <View style={styles.headerInfoMobile}>
                {roleLine}
                {displayPrice ? (
                  <View>
                    <Text style={styles.priceTextMobile}>Стоимость консультации</Text>
                    <Text style={styles.priceTextMobile}>{displayPrice}</Text>
                  </View>
                ) : null}
              </View>
            </View>

            {displayBio ? <Text style={[styles.bio, styles.bioMobile]}>{parseInlineMarkdown(displayBio)}</Text> : null}

            <View style={styles.actionsRowMobile}>{actions}</View>
            {instagramUrl ? (
              <Text style={styles.instagramDisclaimer}>
                Социальная сеть Instagram, деятельность которой запрещена на территории РФ.
              </Text>
            ) : null}

            {eventsSections}
            {articlesSectionMobile}
          </View>
        ) : (
          // Пустая полоса между текстом и фото (по референсу, не баг) — это
          // columnGap между двумя колонками грида. Сетка событий наставника
          // — отдельная полноширинная сетка ниже, не часть этого грида, см.
          // renderMentorEventsGrid.
          <View style={styles.desktopGrid}>
            <View style={styles.actionsRowContainer}>
              <Text style={styles.name}>{displayName || 'Наставник'}</Text>
              {roleLine}
              {displayBio ? <Text style={styles.bio}>{parseInlineMarkdown(displayBio)}</Text> : null}

              {displayPrice ? (
                <View style={styles.priceRow}>
                  <Text style={styles.priceLabel}>Стоимость консультации:</Text>
                  <Text style={styles.priceValue}>{displayPrice}</Text>
                </View>
              ) : null}

              {instagramUrl ? (
                <Text style={styles.instagramDisclaimer}>
                  Социальная сеть Instagram, деятельность которой запрещена на территории РФ.
                </Text>
              ) : null}
            </View>
            <View style={styles.avatarWithSocial}>
              <View style={styles.avatarLargeBox}><Image source={imageSource} style={styles.avatarLarge} resizeMode="cover" /></View>
            </View>
            <View style={styles.actionsRow}>{actions}</View>
            <View style={styles.socialAction}>{socialLink}</View>
          </View>
        )}

        {!isMobile ? (
          <>
            {renderMentorEventsGrid('События наставника', upcomingEvents)}
            {renderMentorEventsGrid('Прошедшие события', pastEvents, true)}
            {renderMentorArticlesGrid()}
          </>
        ) : null}
      </View>

        <SiteFooter />
      </ScrollView>
      {id ? <TutorSlotsModal tutorId={id} visible={showSlotsModal} onClose={() => setShowSlotsModal(false)} /> : null}
    </SiteShell>
  );
}

const styles = StyleSheet.create({
  scrollContent: { paddingTop: 0, paddingBottom: 24,     marginTop: 106 },
  // marginTop:0 — отступ до контента на мобильном теперь даёт только
  // стрелка "назад" в шапке (5px, см. site-header.tsx).
  scrollContentMobile: { paddingTop: 0, paddingBottom: 24,     marginTop: 0 },
  pageContent: { paddingHorizontal: 31 },
  pageContentMobile: { paddingHorizontal: 20 },
  centered: { alignItems: 'center', justifyContent: 'center', paddingVertical: 64 },

  // The header fills the same width as the event grid. The portrait stays
  // at its right edge at every desktop viewport, instead of stopping at 1215px.
  desktopGrid: { display: 'grid', gridTemplateColumns: 'minmax(0, 659px) 285px', columnGap: 32, justifyContent: 'space-between', width: EVENT_GRID.featuredVisibleWidth, position: 'relative' } as any,
  // Keep the existing portrait size; position is controlled by desktopGrid.
  avatarWithSocial: { gap: 12, flexShrink: 0 },
  avatarLargeBox: { width: '100%', height: 345, position: 'relative', backgroundColor: '#E5E5E5' },
  avatarLarge: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%' },

  // Mobile: имя/роль слева, небольшой квадратный аватар справа.
  // Mobile: имя отдельной строкой сверху, ниже — портретное фото слева и
  // роль/цена справа от него (см. референс мобильной страницы наставника).
  // marginTop/marginBottom: 24 — тот же интервал между блоками (имя/фото/
  // текст/кнопки), что уже выработан в журнале (journal/[slug].web.tsx:
  // titleMobile/authorRow/mobileMediaBlock — везде 24).
  headerRowMobile: { flexDirection: 'row', gap: 16, alignItems: 'flex-start', marginTop: 24, marginBottom: 24 },
  headerInfoMobile: { flex: 1, gap: 16 },
  avatarMobile: { width: 110, height: 132, backgroundColor: '#E5E5E5', flexShrink: 0 },
  priceTextMobile: { fontSize: 16, lineHeight: 22, fontFamily: 'Gramatika-Regular', color: '#010101' },

  name: { fontSize: 40, lineHeight: 36, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101' },
  // Тот же размер заголовка, что в журнале (titleMobile: 30/30) — раньше
  // было 25/28, имя наставника смотрелось заметно мельче заголовка статьи.
  nameMobile: { fontSize: 30, lineHeight: 30 },
  roleRow: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 16 },
  roleRowDesktop: { marginTop: 8 },
  roleDescription: { flexShrink: 1, minWidth: 0 },
  roleTags: { marginLeft: 'auto', maxWidth: '50%' },
  socialAction: { alignItems: 'flex-end', justifyContent: 'flex-end' },
  // Короткое био (shortBio) — серым (см. displayRole/styles.role: несмотря
  // на название, сюда попадает именно shortBio, не роль/должность).
  role: { fontSize: 18, fontFamily: 'Gramatika-Regular', color: '#687076' },
  // Единый размер для всех серых подписей-метаданных на мобильном сайте
  // (роль наставника, дата события, категория статьи) — по просьбе
  // пользователя: font-size:10/line-height:10 везде, где раньше были
  // разные значения (14/18, 8/—, 13/—).
  roleMobile: { fontSize: 10, lineHeight: 10 },
  // lineHeight:26 — тот же межстрочный интервал, что у текста статьи в
  // журнале (body: lineHeight:26) — раньше на десктопе оставался 18
  // (только мобильный уже был пофикшен отдельным bioMobile, см. ниже).
  bio: { fontSize: 18, lineHeight: 26, fontFamily: 'Gramatika-Regular', color: '#010101', marginVertical: 16 },
  // На мобильном — тот же межстрочный интервал, что у текста статьи в
  // журнале (body: lineHeight:26) — 18 читался слишком плотно. marginTop:0/
  // marginBottom:24 — заменяют десктопный marginVertical:16 тем же
  // журнальным интервалом между блоками, что и везде на этой странице.
  bioMobile: { lineHeight: 26, marginTop: 0, marginBottom: 24 },
  // Стоимость — на отдельной строке под подписью (не в один ряд).
  priceRow: { flexDirection: 'column', gap: 2, marginBottom: 24, marginTop: 24 },
  priceLabel: { fontSize: 18, fontFamily: 'Gramatika-Regular', color: '#000000', lineHeight: 18 },
  priceValue: { fontSize: 18, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#000', lineHeight: 18 },

  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 24, marginTop: 'auto', paddingTop: 12, width: '100%',
    justifyContent: 'space-between' },
  actionLink: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 18, color: '#E02D2D', lineHeight: 18 },
  actionsRowContainer: { position: 'relative' },

  // Мобильные экшн-кнопки — два чипа в ряд, а не колонка на всю ширину.
  actionsRowMobile: { flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 0 },
  chipHalf: { flexBasis: '47%', flexGrow: 1, backgroundColor: '#111', paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
  chipHalfText: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 14, color: '#FAFAFA' },

  instagramDisclaimer: { fontSize: 11, lineHeight: 15, fontFamily: 'Gramatika-Regular', color: '#9B9B9B', marginTop: 8, marginBottom: 8 },

  eventsSection: { marginTop: RECOMMENDATION_GAP.mobile },
  eventsSectionTitle: { fontSize: 40, lineHeight: 23, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', marginBottom: 93 },
  eventsSectionTitleMobile: { fontSize: 25, lineHeight: 28, marginBottom: 24 },
  eventsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 20},

  // Полноширинная сетка "События наставника"/"О чём пишет" — своя,
  // отдельная от 2-колоночного desktopGrid выше (текст/фото), см.
  // renderMentorEventsGrid/renderMentorGridCard. Колонки 1/3/5 — карточки
  // (см. MENTOR_ROW_COLUMNS), 2/4 — зазоры. Строка-тройка — одна из трёх
  // разновидностей цикла pairA/triple/pairB/triple (см. buildMentorRows) —
  // те же пары, что и на /events (featuredRow/pairBRow там), ниже.
  // marginTop:140 — тот же единый интервал, что у "Окей, что ещё" в
  // журнале (relatedSection) — раньше было 273, из-за чего и отступ от
  // кнопок до "События наставника", и отступ между "События наставника"
  // и "О чём пишет" (обе секции используют этот же стиль) были гораздо
  // больше, чем тот же переход в статье.
  mentorEventsSection: { marginTop: RECOMMENDATION_GAP.desktop, width: '100%' },
  mentorEventsRow: { display: 'grid', gridTemplateColumns: EVENT_GRID.tripleColumns } as any,
  mentorEventsRowSpacing: { marginTop: 120 },
  mentorGridImage: { width: '100%', backgroundColor: '#E5E5E5' },

  // Ряды и пустая последняя колонка pairB совпадают с /events.
  mentorFeaturedRow: { display: 'grid', gridTemplateColumns: EVENT_GRID.featuredColumns } as any,
  mentorPairBRow: { display: 'grid', gridTemplateColumns: EVENT_GRID.pairBColumns } as any,
  // overflow:'hidden' — подстраховка от визуального вылезания картинки за
  // границу своей колонки (72.8%/100%), та же, что на /journal и /events.
  mentorFeaturedCardOne: { width: '100%', overflow: 'hidden' },
  mentorFeaturedCardTwo: { width: '100%', overflow: 'hidden' },
  mentorFeaturedInnerTwo: { width: EVENT_GRID.secondCardWidth, overflow: 'hidden' },
  mentorFeaturedInnerTwoB: { width: '100%', overflow: 'hidden' },
  mentorFeaturedImage: { width: '100%', backgroundColor: '#E5E5E5' },
  mentorFeaturedImageTwo: { height: EVENT_GRID.secondCardHeight },
  // Отступы label/title под картинкой — буквально те же значения, что у
  // featuredLabelOne/Two(B)/featuredTitleOne/Two(B) на /events: карточки
  // в паре имеют разную высоту картинки (72.8%/248 у второй), и этот сдвиг
  // (20/23 у пустого label-спейсера, 13/15 у заголовка) выравнивает их
  // между собой так же, как там — отсюда и "скопируй вёрстку как в /events".
  mentorFeaturedLabelOne: { marginTop: 20 },
  mentorFeaturedLabelTwo: { marginTop: 23 },
  mentorFeaturedTitleOne: { marginTop: 13, fontSize: 25, lineHeight: 25 },
  mentorFeaturedTitleTwo: { marginTop: 15, lineHeight: 25 },
  mentorFeaturedLabelOneB: { marginTop: 20 },
  mentorFeaturedLabelTwoB: { marginTop: 23 },
  mentorFeaturedTitleOneB: { marginTop: 13, fontSize: 25, lineHeight: 25 },
  mentorFeaturedTitleTwoB: { marginTop: 15, lineHeight: 25 },
  // Строка-тройка — те же rowLabel/rowTitle, что на /events (18/12).
  mentorRowLabel: { marginTop: 18 },
  mentorRowTitle: { marginTop: 12 },
  // Базовый заголовок/дата карточки — те же cardTitleText/cardDate, что на
  // /events (без marginBottom/paddingTop — тех отступов там нет).
  mentorCardExcerpt: { fontFamily: 'Gramatika-Regular', fontSize: 18, lineHeight: 24, color: '#687076', marginTop: 12 },
  mentorCardAuthor: { fontSize: 18, lineHeight: 18, fontFamily: 'Gramatika-Regular', color: '#010101', opacity: 0.5 },
  mentorCardTitleText: { fontSize: 25, lineHeight: 25, fontFamily: 'Gramatika-Regular', color: '#010101' },
  mentorCardDate: { fontSize: 18, fontFamily: 'Gramatika-Regular', color: '#687076', lineHeight: 18, textAlign: 'right', marginTop: 27 },

  eventCard: { width: '31%' },
  eventCardMobile: { width: '47%' },
  eventCardHalf: { width: '47%' },
  eventCardFull: { width: '100%' },
  eventCover: { width: '100%', aspectRatio: 1.2, backgroundColor: '#E5E5E5' },
  eventCoverPlaceholder: { backgroundColor: '#E5E5E5' },
  // Прошедшие события наставника — постоянно в том же затемнении, что и
  // hover-эффект любого кликабельного блока сайта (opacity:0.5, см.
  // app/_layout.tsx), но навсегда, не только при наведении.
  eventDimmed: { opacity: 0.5 },
  eventCardBody: { paddingTop: 10 },
  eventCardTitle: { fontSize: 25, fontFamily: 'Gramatika-Regular', fontWeight: 'regular', color: '#010101', marginBottom: 4, marginTop: 12, lineHeight: 25 },
  // Серый, как категория/дата в журнале (cardCategory/relatedCategory:
  // color:'#687076') — раньше была чёрная (#000), заметно выделялась на
  // фоне остальных подписей на сайте.
  eventCardMeta: { fontSize: 18, fontFamily: 'Gramatika-Regular', color: '#687076', marginTop: 27, lineHeight: 1, textAlign: 'right' },

  // Mobile: полноширинная строка на событие (миниатюра + текст), а не
  // карточки в сетке — см. renderEventCardMobile / референс.
  // Формат — как на /events (width+height заданы явно вместе, без расчёта
  // через один только aspectRatio), по просьбе пользователя унифицировать
  // карточки сайта.
  eventsListMobile: { gap: 28 },
  eventRowMobile: { flexDirection: 'row', gap: 16 },
  eventThumbMobile: { width: 165, height: 120, aspectRatio: 649 / 360, backgroundColor: '#E5E5E5', flexShrink: 0 },
  eventRowBodyMobile: { flex: 1, minHeight: 120, justifyContent: 'space-between' },
  // lineHeight:13.3 — в RN это абсолютные px, не множитель как в CSS;
  // 0.95 × fontSize(14) = 13.3.
  // marginTop:0 — заголовок тут всегда первый/единственный элемент в
  // eventRowBodyMobile (justifyContent:'space-between', без лейбла над
  // ним, см. renderEventCardMobile/renderArticleCardMobile), отступ сверху
  // просто сдвигал его вниз от края картинки.
  eventCardTitleMobile: { fontSize: 14, lineHeight: 13.3, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', marginTop: 0 },
  // Категория статьи в "О чём пишет" — серым и мелко, как дата у события
  // (eventRowDateMobile) — раньше была чёрной и крупной (14px).
  eventRowMetaMobile: { fontSize: 10, lineHeight: 10, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#687076', textAlign: 'right' },
  // Дата у карточки события — серым и мельче, как в карточках на /events
  // (mobileDate там же), а не чёрным текстом в размер category-лейбла.
  eventRowDateMobile: { fontSize: 10, lineHeight: 10, fontFamily: 'Gramatika-Regular', color: '#687076', alignSelf: 'flex-end' },
});
