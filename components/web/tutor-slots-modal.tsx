import { withAuthRedirect } from '@/lib/creator-entry';
import { useRouter } from 'expo-router';
import React, { useEffect, useMemo, useState } from 'react';
import { publicId } from '@/lib/public-paths';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { bookTutorSlot, getPublicTutorList, getPublicTutors, getStudentTutorSlots } from '@/lib/api/tutor';
import { getAuthToken } from '@/lib/auth';
import { slotDateTimeMs } from '@/lib/slots-utils';

import { useIsMobileWeb } from './site-shell';

type SlotItem = { id: string; rawDate: string; time: string; price?: number };
type Step = 'pick' | 'confirm' | 'pending' | 'success' | 'failed';

const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function formatDateHeading(rawDate: string): string {
  const parts = rawDate.split('-');
  if (parts.length !== 3) return rawDate;
  const day = parseInt(parts[2], 10);
  const month = MONTHS_GEN[parseInt(parts[1], 10) - 1];
  return month ? `${day} ${month}` : rawDate;
}

/**
 * "Запись на встречу" — настоящий Modal (не отдельный route, как было
 * раньше, см. git history/app/(tabs)/explore/[id]/slots.web.tsx) — поэтому
 * страница наставника остаётся смонтированной и видна ЗАТЕМНЁННОЙ позади,
 * а не пропадает вовсе (с отдельным route фон затемнения был поверх
 * пустоты — та же претензия, что и у остальных модалок сайта). Используется
 * и из explore/[id].web.tsx (кнопка "Записаться" открывает этот Modal на
 * месте, без перехода по ссылке), и из самого route-файла slots.web.tsx
 * (оставлен для прямых/расшаренных ссылок на /explore/:id/slots — там
 * настоящего "фона позади" по понятным причинам нет, но вести себя
 * страница должна так же).
 */
export function TutorSlotsModal({ tutorId, visible, onClose }: { tutorId: string; visible: boolean; onClose: () => void }) {
  const router = useRouter();
  const isMobile = useIsMobileWeb();

  const [mentorName, setMentorName] = useState('');
  const [mentorPrice, setMentorPrice] = useState('');
  const [slots, setSlots] = useState<SlotItem[]>([]);
  const [authorized, setAuthorized] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<SlotItem | null>(null);
  const [step, setStep] = useState<Step>('pick');
  const [isBooking, setIsBooking] = useState(false);
  const [bookError, setBookError] = useState('');
  useEffect(() => {
    if (!visible || !tutorId) return;
    // Сбрасываем на "выбор слота" при каждом открытии — иначе повторное
    // открытие модалки после закрытия на шаге "Оплата прошла"/"не прошла"
    // покажет тот же финальный шаг, а не свежий список слотов.
    setStep('pick');
    setError('');
    setSlots([]);
    setSelected(null);
    setBookError('');
    setLoading(true);
    let active = true;
    (async () => {
      try {
        const token = await getAuthToken();
        if (!active) return;
        if (!token) {
          onClose();
          router.push(withAuthRedirect('/login', `/explore/${encodeURIComponent(tutorId)}?book=1`) as any);
          return;
        }
        setAuthorized(true);

        const [authList, publicList] = await Promise.all([getPublicTutorList(), getPublicTutors()]);
        const tutor = authList.find((t) => t.id === publicId(tutorId) || t.mentorSlug === tutorId) ?? publicList.find((t) => t.id === publicId(tutorId) || t.mentorSlug === tutorId);
        if (active && tutor) {
          setMentorName(tutor.fullName ?? '');
          // hourlyRate — Postgres decimal без transformer'а, бэкенд отдаёт
          // его строкой ("7000.00"), не числом.
          const rateRaw = (tutor as any).hourlyRate ?? (tutor as any).hourly_rate ?? (tutor as any).pricePerHour;
          const rate = typeof rateRaw === 'string' ? parseFloat(rateRaw) : rateRaw;
          if (typeof rate === 'number' && !isNaN(rate) && rate > 0) setMentorPrice(`${rate.toLocaleString('ru-RU')} Р`);
        }

        if (!tutor) throw new Error('Профиль наставника недоступен. Вернитесь в каталог и выберите наставника.');
        const apiSlots = await getStudentTutorSlots(tutor.id);
        const nowTs = Date.now();
        const filtered = apiSlots.filter((s) => {
          if (s.status !== 'free' && s.status !== 'available') return false;
          // s.time — "HH:MM:SS" с бэка, не "HH:MM" (см. slotDateTimeMs) —
          // наивное добавление ":00" давало невалидную дату, и слоты
          // считались прошедшими независимо от реальной даты/времени.
          return slotDateTimeMs(s.date, s.time) > nowTs;
        });
        if (active) setSlots(filtered.map((s) => ({ id: s.id, rawDate: s.date, time: s.time.slice(0, 5), price: s.price })));
      } catch (e: any) {
        if (active) setError(/[а-яё]/i.test(e?.message) ? e.message : 'Не удалось загрузить расписание. Проверьте соединение и попробуйте ещё раз.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; setAuthorized(false); };
    // onClose/router нарочно не в зависимостях: onClose обычно инлайновая
    // стрелочная функция родителя (новая на каждый рендер) — включи её
    // сюда, и эффект перезапускался бы на каждый ре-рендер родителя, а не
    // только при реальном открытии модалки/смене наставника.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tutorId, visible]);

  const groupedSlots = useMemo(() => {
    const map = new Map<string, SlotItem[]>();
    slots.forEach((s) => {
      const list = map.get(s.rawDate) ?? [];
      list.push(s);
      map.set(s.rawDate, list);
    });
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [slots]);

  function handleNext() {
    if (!selected) return;
    setBookError('');
    setStep('confirm');
  }

  async function handleBook() {
    if (!selected || isBooking) return;
    setIsBooking(true);
    setBookError('');
    try {
      const result = await bookTutorSlot(selected.id);
      if (result.status === 'redirect') {
        window.location.assign(result.url);
        return;
      }
      if (result.status === 'pending' && result.id) {
        window.location.assign('/myevents?sessionPayment=' + encodeURIComponent(result.id));
        return;
      }
      setStep(result.status === 'confirmed' ? 'success' : 'pending');
    } catch (e: any) {
      setBookError(/[а-яё]/i.test(e?.message) ? e.message : 'Не удалось завершить запись. Проверьте статус консультации в личном кабинете.');
      setStep('failed');
    } finally {
      setIsBooking(false);
    }
  }

  function handleBackOrClose() {
    if (isBooking) return;
    if (step === 'confirm') {
      setStep('pick');
      return;
    }
    onClose();
  }

  const selectedLocalTime = selected ? new Date(slotDateTimeMs(selected.rawDate, selected.time))
    .toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' }) : '';

  return (
    <Modal transparent visible={visible && authorized} animationType="fade" onRequestClose={handleBackOrClose}>
      <ScrollView style={styles.root} contentContainerStyle={styles.backdrop}>
        <View style={[styles.modalCard, isMobile && styles.modalCardMobile]}>
          {/* Заголовок и ✕ — flex-ряд (не absolute + паддинг-компенсация,
              как было): так они физически не могут перекрыться, независимо
              от длины текста заголовка — старая раскладка давала баг
              "крестик не закрывает", когда DOM-бокс заголовка (даже с
              резервирующим paddingRight) всё равно перехватывал клик по ✕
              на узких экранах. */}
          <View style={styles.modalHeaderRow}>
            {step === 'pick' ? (
              <View style={styles.modalHeaderTextCol}>
                <Text style={[styles.title, isMobile && styles.titleMobile]}>{mentorName || 'Наставник'}</Text>
                <Text style={styles.subtitle}>Запись на встречу · время в UTC</Text>
                {mentorPrice ? <Text style={styles.price}>Стоимость консультации: {mentorPrice} в час</Text> : null}
              </View>
            ) : (
              <Text style={[styles.title, isMobile && styles.titleMobile, step === 'failed' && styles.titleError]}>
                {step === 'confirm' ? 'Подтверждение записи'
                  : step === 'pending' ? 'Проверяем оплату'
                  : step === 'failed' ? 'Запись не подтверждена'
                  : 'Запись подтверждена'}
              </Text>
            )}
            <Pressable onPress={handleBackOrClose} hitSlop={8}>
              <Text style={styles.closeText}>✕</Text>
            </Pressable>
          </View>

          {loading ? (
            <View style={styles.centered}><ActivityIndicator size="large" color="#010101" /></View>
          ) : error ? (
            <Text style={styles.errorText}>{error}</Text>
          ) : step === 'success' || step === 'pending' ? (
            <View style={styles.successBody}>
              <Text style={styles.successText}>{step === 'pending'
                ? 'Платёж обрабатывается. Проверьте «Мои записи» перед повторной оплатой.'
                : Number(selected?.price) === 0 ? 'Вы записаны на бесплатную встречу.' : 'Встреча оплачена.'}</Text>
            </View>
          ) : step === 'failed' ? (
            <View style={styles.failedBody}>
              <Text style={styles.failedMessage}>{bookError}</Text>
              <Pressable onPress={onClose}><Text style={styles.payLink}>Закрыть</Text></Pressable>
            </View>
          ) : step === 'confirm' && selected ? (
            <View>
              <View style={styles.confirmRow}>
                <Text style={styles.confirmMentorName}>{mentorName || 'Наставник'}</Text>
                <Text style={styles.confirmDate}>{formatDateHeading(selected.rawDate)}, {selected.time} UTC</Text>
              </View>
              {selected.price != null ? <Text style={styles.confirmPrice}>{Number(selected.price) === 0 ? 'Бесплатно' : Number(selected.price).toLocaleString('ru-RU') + ' ₽'}</Text> : null}

              <Text style={styles.subtitle}>Ваше местное время · {selectedLocalTime}</Text>
              <Text style={styles.subtitle}>60 минут · индивидуальная видеовстреча</Text>
              <Text style={styles.subtitle}>После подтверждения ссылка появится в разделе «Мои записи» → «Встречи».</Text>
              <Text style={styles.subtitle}>При отмене за 24 часа или раньше оплата возвращается. При более поздней отмене возврата нет.</Text>

              <Pressable onPress={handleBackOrClose} disabled={isBooking}>
                <Text style={styles.payLink}>Назад к расписанию</Text>
              </Pressable>
              <Pressable style={styles.payLinkSpacing} onPress={handleBook} disabled={isBooking}>
                <Text style={[styles.payLink, isBooking && styles.payLinkDisabled]}>{isBooking ? 'Оформляем…' : Number(selected.price) === 0 ? 'Записаться' : 'Оплатить'}</Text>
              </Pressable>
            </View>
          ) : groupedSlots.length === 0 ? (
            <Text style={styles.emptyText}>Нет доступных слотов</Text>
          ) : (
            <View>
              {groupedSlots.map(([rawDate, list]) => (
                <View key={rawDate} style={styles.dateGroup}>
                  <Text style={styles.dateHeading}>{formatDateHeading(rawDate)}</Text>
                  <View style={styles.timeRow}>
                    {list.map((slot) => {
                      const active = selected?.id === slot.id;
                      return (
                        <Pressable key={slot.id} style={[styles.timeChip, active && styles.timeChipActive]} onPress={() => setSelected(slot)}>
                          <Text style={[styles.timeChipText, active && styles.timeChipTextActive]}>{slot.time}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              ))}
              <Pressable
                style={[styles.nextLink, !selected && styles.nextLinkDisabled]}
                onPress={handleNext}
                disabled={!selected}
              >
                <Text style={[styles.nextLinkText, !selected && styles.nextLinkTextDisabled]}>Далее</Text>
              </Pressable>
            </View>
          )}
        </View>
      </ScrollView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  backdrop: { flexGrow: 1, minHeight: '100%', alignItems: 'center', justifyContent: 'center', paddingVertical: 40, paddingHorizontal: 16, backgroundColor: 'rgba(24,24,24,0.45)' } as any,
  modalCard: { width: '100%', maxWidth: 560, backgroundColor: '#fff', padding: 32 },
  modalCardMobile: { maxWidth: 420, padding: 20 },
  // Заголовок и ✕ — flex-ряд, не absolute-позиционирование (см. комментарий
  // в JSX) — physически не могут перекрыться независимо от длины заголовка.
  modalHeaderRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  modalHeaderTextCol: { flex: 1 },
  closeText: { fontSize: 18, color: '#687076', padding: 4 },

  // flex:1/minWidth:0 — на шагах без modalHeaderTextCol (confirm/pending/
  // success/failed) title рендерится прямо в modalHeaderRow, рядом с ✕, и
  // должен сжиматься/переноситься в оставшееся место, а не выталкивать ✕
  // за пределы ряда.
  title: { flex: 1, minWidth: 0, fontSize: 40, lineHeight: 36, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', marginBottom: 35 },
  titleMobile: { fontSize: 25, lineHeight: 28 },
  subtitle: { fontSize: 18, fontFamily: 'Gramatika-Regular', color: '#687076', marginTop: 0, marginBottom: 8 },
  price: { fontSize: 18, fontFamily: 'Gramatika-Regular', color: '#010101', marginBottom: 24 },
  centered: { alignItems: 'center', justifyContent: 'center', paddingVertical: 48 },
  errorText: { fontSize: 18, fontFamily: 'Gramatika-Regular', color: '#E02D2D', marginTop: 12, marginBottom: 4 },
  emptyText: { fontSize: 18, fontFamily: 'Gramatika-Regular', color: '#687076' },

  dateGroup: { marginTop: 20 },
  dateHeading: { fontSize: 18, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', marginBottom: 10 },
  timeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  timeChip: { paddingVertical: 10, paddingHorizontal: 18, borderWidth: 1, borderColor: '#D6DBE0', borderRadius: 24 },
  timeChipActive: { backgroundColor: '#010101', borderColor: '#010101' },
  timeChipText: { fontSize: 18, fontFamily: 'Gramatika-Regular', color: '#010101' },
  timeChipTextActive: { color: '#FAFAFA' },

  nextLink: { alignSelf: 'flex-start', marginTop: 28 },
  nextLinkDisabled: { opacity: 0.5 },
  nextLinkText: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 18, color: '#E02D2D' },
  nextLinkTextDisabled: { color: '#9B9B9B' },

  confirmRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  confirmMentorName: { fontSize: 18, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101' },
  confirmDate: { fontSize: 18, fontFamily: 'Gramatika-Regular', color: '#010101' },
  confirmPrice: { fontSize: 18, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#010101', marginTop: 8 },

  payLink: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 18, color: '#E02D2D' },
  payLinkDisabled: { color: '#9B9B9B' },
  payLinkSpacing: { alignSelf: 'flex-end', marginTop: 40 },


  successBody: { marginTop: 8, gap: 8 },
  successText: { fontSize: 18, lineHeight: 22, fontFamily: 'Gramatika-Regular', color: '#687076' },

  titleError: { color: '#E02D2D' },
  failedBody: { marginTop: 8 },
  failedMessage: { fontSize: 18, fontFamily: 'Gramatika-Regular', color: '#E02D2D', marginBottom: 40 },
});
