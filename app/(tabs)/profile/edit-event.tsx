import { EVENT_DESCRIPTION_MAX_CHARS, EVENT_TITLE_MAX_CHARS } from '@/lib/event-limits';
import { AdminTagsInput, useEventTags } from '@/components/admin/tags-input';
import { EVENT_FORMATS } from '@/lib/event-filters';
import DateTimePicker from '@react-native-community/datetimepicker';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Image,
    Keyboard,
    KeyboardAvoidingView,
    Modal,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { endpoints } from '@/constants/env';
import { updateEvent, uploadEventImage, type EventPatchBody } from '@/lib/api/events';
import { getAuthToken } from '@/lib/auth';

function formatDate(d: Date): string {
  const day = d.getDate();
  const month = d.getMonth() + 1;
  const year = d.getFullYear();
  return `${day}.${month}.${year}`;
}

function formatTime(d: Date): string {
  const hh = d.getHours();
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function toDatetimeRange(date: Date, timeStr: string): { start: string; end: string } | null {
  const m = timeStr.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const h = parseInt(m[1], 10);
  const min = parseInt(m[2], 10);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate(), h, min, 0);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return { start: start.toISOString(), end: end.toISOString() };
}

export default function EditEventScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();

  const [loadingEvent, setLoadingEvent] = useState(true);
  const [moderationComment, setModerationComment] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const eventTags = useEventTags();
  const initialMetadata = useRef<{ category: string | null; tags: string[] }>({ category: null, tags: [] });
  const [description, setDescription] = useState('');
  const [date, setDate] = useState<Date | null>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [timeDate, setTimeDate] = useState<Date | null>(null);
  const [timeStr, setTimeStr] = useState('');
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [price, setPrice] = useState('');
  const [isEditingPrice, setIsEditingPrice] = useState(false);
  const [maxParticipants, setMaxParticipants] = useState('');
  const [coverUri, setCoverUri] = useState<string | null>(null);   // local picked file
  const [existingCoverUrl, setExistingCoverUrl] = useState<string | null>(null); // from API
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [hasPaidRegistrations, setHasPaidRegistrations] = useState(false);

  const webDateRef = useRef<any>(null);
  const webTimeRef = useRef<any>(null);

  const priceValue = price ? parseInt(price) || 0 : 0;
  const commission = priceValue * 0.1;
  const finalAmount = priceValue - commission;

  // Load existing event data
  useEffect(() => {
    if (!id) return;
    let active = true;
    const load = async () => {
      try {
        const token = await getAuthToken();
        if (!token) { router.replace('/login'); return; }
        const res = await fetch(`${endpoints.events}/${id}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) throw new Error(`Ошибка загрузки (${res.status})`);
        const data = await res.json() as Record<string, any>;
        // unwrap if needed
        const event = data?.data ?? data?.event ?? data;
        if (!active) return;
        setTitle(event.title ?? '');
        setCategory(event.category ?? null);
        eventTags.reset(event.tags ?? []);
        initialMetadata.current = { category: event.category ?? null, tags: event.tags ?? [] };
        setDescription(event.description ?? '');
        if (event.price != null) {
          setPrice(String(event.price));
        }
        const paidRaw =
          event.hasPaidRegistrations ?? event.has_paid_registrations ??
          event.paid_registrations_count ?? event.paidRegistrationsCount ?? 0;
        setHasPaidRegistrations(typeof paidRaw === 'boolean' ? paidRaw : Number(paidRaw) > 0);
        if (event.max_participants != null) {
          setMaxParticipants(String(event.max_participants));
        }
        const cover = event.coverUrl ?? event.cover_url ?? null;
        if (cover) setExistingCoverUrl(cover);
        const modComment = event.admin_moderation_comment ?? event.adminModerationComment ?? null;
        setModerationComment(typeof modComment === 'string' && modComment.trim() ? modComment.trim() : null);
        const dtStart = event.datetime_start ?? event.datetimeStart;
        if (dtStart) {
          const d = new Date(dtStart);
          setDate(d);
          setTimeDate(d);
          setTimeStr(formatTime(d));
        }
      } catch (e: any) {
        if (active) Alert.alert('Ошибка', e?.message ?? 'Не удалось загрузить событие');
      } finally {
        if (active) setLoadingEvent(false);
      }
    };
    load();
    return () => { active = false; };
  }, [id, router]);

  async function pickCover() {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') { Alert.alert('Ошибка', 'Необходимо разрешение на доступ к фотографиям'); return; }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [16, 9],
      quality: 0.8,
    });
    if (!result.canceled && result.assets[0]) {
      const uri = result.assets[0].uri;
      if (Platform.OS === 'web' && uri.startsWith('blob:')) {
        try {
          const resp = await fetch(uri);
          const blob = await resp.blob();
          const dataUri = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as string);
            reader.onerror = reject;
            reader.readAsDataURL(blob);
          });
          setCoverUri(dataUri);
        } catch {
          setCoverUri(uri);
        }
      } else {
        setCoverUri(uri);
      }
    }
  }

  async function handleSave() {
    if (!id) return;
    setStatusMessage(null);
    if (!hasPaidRegistrations && !title.trim()) { Alert.alert('Ошибка', 'Введите название'); return; }

    const patch: EventPatchBody = {};
    if (category !== initialMetadata.current.category) patch.category = category;
    const tags = eventTags.values;
    if (JSON.stringify(tags) !== JSON.stringify(initialMetadata.current.tags)) patch.tags = tags;

    if (!hasPaidRegistrations) {
      if (title.trim()) patch.title = title.trim();
      if (description.trim()) patch.description = description.trim();
      // Always send price when the event is editable — the backend already
      // no-ops when the value is unchanged (see isPriceChanged in
      // events.service.ts), so there's no need to detect "did it change"
      // here too. Relying on that client-side comparison was the actual bug:
      // it could read a stale `price` state and silently drop the field from
      // the PATCH payload even after the user had edited it.
      patch.price = priceValue;
      if (maxParticipants) patch.max_participants = Math.max(1, parseInt(maxParticipants) || 30);
      if (date && timeStr) {
        const range = toDatetimeRange(date, timeStr);
        if (!range) { Alert.alert('Ошибка', 'Неверный формат времени'); return; }
        patch.datetime_start = range.start;
      }
    }

    setIsSubmitting(true);

    if (coverUri) {
      try {
        setStatusMessage('Загрузка обложки...');
        patch.coverUrl = await uploadEventImage(coverUri);
      } catch (uploadErr: any) {
        setStatusMessage(uploadErr?.message ?? 'Не удалось загрузить обложку');
        setIsSubmitting(false);
        return;
      }
    }

    if (Object.keys(patch).length === 0) {
      setStatusMessage('Нет изменений для сохранения');
      setIsSubmitting(false);
      return;
    }

    try {
      setStatusMessage('Сохранение...');
      await updateEvent(id, patch);
      setStatusMessage('Изменения сохранены!');
      setTimeout(() => router.back(), 800);
    } catch (e: any) {
      const msg = e?.message ?? 'Не удалось сохранить изменения';
      setStatusMessage(msg);
      Alert.alert('Ошибка', msg);
    } finally {
      setIsSubmitting(false);
    }
  }

  const handleDateChange = (_: any, selected?: Date) => {
    if (Platform.OS === 'android') setShowDatePicker(false);
    if (selected) setDate(selected);
  };

  const handleTimeChange = (_: any, selected?: Date) => {
    if (Platform.OS === 'android') setShowTimePicker(false);
    if (selected) {
      setTimeDate(selected);
      setTimeStr(formatTime(selected));
    }
  };

  if (loadingEvent) {
    return (
      <View style={[styles.container, styles.centered]}>
        <ActivityIndicator size="large" color="#181818" />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: '#fff' }}
      behavior={Platform.select({ ios: 'padding', android: undefined })}
      keyboardVerticalOffset={Platform.select({ ios: 80, android: 0 })}
    >
    <View style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        onScrollBeginDrag={() => Keyboard.dismiss()}
        showsVerticalScrollIndicator={false}
      >
        <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
          <Pressable style={styles.backButton} onPress={() => router.back()}>
            <Svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <Path d="M15 18L9 12L15 6" stroke="#181818" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
            </Svg>
          </Pressable>
        </View>

        <Text style={styles.title}>РЕДАКТИРОВАТЬ СОБЫТИЕ</Text>

        {moderationComment && (
          <View style={styles.moderationBanner}>
            <Text style={styles.moderationBannerText}>{moderationComment}</Text>
            <Pressable style={styles.moderationBannerClose} onPress={() => setModerationComment(null)}>
              <Text style={styles.moderationBannerCloseText}>✕</Text>
            </Pressable>
          </View>
        )}

        {hasPaidRegistrations && (
          <View style={styles.lockedBanner}>
            <Text style={styles.lockedBannerText}>
              Есть оплаченные регистрации — можно менять обложку, формат и теги
            </Text>
          </View>
        )}

        <View style={styles.titleInputWrap}>
          <TextInput
            value={title}
            onChangeText={setTitle}
            style={[styles.input, styles.titleInput, hasPaidRegistrations && styles.inputDisabled]}
            placeholder="Название"
            placeholderTextColor="#9B9B9B"
            editable={!hasPaidRegistrations}
            maxLength={EVENT_TITLE_MAX_CHARS}
            returnKeyType="done"
            onSubmitEditing={() => Keyboard.dismiss()}
          />
          {!hasPaidRegistrations && (
            <View style={styles.titleCounter}>
              <Text style={[styles.titleCounterText, title.length >= EVENT_TITLE_MAX_CHARS && styles.titleCounterError]}>
                {Math.max(0, EVENT_TITLE_MAX_CHARS - title.length)}
              </Text>
            </View>
          )}
        </View>
        <TextInput
          value={description}
          onChangeText={setDescription}
          maxLength={EVENT_DESCRIPTION_MAX_CHARS}
          style={[styles.input, styles.textArea, hasPaidRegistrations && styles.inputDisabled]}
          placeholder="Описание"
          placeholderTextColor="#9B9B9B"
          multiline
          textAlignVertical="top"
          editable={!hasPaidRegistrations}
        />

        {/* ── Date picker ─────────────────────────────────────────────── */}
        {Platform.OS === 'web' ? (
          <Pressable
            style={[styles.input, hasPaidRegistrations && styles.inputDisabled]}
            onPress={hasPaidRegistrations ? undefined : () => { try { webDateRef.current?.showPicker?.(); } catch { webDateRef.current?.click?.(); } }}
          >
            <Text style={date ? styles.dateText : styles.placeholderText}>
              {date ? formatDate(date) : 'Дата'}
            </Text>
            <input
              ref={webDateRef}
              type="date"
              style={{ position: 'absolute', opacity: 0, width: '100%', height: '100%', top: 0, left: 0, cursor: 'pointer' } as any}
              onChange={(e: any) => {
                const v = e.target.value;
                if (v) {
                  const [y, mo, d] = v.split('-').map(Number);
                  setDate(new Date(y, mo - 1, d));
                }
              }}
            />
          </Pressable>
        ) : (
          <Pressable style={[styles.input, hasPaidRegistrations && styles.inputDisabled]} onPress={hasPaidRegistrations ? undefined : () => setShowDatePicker(true)}>
            <Text style={date ? styles.dateText : styles.placeholderText}>
              {date ? formatDate(date) : 'Дата'}
            </Text>
          </Pressable>
        )}

        {showDatePicker && Platform.OS === 'ios' && (
          <Modal transparent animationType="slide">
            <Pressable style={styles.pickerOverlay} onPress={() => setShowDatePicker(false)}>
              <Pressable style={styles.pickerSheet} onPress={(e) => e.stopPropagation()}>
                <View style={styles.pickerHeader}>
                  <Pressable onPress={() => setShowDatePicker(false)}>
                    <Text style={styles.pickerDone}>Готово</Text>
                  </Pressable>
                </View>
                <DateTimePicker
                  value={date ?? new Date()}
                  mode="date"
                  display="spinner"
                  onChange={handleDateChange}
                  textColor="#181818"
                />
              </Pressable>
            </Pressable>
          </Modal>
        )}
        {showDatePicker && Platform.OS === 'android' && (
          <DateTimePicker value={date ?? new Date()} mode="date" display="default" onChange={handleDateChange} />
        )}

        {/* ── Time picker ─────────────────────────────────────────────── */}
        {Platform.OS === 'web' ? (
          <Pressable
            style={[styles.input, hasPaidRegistrations && styles.inputDisabled]}
            onPress={hasPaidRegistrations ? undefined : () => { try { webTimeRef.current?.showPicker?.(); } catch { webTimeRef.current?.click?.(); } }}
          >
            <Text style={timeStr ? styles.dateText : styles.placeholderText}>
              {timeStr || 'Время'}
            </Text>
            <input
              ref={webTimeRef}
              type="time"
              style={{ position: 'absolute', opacity: 0, width: '100%', height: '100%', top: 0, left: 0, cursor: 'pointer' } as any}
              onChange={(e: any) => { const v = e.target.value; if (v) setTimeStr(v); }}
            />
          </Pressable>
        ) : (
          <Pressable style={[styles.input, hasPaidRegistrations && styles.inputDisabled]} onPress={hasPaidRegistrations ? undefined : () => setShowTimePicker(true)}>
            <Text style={timeStr ? styles.dateText : styles.placeholderText}>
              {timeStr || 'Время'}
            </Text>
          </Pressable>
        )}

        {showTimePicker && Platform.OS === 'ios' && (
          <Modal transparent animationType="slide">
            <Pressable style={styles.pickerOverlay} onPress={() => setShowTimePicker(false)}>
              <Pressable style={styles.pickerSheet} onPress={(e) => e.stopPropagation()}>
                <View style={styles.pickerHeader}>
                  <Pressable onPress={() => setShowTimePicker(false)}>
                    <Text style={styles.pickerDone}>Готово</Text>
                  </Pressable>
                </View>
                <DateTimePicker
                  value={timeDate ?? (() => { const d = new Date(); d.setHours(18, 0, 0, 0); return d; })()}
                  mode="time"
                  display="spinner"
                  minuteInterval={15}
                  onChange={handleTimeChange}
                  textColor="#181818"
                />
              </Pressable>
            </Pressable>
          </Modal>
        )}
        {showTimePicker && Platform.OS === 'android' && (
          <DateTimePicker
            value={timeDate ?? (() => { const d = new Date(); d.setHours(18, 0, 0, 0); return d; })()}
            mode="time"
            display="default"
            minuteInterval={15}
            onChange={handleTimeChange}
          />
        )}

        {/* ── Price ───────────────────────────────────────────────────── */}
        <View style={[styles.priceRow, hasPaidRegistrations && styles.inputDisabled]}>
          {hasPaidRegistrations ? (
            <Text style={[styles.priceDisplay, { color: '#9B9B9B' }]} numberOfLines={1}>
              {priceValue > 0 ? `Стоимость участия — ${priceValue} Р` : 'Стоимость участия — Бесплатно'}
            </Text>
          ) : price && !isEditingPrice ? (
            <Pressable style={styles.priceDisplayWrap} onPress={() => setIsEditingPrice(true)}>
              <Text style={styles.priceDisplay} numberOfLines={1}>
                {priceValue > 0 ? `Стоимость участия — ${priceValue} Р` : 'Стоимость участия — Бесплатно'}
              </Text>
            </Pressable>
          ) : (
            <TextInput
              value={price}
              onChangeText={(t) => setPrice(t.replace(/\D/g, ''))}
              style={styles.priceInput}
              placeholder="Стоимость участия (0 — бесплатно)"
              placeholderTextColor="#9B9B9B"
              keyboardType="numeric"
              onBlur={() => { if (price && parseInt(price) >= 0) setIsEditingPrice(false); }}
            />
          )}
          {price && priceValue > 0 ? (
            <View style={styles.commissionInfo}>
              <Text style={styles.commissionText}>Комиссия 10%</Text>
              <Text style={styles.finalAmountText}>Вы получите {Math.round(finalAmount)} Р</Text>
            </View>
          ) : price && priceValue === 0 ? (
            <Text style={styles.commissionText}>Без комиссии</Text>
          ) : (
            <Text style={styles.commissionText}>Комиссия 10%</Text>
          )}
        </View>

        <TextInput
          value={maxParticipants}
          onChangeText={(t) => setMaxParticipants(t.replace(/\D/g, ''))}
          style={[styles.input, hasPaidRegistrations && styles.inputDisabled]}
          placeholder="Максимальное количество участников"
          placeholderTextColor="#9B9B9B"
          keyboardType="numeric"
          editable={!hasPaidRegistrations}
        />

        <Text style={{ fontFamily: 'Gramatika-Regular', color: '#687076', fontSize: 14, marginBottom: 8 }}>Формат</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginBottom: 24 }}>
          {EVENT_FORMATS.map(({ slug, label }) => (
            <Pressable key={slug} accessibilityRole="button" accessibilityLabel={`Формат: ${label}`} accessibilityState={{ selected: category === slug }} onPress={() => setCategory(current => current === slug ? null : slug)}>
              <Text style={{ fontFamily: 'Gramatika-Regular', fontSize: 16, color: category === slug ? '#E02D2D' : '#687076' }}>{label}</Text>
            </Pressable>
          ))}
        </View>
        <Text style={{ color: '#687076', marginVertical: 8 }}>Хэштеги</Text>
        <AdminTagsInput {...eventTags.input} placeholder="Например, #кино #город" />

        {/* ── Cover image ─────────────────────────────────────────────── */}
        <Pressable
          style={[styles.uploadButton, (coverUri || existingCoverUrl) && styles.uploadWithPhotoContainer]}
          onPress={pickCover}
        >
          {coverUri || existingCoverUrl ? (
            <View style={styles.uploadWithPhoto}>
              <Image source={{ uri: coverUri ?? existingCoverUrl! }} style={styles.coverImage} />
              <View style={styles.replacePhotoContainer}>
                <Text style={styles.replacePhotoText}>Заменить обложку</Text>
              </View>
            </View>
          ) : (
            <Text style={styles.uploadButtonText}>Загрузить обложку</Text>
          )}
        </Pressable>

        {statusMessage ? <Text style={styles.statusMessage}>{statusMessage}</Text> : null}

        <Pressable
          style={[styles.saveButton, isSubmitting && styles.saveButtonDisabled]}
          onPress={handleSave}
          disabled={isSubmitting}
        >
          <Text style={styles.saveButtonText}>
            {isSubmitting ? 'Сохранение...' : 'Сохранить изменения'}
          </Text>
        </Pressable>
      </ScrollView>
    </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#fff' },
  centered: { justifyContent: 'center', alignItems: 'center' },
  scrollContent: { paddingHorizontal: 16, paddingBottom: 24 },
  header: { paddingTop: 0 },
  backButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { marginTop: 8, marginBottom: 16, fontSize: 20, lineHeight: 26, fontFamily: 'Gramatika-Regular', color: '#181818' },
  input: {
    borderWidth: 1, borderColor: '#1E1E1E',
    paddingHorizontal: 12, paddingVertical: 12,
    fontSize: 18, lineHeight: 20, fontFamily: 'Gramatika-Regular',
    color: '#181818', marginBottom: 12,
    justifyContent: 'center', position: 'relative',
  },
  titleInputWrap: { position: 'relative', marginBottom: 12 },
  titleInput: { marginBottom: 0, paddingRight: 50 },
  titleCounter: { position: 'absolute', top: 8, right: 8, backgroundColor: '#181818', paddingHorizontal: 7, paddingVertical: 3, minWidth: 32, alignItems: 'center' },
  titleCounterText: { fontFamily: 'Gramatika-Regular', fontSize: 11, color: '#fff' },
  titleCounterError: { color: '#E02D2D' },
  dateText: { fontSize: 18, lineHeight: 20, fontFamily: 'Gramatika-Regular', color: '#181818' },
  placeholderText: { fontSize: 18, lineHeight: 20, fontFamily: 'Gramatika-Regular', color: '#9B9B9B' },
  textArea: { minHeight: 96, paddingTop: 12 },

  pickerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  pickerSheet: { backgroundColor: '#fff', borderTopLeftRadius: 12, borderTopRightRadius: 12 },
  pickerHeader: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderColor: '#E5E5E5' },
  pickerDone: { fontSize: 16, fontFamily: 'Gramatika-Regular', color: '#E02D2D' },

  priceRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderWidth: 1, borderColor: '#1E1E1E', paddingVertical: 14, paddingHorizontal: 12, marginBottom: 12, minHeight: 52 },
  priceInput: { flex: 1, fontFamily: 'Gramatika-Regular', fontSize: 14, color: '#181818', padding: 0, margin: 0, minHeight: 24, borderWidth: 0 },
  priceDisplayWrap: { flex: 1, flexShrink: 1 },
  priceDisplay: { fontFamily: 'Gramatika-Regular', fontSize: 14, color: '#181818', minHeight: 24, paddingVertical: 4 },
  commissionInfo: { alignItems: 'flex-end', marginLeft: 12 },
  commissionText: { fontFamily: 'Gramatika-Regular', fontSize: 14, color: '#9B9B9B', marginBottom: 4 },
  finalAmountText: { fontFamily: 'Gramatika-Regular', fontSize: 14, color: '#181818' },

  uploadButton: { borderWidth: 1, borderColor: '#1E1E1E', paddingVertical: 16, alignItems: 'center', height: 52, marginBottom: 24 },
  uploadWithPhotoContainer: { paddingVertical: 0, paddingHorizontal: 0, overflow: 'hidden' },
  uploadWithPhoto: { flexDirection: 'row', width: '100%', alignItems: 'center' },
  coverImage: { width: 96, height: 54, backgroundColor: '#E5E5E5' },
  replacePhotoContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingLeft: 16, height: 52 },
  replacePhotoText: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#181818' },
  uploadButtonText: { fontSize: 14, lineHeight: 20, fontFamily: 'Gramatika-Regular', color: '#181818' },

  statusMessage: { marginTop: 12, marginBottom: 8, fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#181818', textAlign: 'center' },
  saveButton: { marginTop: 12, marginBottom: 24, backgroundColor: '#111', paddingVertical: 16, alignItems: 'center', height: 52 },
  saveButtonDisabled: { opacity: 0.6 },
  saveButtonText: { fontSize: 14, lineHeight: 20, fontFamily: 'Gramatika-Regular', color: '#FAFAFA' },
  lockedBanner: {
    backgroundColor: '#FFF3CD',
    borderWidth: 1,
    borderColor: '#856404',
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 12,
  },
  lockedBannerText: {
    fontFamily: 'Gramatika-Regular',
    fontSize: 13,
    lineHeight: 18,
    color: '#856404',
  },
  moderationBanner: {
    backgroundColor: '#EAF4FF',
    borderWidth: 1,
    borderColor: '#1A6FA8',
    paddingHorizontal: 12,
    paddingVertical: 12,
    marginBottom: 16,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  moderationBannerText: {
    flex: 1,
    fontFamily: 'Gramatika-Regular',
    fontSize: 13,
    lineHeight: 20,
    color: '#1A4A72',
  },
  moderationBannerClose: { paddingTop: 2, paddingLeft: 4 },
  moderationBannerCloseText: { fontSize: 16, color: '#1A6FA8', lineHeight: 20 },
  inputDisabled: {
    backgroundColor: '#F5F5F5',
    borderColor: '#CCCCCC',
  },
});
