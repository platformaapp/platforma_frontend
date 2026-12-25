import { FULL_NAME_ERROR, isFullName, normalizeFullName } from '@/lib/full-name';
import { getUserProfile } from '@/lib/auth';
import { submitTutorApplication } from '@/lib/api/tutor-application';
import { safeAuthRedirect, withAuthRedirect } from '@/lib/creator-entry';
import * as ImagePicker from 'expo-image-picker';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Circle, Path, Svg } from 'react-native-svg';

import { PlusField } from '@/components/web/plus-field';
import { SiteShell } from '@/components/web/site-shell';
import { uploadEventImage } from '@/lib/api/events';
import { openInNewTab } from '@/lib/open-in-new-tab';

const SHORT_BIO_LIMIT = 70;
const ABOUT_LIMIT = 400;

export default function RegisterTutorStep2ScreenWeb() {
  const router = useRouter();
  const { redirect, existing } = useLocalSearchParams<{ redirect?: string; existing?: string }>();
  const returnTo = safeAuthRedirect(redirect);
  const [fullName, setFullName] = useState('');
  const [shortBio, setShortBio] = useState('');
  const [about, setAbout] = useState('');
  const [hourlyRate, setHourlyRate] = useState('');
  const [phone, setPhone] = useState('');
  const [hasSavedPhone, setHasSavedPhone] = useState(false);
  const [telegram, setTelegram] = useState('');
  useEffect(() => {
    let active = true;
    void getUserProfile().then(profile => {
      if (!active) return;
      if (profile?.full_name) setFullName(value => value || profile.full_name!);
      if (typeof profile?.phone === 'string') {
        setPhone(value => value || profile.phone!);
        setHasSavedPhone(/^\+7\d{10}$/.test(profile.phone));
      }
      if (typeof profile?.telegram === 'string') setTelegram(value => value || String(profile.telegram));
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  const [socialUrl, setSocialUrl] = useState('');
  const [groupMeetings, setGroupMeetings] = useState('');
  const [specialization, setSpecialization] = useState<string | null>(null);
  const [avatarUri, setAvatarUri] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // canGoBack() может быть false (зашли по прямой ссылке/обновили страницу) —
  // тогда router.back() молча ничего не делает, и попап нечем закрыть.
  const handleClose = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)/events' as any));

  const rateValue = Number(hourlyRate.trim());

  async function pickImage() {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') return;
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ImagePicker.MediaTypeOptions.Images, allowsEditing: true, aspect: [1, 1], quality: 0.8 });
    if (!result.canceled && result.assets[0]) setAvatarUri(result.assets[0].uri);
  }

  async function onSubmit() {
    setError(null);
    if (!isFullName(fullName)) { setError(FULL_NAME_ERROR); return; }
    if (!avatarUri) { setError('Загрузите фотографию — это обязательное поле'); return; }
    const phoneMatch = phone.replace(/\D/g, '').match(/^(?:[78])?(\d{10})$/);
    const telegramHandle = telegram.trim().replace(/^@/, '');
    const missing = [
      !phoneMatch && 'телефон',
      !/^[a-zA-Z0-9_]{1,100}$/.test(telegramHandle) && 'имя пользователя Telegram',
      !socialUrl.trim() && 'ссылку на соцсеть',
      !shortBio.trim() && 'короткое био',
      !about.trim() && 'рассказ о себе',
      !groupMeetings.trim() && 'ответ о групповых встречах',
      (!hourlyRate.trim() || !Number.isFinite(rateValue) || rateValue < 0) && 'стоимость часа',
    ].filter(Boolean);
    if (missing.length) {
      setError(`Заполните: ${missing.join(', ')}.`);
      return;
    }
    if (!phoneMatch) return;
    setIsSubmitting(true);
    try {
      let avatarUrl: string | undefined;
      if (avatarUri) avatarUrl = await uploadEventImage(avatarUri);

      await submitTutorApplication({
        fullName: normalizeFullName(fullName), phone: '+7' + phoneMatch[1], telegram: telegramHandle, avatarUrl: avatarUrl!, shortBio: shortBio.trim(), bio: about.trim(),
        specialization: specialization?.trim() || undefined, socialUrl: socialUrl.trim(),
        groupMeetings: groupMeetings.trim(), hourlyRate: rateValue,
      });

      router.replace(withAuthRedirect('/tutor-application-sent', returnTo) as any);
    } catch (e: any) {
      setError(e?.message ?? 'Не удалось отправить заявку');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <SiteShell>
      {/* Modal (не обычный View с flex:1) — гарантированно перекрывает всю
          страницу независимо от окружающего flex-контекста, см. cookie-banner. */}
      <Modal transparent animationType="fade" visible onRequestClose={handleClose}>
      <View style={[styles.page, { pointerEvents: 'box-none' }]}>
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <Text style={styles.title}>{existing === '1' ? 'Заявка наставника' : 'Регистрация наставника'}</Text>
            <Pressable onPress={handleClose}><Text style={styles.close}>✕</Text></Pressable>
          </View>

          <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
            <PlusField label="Имя и фамилия *" value={fullName} onChangeText={setFullName} maxLength={255} />
            <PlusField
              label="Короткое био *"
              hint="(например, фотограф The Blueprint)"
              value={shortBio}
              onChangeText={(t) => t.length <= SHORT_BIO_LIMIT && setShortBio(t)}
              multiline
            />

            <PlusField
              label="О себе в свободной форме *"
              hint="(расскажите, по каким вопросам к вам можно обратиться)"
              value={about}
              onChangeText={(t) => t.length <= ABOUT_LIMIT && setAbout(t)}
              multiline
            />

            <PlusField label="Стоимость часовой консультации *" value={hourlyRate} onChangeText={setHourlyRate} keyboardType="numeric" />
            {rateValue > 0 ? <Text style={styles.hint}>Ваша ставка комиссии будет видна в кабинете наставника.</Text> : null}

            {!hasSavedPhone ? <PlusField label="Телефон *" value={phone} onChangeText={setPhone} keyboardType="phone-pad" /> : null}
            <PlusField label="Телеграм для связи *" value={telegram} onChangeText={setTelegram} autoCapitalize="none" />
            <PlusField label="Соцсети *" value={socialUrl} onChangeText={setSocialUrl} placeholder="https://" maxLength={500} />
            <Text>Оставьте одну ссылку, по которой можно узнать о вас подробнее.</Text>
            <PlusField label="Собираетесь ли проводить групповые встречи? *" value={groupMeetings} onChangeText={setGroupMeetings} multiline />

            <View style={styles.fieldWrap}>
              <PlusField label="Ваши интересы" value={specialization ?? ''} onChangeText={setSpecialization} maxLength={1000} placeholder="Например, философия, фотография или путешествия" />
            </View>

            <View style={styles.fieldWrap}>
              <Text style={styles.fieldLabel}>Фотография *</Text>
              <Text style={styles.hint}>Портретная вертикальная фотография, где чётко видно ваше лицо.</Text>
              {avatarUri ? (
                <Pressable style={styles.uploadWithPhoto} accessibilityLabel="Загрузить фотографию" onPress={pickImage}>
                  <Image source={{ uri: avatarUri }} style={styles.avatar} />
                  <Text style={styles.replacePhotoText}>Заменить фото</Text>
                </Pressable>
              ) : (
                <Pressable accessibilityLabel="Загрузить фотографию" onPress={pickImage} hitSlop={8} style={styles.plusButton}>
                  <Svg width="20" height="20" viewBox="0 0 24 24" fill="none">
                    <Circle cx="12" cy="12" r="10" stroke="#010101" strokeWidth="1" />
                    <Path d="M12 7.5V16.5M7.5 12H16.5" stroke="#010101" strokeWidth="1" strokeLinecap="round" />
                  </Svg>
                </Pressable>
              )}
            </View>

            {error ? <Text style={styles.errorText}>{error}</Text> : null}
          </ScrollView>

          <Text style={styles.terms}>
            Нажимая кнопку «Отправить заявку», вы принимаете{' '}
            <Text style={styles.termsLink} onPress={() => openInNewTab('/tutor-offer')}>оферту для наставников</Text>
          </Text>

          <View style={styles.footerRow}>
            <Pressable onPress={handleClose}><Text style={styles.cancelLink}>Назад</Text></Pressable>
            <Pressable onPress={onSubmit} disabled={isSubmitting}>
              <Text style={styles.nextLink}>{isSubmitting ? 'Отправляем…' : 'Отправить заявку'}</Text>
            </Pressable>
          </View>
        </View>
      </View>
      </Modal>
    </SiteShell>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.4)', padding: 16 },
  card: { width: '100%', maxWidth: 520, maxHeight: '85%', backgroundColor: '#fff', padding: 24 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 },
  title: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 40, lineHeight: 36, color: '#010101' },
  close: { fontSize: 20, color: '#010101' },
  scroll: { flexGrow: 0 },
  fieldWrap: { marginBottom: 24 },
  fieldLabel: { fontStyle: 'normal', fontSize: 14, lineHeight: 18, fontFamily: 'Gramatika-Regular', color: '#687076', marginBottom: 8 },
  topicsRow: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 8 },
  topicPillText: { fontFamily: 'Gramatika-Regular', fontSize: 18, color: '#838383' },
  topicPillTextActive: { color: '#010101', fontFamily: 'Gramatika-Regular', fontWeight: 'normal' },
  hint: { fontStyle: 'italic', fontFamily: 'Gramatika-Regular', fontSize: 14, lineHeight: 18, color: '#687076', marginTop: -16, marginBottom: 16 },
  plusButton: { paddingVertical: 2, alignSelf: 'flex-start' },
  uploadWithPhoto: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 40, height: 40, backgroundColor: '#E5E5E5' },
  replacePhotoText: { fontFamily: 'Gramatika-Regular', fontSize: 18, color: '#010101' },
  errorText: { fontFamily: 'Gramatika-Regular', fontSize: 18, color: '#E02D2D', marginTop: 4 },
  terms: { fontFamily: 'Gramatika-Regular', fontSize: 18, lineHeight: 22, color: '#010101', marginTop: 16 },
  termsLink: { textDecorationLine: 'underline' },
  footerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 16 },
  cancelLink: { fontFamily: 'Gramatika-Regular', fontSize: 18, color: '#687076' },
  nextLink: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 18, color: '#E02D2D' },
});
