import { mentorPath } from '@/lib/public-paths';
import { mentorAvailability, mentorNewDatesContact } from '@/lib/mentor-catalog';
import { paginationPages } from '@/lib/pagination';
import { useFocusEffect } from '@react-navigation/native';
import { Image } from 'expo-image';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { SiteFooter } from '@/components/web/site-footer';
import { TutorSlotsModal } from '@/components/web/tutor-slots-modal';
import { scrollSiteContentToTop, SiteShell, useIsMobileWeb } from '@/components/web/site-shell';
import { TOPICS } from '@/constants/topics';
import { useSiteSettings } from '@/hooks/use-site-settings';
import { getPublicTutorList, type PublicTutor } from '@/lib/api/tutor';
import { getCabinetAccess } from '@/lib/api/tutor-application';
import { getUserProfile } from '@/lib/auth';

const PLACEHOLDER_AVATAR = require('@/assets/images/avatar.png');

// Последняя пилька рубрикатора — отдельно и прижата вправо (по логотипу в
// шапке), как "Обсуждение" на /events (см. filterPillRight).
const LAST_TOPIC_RIGHT_ALIGNED = 'Новые увлечения';

/**
 * Высота фото у карточки — не унифицированный кроп и не реальная пропорция
 * самого фото (та у наставников почти всегда ~квадратная, разницы не видно),
 * а заданный по позиции в сетке паттерн — ровно как на референсе (карточки
 * 410/340/341/358 в первом ряду, 358/341/410/340 — во втором, значения даны
 * пользователем при базовой ширине карточки 340). Ratio = height/width.
 * Чётные и нечётные ряды (по 4 колонки на десктопе) используют разный
 * порядок, паттерн просто повторяется построчно. Это — ТОЛЬКО десктоп (см.
 * MOBILE_AVATAR_RATIO ниже): на мобильном карточки договорились делать
 * одинаковой высоты.
 */
const AVATAR_HEIGHT_RATIO_ROWS: number[][] = [
  [410 / 340, 340 / 340, 341 / 340, 358 / 340],
  [358 / 340, 341 / 340, 410 / 340, 340 / 340],
];
function avatarHeightRatio(index: number, columns: number): number {
  const row = Math.floor(index / columns) % 2;
  const col = index % columns % AVATAR_HEIGHT_RATIO_ROWS[row].length;
  return AVATAR_HEIGHT_RATIO_ROWS[row][col];
}

// На мобильном карточки наставников — одинаковой высоты (в отличие от
// десктопа, где высота намеренно разная по позиции, см. комментарий выше).
// Раньше было 341/340 (фактически квадрат) — пользователь попросил сделать
// фото прямоугольным, не квадратным; 1.2 — тот же портретный кроп, что и
// у фото наставника на его собственной странице (110×132, см. avatarMobile
// в explore/[id].web.tsx).
const MOBILE_AVATAR_RATIO = 1.2;

// Вынесена в отдельный компонент просто для читаемости (была инлайн в .map).
// Чб/цветной переключается настоящим CSS ":hover" (см. [data-mentor-avatar]
// в app/+html.tsx), а не React-состоянием: react-native-web не пробрасывает
// произвольные CSS-свойства вроде "filter" через style — отбрасывает их
// молча (проверено — атрибут dataSet пробрасывается, а style.filter нет),
// и у него в принципе нет ":hover" на уровне StyleSheet. CSS-хover заодно
// бесплатно не трогает тач-устройства — там filter остаётся chb всегда.
function TutorCard({
  tutor, isOwn, ratio, isMobile, onBook, onEdit,
}: {
  tutor: PublicTutor; isOwn: boolean; ratio: number; isMobile: boolean;
  onBook: () => void; onEdit: () => void;
}) {
  const shortBio = tutor.shortBio ?? tutor.short_bio ?? '';
  const rate = Number(tutor.hourlyRate ?? tutor.hourly_rate ?? tutor.pricePerHour);
  const availability = mentorAvailability(tutor, isOwn);
  const newDatesContact = availability.action === 'dates' ? mentorNewDatesContact(tutor) : undefined;
  const [showDatesHelp, setShowDatesHelp] = useState(false);
  return (
    <View style={[styles.card, isMobile && styles.cardMobile]}>
      <Pressable {...({ href: mentorPath(tutor) } as any)}>
        <View style={[styles.avatarBox, { paddingBottom: `${ratio * 100}%` }]}>
          <Image
            source={tutor.avatarUrl && !tutor.avatarUrl.startsWith('blob:') ? { uri: tutor.avatarUrl } : PLACEHOLDER_AVATAR}
            style={styles.avatar}
            resizeMode="cover"
            {...({ dataSet: { mentorAvatar: 'true' } } as any)}
          />
        </View>
        {shortBio ? <Text style={[styles.shortBio, isMobile && styles.shortBioMobile]} numberOfLines={2}>{shortBio}</Text> : null}
        <Text style={styles.name}>{tutor.fullName}{isOwn ? ' (вы)' : ''}</Text>
      </Pressable>
      {Number.isFinite(rate) && rate > 0 ? <Text style={styles.cardMeta}>{rate.toLocaleString('ru-RU')} ₽ в час</Text> : null}
      {'detail' in availability ? <Text style={styles.cardMeta}>{availability.detail}</Text> : null}
      {availability.action !== 'profile' ? (
        <Pressable
          style={styles.cardAction}
          accessibilityRole={newDatesContact ? 'link' : 'button'}
          {...(newDatesContact ? { href: newDatesContact } : {
            onPress: availability.action === 'book' ? onBook : availability.action === 'edit' ? onEdit : () => setShowDatesHelp(value => !value),
          }) as any}
        >
          <Text style={styles.cardActionText}>{availability.label}</Text>
        </Pressable>
      ) : null}
      {showDatesHelp && availability.action === 'dates' && !newDatesContact ? (
        <Text style={styles.cardMeta} accessibilityLiveRegion="polite">Наставник не указал способ связи. Когда появятся новые даты, они будут видны здесь.</Text>
      ) : null}
    </View>
  );
}

export default function MentorsScreenWeb() {
  const router = useRouter();
  const isMobile = useIsMobileWeb();
  // ?tag=... — переход по клику на хэштег на странице наставника (см.
  // TagList/onTagPress там) — список наставников с этим тегом.
  const { tag: tagParam } = useLocalSearchParams<{ tag?: string }>();
  const activeTag = typeof tagParam === 'string' ? tagParam : Array.isArray(tagParam) ? tagParam[0] : null;
  const [tutors, setTutors] = useState<PublicTutor[]>([]);
  const [myId, setMyId] = useState<string | null>(null);
  const [access, setAccess] = useState<Awaited<ReturnType<typeof getCabinetAccess>>>();
  const [bookingTutor, setBookingTutor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Как на /events: клик подсвечивает пилюлю (активная — чёрная и жирная,
  // остальные — серые). Фильтрует по tutor.specialization (см. TOPICS).
  const [category, setCategory] = useState<string | null>(null);
  const { topics: adminTopics } = useSiteSettings();
  const topicsList = adminTopics.length > 0 ? adminTopics : TOPICS;
  const [page, setPage] = useState(1);
  // Вариант Б (серый по умолчанию, красный только при наведении) — тот же
  // приём, что и у «Написать текст» на /journal (см. writeTextHovered там).
  const [becomeTutorHovered, setBecomeTutorHovered] = useState(false);

  const load = useCallback(async () => {
    try {
      setError(null);
      void Promise.all([getUserProfile(), getCabinetAccess()]).then(([profile, viewer]) => {
        setAccess(viewer);
        setMyId(viewer.role ? profile?.id ?? null : null);
      }).catch(() => {});
      setTutors(await getPublicTutorList());
    } catch {
      setError('Не удалось загрузить наставников');
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { setLoading(true); load(); }, [load]));
  useEffect(() => { setPage(1); setCategory(null); }, [activeTag]);

  const filteredTutors = tutors
    .filter((t) => !category || t.specialization?.split(',').map((item) => item.trim()).includes(category))
    .filter((t) => !activeTag || t.tags?.includes(activeTag));

  // Пагинация — 4 строки контента на страницу. Колонок в строке разное
  // число на десктопе/мобильном (см. card/cardMobile: ширина за вычетом промежутков,
  // т.е. 4 и 2 в ряд), поэтому и размер страницы разный.
  const COLS_DESKTOP = 4;
  const COLS_MOBILE = 2;
  const ROWS_PER_PAGE = 4;
  const pageSize = (isMobile ? COLS_MOBILE : COLS_DESKTOP) * ROWS_PER_PAGE;
  const totalPages = Math.max(1, Math.ceil(filteredTutors.length / pageSize));
  // Переключение страницы должно возвращать наверх списка (scrollArea в
  // SiteShell), иначе после клика пользователь остаётся внизу — там, где
  // была прежняя страница.
  const goToPage = (n: number) => { setPage(n); scrollSiteContentToTop(); };
  // Фильтр/смена раскладки могли сделать текущую страницу несуществующей.
  useEffect(() => { if (page > totalPages) setPage(totalPages); }, [page, totalPages]);
  const pageTutors = filteredTutors.slice((page - 1) * pageSize, page * pageSize);
  const needsProfile = access?.application?.needsProfile === true;
  const isApplicationPending = access?.application?.status === 'pending' && !needsProfile;
  const canApply = needsProfile || access?.role === null || (access?.role === 'student' && !isApplicationPending);
  const showApplication = isApplicationPending || canApply;

  function apply() {
    router.push((access?.role ? '/register-tutor-step2?existing=1' : '/register-tutor') as any);
  }

  function selectCategory(next: string | null) {
    setCategory(next);
    setPage(1);
  }

  function clearTagFilter() {
    router.replace('/explore' as any);
    setPage(1);
  }

  return (
    <SiteShell>
      <ScrollView contentContainerStyle={[styles.scrollContent, isMobile && styles.scrollContentMobile]}>
      <View style={[styles.pageContent, isMobile && styles.pageContentMobile]}>
        <Pressable onPress={() => selectCategory(null)}>
          <Text style={[styles.title, isMobile && styles.titleMobile]}>Наставники</Text>
        </Pressable>

        {activeTag && isMobile ? (
          <Pressable style={styles.activeTagChip} onPress={clearTagFilter}>
            <Text style={styles.activeTagChipText}>#{activeTag}</Text>
          </Pressable>
        ) : null}

        {isMobile ? null : (
          <View style={styles.filtersRow}>
            <View style={styles.filtersGroup}>
              {activeTag ? (
                <Pressable onPress={clearTagFilter}>
                  <Text style={[styles.filterPillText, styles.filterPillTextActive]}>#{activeTag}</Text>
                </Pressable>
              ) : topicsList.filter((c) => c !== LAST_TOPIC_RIGHT_ALIGNED).map((c) => {
                const active = c === category;
                return (
                  <Pressable key={c} onPress={() => selectCategory(active ? null : c)}>
                    <Text style={[styles.filterPillText, active && styles.filterPillTextActive]}>{c}</Text>
                  </Pressable>
                );
              })}
            </View>
            {showApplication ? <Pressable
              style={styles.filterPillRight}
              disabled={isApplicationPending}
              onPress={apply}
              onHoverIn={() => setBecomeTutorHovered(true)}
              onHoverOut={() => setBecomeTutorHovered(false)}
            >
              <Text style={[styles.becomeTutorPillText, canApply && becomeTutorHovered && styles.becomeTutorPillTextHover]}>{isApplicationPending ? 'Заявка на рассмотрении' : 'Стать наставником'}</Text>
            </Pressable> : null}
          </View>
        )}

        {loading ? (
          <View style={styles.centered}><ActivityIndicator size="large" color="#010101" /></View>
        ) : error ? (
          <View style={styles.centered}><Text style={styles.errorText}>{error}</Text></View>
        ) : filteredTutors.length === 0 ? (
          <View style={styles.centered}><Text style={styles.emptyText}>Наставники не найдены</Text></View>
        ) : (
          <>
            <View style={[styles.grid, isMobile && styles.gridMobile]}>
              {pageTutors.map((tutor, index) => {
                const isOwn = tutor.id === myId;
                const ratio = isMobile ? MOBILE_AVATAR_RATIO : avatarHeightRatio(index, COLS_DESKTOP);
                return (
                  <TutorCard
                    key={tutor.id}
                    tutor={tutor}
                    isOwn={isOwn}
                    ratio={ratio}
                    isMobile={isMobile}
                    onBook={() => setBookingTutor(tutor.mentorSlug ?? tutor.id)}
                    onEdit={() => router.push('/profile?open=edit' as any)}
                  />
                );
              })}
            </View>

            {totalPages > 1 ? (
              <View style={styles.pagination}>
                <Pressable
                  style={[styles.paginationArrow, page === 1 && styles.paginationArrowDisabled]}
                  onPress={() => goToPage(Math.max(1, page - 1))}
                  disabled={page === 1}
                >
                  <Text style={styles.paginationArrowText}>‹</Text>
                </Pressable>
                {paginationPages(page, totalPages).map((n) => (
                  <Pressable key={n} style={[styles.paginationPage, n === page && styles.paginationPageActive]} onPress={() => goToPage(n)}>
                    <Text style={[styles.paginationPageText, n === page && styles.paginationPageTextActive]}>{n}</Text>
                  </Pressable>
                ))}
                <Pressable
                  style={[styles.paginationArrow, page === totalPages && styles.paginationArrowDisabled]}
                  onPress={() => goToPage(Math.min(totalPages, page + 1))}
                  disabled={page === totalPages}
                >
                  <Text style={styles.paginationArrowText}>›</Text>
                </Pressable>
              </View>
            ) : null}
          </>
        )}

        {isMobile && showApplication ? (
          <Pressable style={[styles.becomeTutorButton, isApplicationPending && styles.applicationPending]} disabled={isApplicationPending} onPress={apply}>
            <Text style={styles.becomeTutorButtonText}>{isApplicationPending ? 'Заявка на рассмотрении' : 'Стать наставником'}</Text>
          </Pressable>
        ) : null}
      </View>

        <SiteFooter showPartners />
      </ScrollView>
      {bookingTutor ? <TutorSlotsModal tutorId={bookingTutor} visible onClose={() => { setBookingTutor(null); void load(); }} /> : null}
    </SiteShell>
  );
}

const styles = StyleSheet.create({
  scrollContent: { paddingTop: 24, paddingBottom: 24 },
  scrollContentMobile: { paddingTop: 0 },
  pageContent: { paddingHorizontal: 32 },
  pageContentMobile: { paddingHorizontal: 20 },
  title: { fontSize: 40, lineHeight: 36, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', marginBottom: 0, marginTop: 62 },
  // marginTop:0 — отступ до заголовка на мобильном даёт только стрелка
  // "назад" в шапке (5px, см. site-header.tsx).
  titleMobile: { fontSize: 25, lineHeight: 28, marginBottom: 12, marginTop: 0 },
  // Пильки — стиль и поведение как на /events: просто текст без рамки/фона,
  // кликабельны, активная — чёрная и жирная, остальные — серые. Последняя
  // ("Новые увлечения") — отдельно и прижата вправо по логотипу (см.
  // filterPillRight на /events — то же значение marginRight).
  // Активный фильтр по тегу (переход по клику на #хэштег на странице
  // наставника, см. TagList/onTagPress) — чип с крестиком сбрасывает фильтр.
  activeTagChip: { alignSelf: 'flex-start', marginTop: 12, marginBottom: 32 },
  activeTagChipText: { fontFamily: 'Gramatika-Regular', fontSize: 16, color: '#687076' },
  filtersRow: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 80, marginTop: 68 },
  filtersGroup: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 46, rowGap: 12, flexShrink: 1 },
  filterPillRight: { marginLeft: 'auto', flexShrink: 0, paddingLeft: 24 },
  filterPillText: { fontFamily: 'Gramatika-Regular', fontSize: 30, lineHeight: 27, color: '#838383' },
  filterPillTextActive: { color: '#010101', fontFamily: 'Gramatika-Regular', fontWeight: 'normal' },
  // Вариант Б, тот же, что и «Написать текст» на /journal и «Создать
  // событие» на /events — серый по умолчанию, красный только при наведении
  // (через собственный hover-стейт, см. becomeTutorHovered выше).
  becomeTutorPillText: { fontFamily: 'Gramatika-Regular', fontSize: 30, lineHeight: 27, color: '#838383' },
  becomeTutorPillTextHover: { color: '#E02D2D' },
  centered: { alignItems: 'center', justifyContent: 'center', paddingVertical: 64 },
  errorText: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#E02D2D', textAlign: 'center' },
  emptyText: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#687076' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', columnGap: 24, rowGap: 48, width: '100%' },
  // Отступ сверху на мобильном — как у mobileList на /events (gap:28,
  // marginTop:30) — без него сетка начиналась почти вплотную под
  // заголовком, с меньшим зазором от стрелки "назад" в шапке, чем на
  // остальных списковых страницах.
  gridMobile: { marginTop: 30 },
  pagination: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 40 },
  paginationArrow: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  paginationArrowDisabled: { opacity: 0.3 },
  paginationArrowText: { fontSize: 20, fontFamily: 'Gramatika-Regular', color: '#010101' },
  paginationPage: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  paginationPageActive: { backgroundColor: '#111' },
  paginationPageText: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#010101' },
  paginationPageTextActive: { color: '#FAFAFA' },
  // Та же чёрная кнопка на всю ширину, что и «Создать событие» на /events
  // (мобильный список) — здесь даёт доступ к «Стать наставником», раз
  // десктопная пилюля рубрикатора на мобильном скрыта целиком.
  becomeTutorButton: { backgroundColor: '#111', alignItems: 'center', paddingVertical: 16, marginTop: 24 },
  becomeTutorButtonText: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#FAFAFA' },
  applicationPending: { backgroundColor: '#687076' },
  // Без рамки, крупное фото на всю ширину карточки (~0.83 портретный кадр
  // вместо круглого аватара) — см. референс. Ровно 4 колонки на десктопе
  // (не auto-fit — flexGrow:1 при полной ширине CONTENT_MAX_WIDTH давал 5),
  // высота каждой карточки своя (alignItems:'flex-start' на grid — без
  // растяжения по строке), 2 колонки на мобильном.
  card: { flexBasis: 'calc((100% - 72px) / 4)' as any, flexGrow: 0, minWidth: 0 },
  // Две колонки с одним промежутком 24px.
  cardMobile: { flexBasis: 'calc((100% - 24px) / 2)' as any },
  // paddingBottom-в-процентах вместо aspectRatio: последний ломается для
  // "портретных" (height>width) картинок внутри column-flex контейнера —
  // aspect-ratio там игнорируется браузером и картинка схлопывается по
  // высоте (проверено: воспроизводится стабильно для этого случая, но не
  // для featuredImage на /events — там aspect-ratio >1, альбомный кадр).
  // paddingBottom % всегда считается от ширины элемента, поэтому надёжен.
  avatarBox: { width: '100%', position: 'relative', backgroundColor: '#E5E5E5', marginBottom: 14 },
  avatar: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%' },
  name: { fontSize: 22, lineHeight: 25, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101' },
  shortBio: { fontSize: 16, lineHeight: 17, fontFamily: 'Gramatika-Regular', color: 'rgba(131, 131, 131, 1.00)', marginBottom: 6 },
  // Та же единая высота серых подписей-метаданных на мобильном, что у даты
  // события/категории статьи/роли наставника (10/10) — раньше была 16/17.
  shortBioMobile: { fontSize: 10, lineHeight: 10 },
  cardMeta: { marginTop: 6, fontSize: 14, lineHeight: 18, fontFamily: 'Gramatika-Regular', color: '#687076' },
  cardAction: { marginTop: 8, alignSelf: 'flex-start' },
  cardActionText: { fontSize: 16, lineHeight: 20, fontFamily: 'Gramatika-Regular', color: '#E02D2D' },
});
