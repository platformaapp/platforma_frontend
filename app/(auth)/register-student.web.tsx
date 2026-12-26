import { REGISTRATION_PASSWORD_HINT, REGISTRATION_PASSWORD_PATTERN } from '@/lib/registration-password';
import { FULL_NAME_ERROR, isFullName, normalizeFullName } from '@/lib/full-name';
import { safeAuthRedirect, withAuthRedirect } from '@/lib/creator-entry';
import { GMAIL_REGISTRATION_NOTICE } from '@/components/registration-email-notice';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useRef, useState } from 'react';
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { PlusField } from '@/components/web/plus-field';
import { SiteShell } from '@/components/web/site-shell';
import { useHydrated } from '@/components/web/use-site-width';
import { endpoints } from '@/constants/env';
import { uploadEventImage } from '@/lib/api/events';
import { getStudentProfile, updateStudentProfile } from '@/lib/api/student';
import { openInNewTab } from '@/lib/open-in-new-tab';
import { extractRefreshTokenFromResponse, extractTokenFromResponse, extractUserFromResponse, saveAuthToken, UserProfile } from '@/lib/auth';

const REGISTER_URL = endpoints.register;
const MAX_AVATAR_SIZE = 8 * 1024 * 1024;

function translateAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('already registered with role: tutor')) return 'Этот аккаунт уже зарегистрирован как наставник. Войдите в аккаунт.';
  if (m.includes('already registered with role: student')) return 'Этот аккаунт уже зарегистрирован как студент. Войдите в аккаунт.';
  if (m.includes('already registered')) return 'Пользователь с такими данными уже зарегистрирован. Войдите в аккаунт.';
  if (m.includes('email already exists') || (m.includes('email') && m.includes('already'))) return 'Такой email уже зарегистрирован';
  if (m.includes('already exists')) return 'Пользователь с такими данными уже существует';
  return message;
}

export default function RegisterStudentScreenWeb() {
  const router = useRouter();
  const hydrated = useHydrated();
  const { redirect } = useLocalSearchParams<{ redirect?: string }>();
  const returnTo = safeAuthRedirect(redirect);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [telegram, setTelegram] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [avatarUri, setAvatarUri] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [registration, setRegistration] = useState<any>(null);
  const [avatarUploadError, setAvatarUploadError] = useState<string | null>(null);
  const [existingRole, setExistingRole] = useState<'tutor' | 'student' | null>(null);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ fullName?: string; email?: string; phone?: string; telegram?: string; password?: string; password2?: string }>({});
  // canGoBack() может быть false (зашли по прямой ссылке/обновили страницу) —
  // тогда router.back() молча ничего не делает, и попап нечем закрыть.
  const handleClose = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)/events' as any));

  useEffect(() => {
    return () => {
      if (avatarUri) URL.revokeObjectURL(avatarUri);
    };
  }, [avatarUri]);

  function selectPhoto(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    if (file.size > MAX_AVATAR_SIZE) {
      setAvatarUploadError('Выберите фото размером до 8 МБ.');
      return;
    }
    if (file.type && !file.type.startsWith('image/')) {
      setAvatarUploadError('Выберите файл изображения.');
      return;
    }
    setAvatarUploadError(null);
    setAvatarUri(URL.createObjectURL(file));
  }

  async function onSubmit() {
    const newErrors: typeof errors = {};
    const phoneDigits = phone.replace(/\D/g, '');
    const phoneMatch = phoneDigits.match(/^(?:[78])?(\d{10})$/);
    if (!phoneMatch) newErrors.phone = phone.trim() ? 'Неверный формат телефона' : 'Укажите телефон';
    if (!/^[a-zA-Z0-9_]{1,100}$/.test(telegram.trim().replace(/^@/, ''))) newErrors.telegram = 'Укажите Telegram';
    if (!isFullName(fullName)) newErrors.fullName = FULL_NAME_ERROR;
    if (!email.trim()) newErrors.email = 'Поле не заполнено!';
    else if (!email.includes('@')) newErrors.email = 'Неверный формат email';
    if (!REGISTRATION_PASSWORD_PATTERN.test(password)) newErrors.password = REGISTRATION_PASSWORD_HINT;
    if (!password2.trim()) newErrors.password2 = 'Поле не заполнено!';
    else if (password !== password2) newErrors.password2 = 'Пароли не совпадают!';

    if (/@(?:gmail|googlemail)\.com$/i.test(email.trim())) newErrors.email = GMAIL_REGISTRATION_NOTICE;
    setErrors(newErrors);
    setGeneralError(null);
    setExistingRole(null);
    if (Object.keys(newErrors).length > 0 || !phoneMatch) return;

    if (!avatarUri) { setAvatarUploadError('Загрузите фотографию — это обязательное поле'); return; }
    setIsSubmitting(true);
    try {
      const requestBody: Record<string, string> = {
        email: email.trim(),
        password,
        fullName: normalizeFullName(fullName),
        role: 'student',
        bio: '',
        phone: '+7' + phoneMatch[1],
      };
      if (telegram.trim()) requestBody.telegram = telegram.trim().replace(/^@/, '');

      const res = registration ? { ok: true, status: 201, json: async () => registration } : await fetch(REGISTER_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(requestBody),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        if (res.status === 409) {
          const errorMessage = data?.message || data?.error || '';
          const translated = translateAuthError(typeof errorMessage === 'string' ? errorMessage : '');
          const lowerMessage = String(errorMessage).toLowerCase();
          setExistingRole(lowerMessage.includes('role: tutor') ? 'tutor' :
            lowerMessage.includes('role: student') ? 'student' : 'student');
          setGeneralError(translated || 'Аккаунт с такими данными уже существует.');
          setIsSubmitting(false);
          return;
        }
        if (res.status === 400) {
          setErrors((e) => ({ ...e, email: data?.message || data?.error || 'Ошибка регистрации' }));
          setIsSubmitting(false);
          return;
        }
        setGeneralError(data?.message || data?.error || `Ошибка регистрации (${res.status})`);
        setIsSubmitting(false);
        return;
      }

      setRegistration(data);
      const token = extractTokenFromResponse(data);
      if (!token) throw new Error('Не удалось авторизоваться для загрузки фотографии');
      const refreshToken = extractRefreshTokenFromResponse(data);
      const user = extractUserFromResponse(data);

      if (token) {
        const userProfile = user ? { ...user, role: 'student' } : undefined;
        await saveAuthToken(token, 'student', refreshToken, userProfile);

        let uploadedAvatarUrl: string | undefined;
        if (avatarUri) {
          try {
            uploadedAvatarUrl = await uploadEventImage(avatarUri);
            await updateStudentProfile({ avatarUrl: uploadedAvatarUrl });
          } catch (uploadErr: any) {
            setAvatarUploadError(uploadErr?.message ?? 'Не удалось загрузить фото. Повторите отправку.');
            return;
          }
        }

        try {
          const sp = await getStudentProfile();
          const fresh: UserProfile = {
            id: String((sp as any).id ?? user?.id ?? ''),
            email: sp.email ?? user?.email ?? email.trim(),
            full_name: sp.full_name ?? (sp as any).fullName ?? user?.full_name ?? normalizeFullName(fullName),
            avatar_url: (sp as any).avatar_url ?? (sp as any).avatarUrl ?? user?.avatar_url ?? uploadedAvatarUrl,
            role: 'student',
          };
          if (fresh.id) await saveAuthToken(token, 'student', refreshToken, fresh);
        } catch { /* ignore */ }
      }

      if (returnTo) router.replace(returnTo as any);
      else router.push('/registration-complete');
    } catch (e: any) {
      const translatedMsg = translateAuthError(e?.message ?? '');
      setGeneralError(translatedMsg || 'Неизвестная ошибка');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <SiteShell>
      <Stack.Screen options={{ headerShown: false }} />
      {/* Modal (не обычный View с flex:1) — гарантированно перекрывает всю
          страницу независимо от окружающего flex-контекста, см. cookie-banner. */}
      <Modal transparent animationType="fade" visible={hydrated} onRequestClose={handleClose}>
      <View style={[styles.page, { pointerEvents: 'box-none' }]}>
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <Text style={styles.title}>Регистрация ученика</Text>
          <Pressable onPress={handleClose}><Text style={styles.close}>✕</Text></Pressable>
        </View>

        <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
        <PlusField label="Имя и фамилия *" value={fullName} error={errors.fullName}
          onChangeText={(t) => { setFullName(t); if (errors.fullName) setErrors((e) => ({ ...e, fullName: undefined })); }} />

            <PlusField label="Почта *" value={email} error={errors.email} autoCapitalize="none" keyboardType="email-address"
          onChangeText={(t) => { setEmail(t); if (errors.email) setErrors((e) => ({ ...e, email: undefined })); }} />
            <Text style={[styles.hint, { fontSize: 14, lineHeight: 18, fontStyle: 'italic' }]}>{GMAIL_REGISTRATION_NOTICE}</Text>

        <PlusField label="Телефон *" value={phone} error={errors.phone} keyboardType="phone-pad"
              onChangeText={(value) => { setPhone(value); setErrors((e) => ({ ...e, phone: undefined })); }} />

            <PlusField label="Телеграм" value={telegram} error={errors.telegram} autoCapitalize="none" placeholder="Телеграм без @"
          onChangeText={(t) => { setTelegram(t.replace(/^@/, '')); setErrors((e) => ({ ...e, telegram: undefined })); }} />

        <View style={styles.fieldWrap}>
          <Text style={styles.label}>Фото *</Text>
          <input ref={photoInputRef} type="file" accept="image/*" onChange={selectPhoto} style={{ display: 'none' }} />
          <Pressable
            accessibilityRole="button"
            style={styles.photoButton}
            onPress={() => photoInputRef.current?.click()}
            disabled={isSubmitting}
          >
            {avatarUri ? <Image accessibilityLabel="Предпросмотр фото" source={{ uri: avatarUri }} style={styles.avatar} /> : null}
            <Text style={styles.photoButtonText}>{avatarUri ? 'Заменить фото' : 'Прикрепить фото'}</Text>
          </Pressable>
        </View>
        {avatarUploadError ? <Text style={styles.errorText}>{avatarUploadError}</Text> : null}

        <PlusField label="Пароль *" value={password} error={errors.password} secureTextEntry
          onChangeText={(t) => { setPassword(t); if (errors.password) setErrors((e) => ({ ...e, password: undefined })); }} />

        <PlusField label="Еще раз пароль *" value={password2} error={errors.password2} secureTextEntry
          onChangeText={(t) => { setPassword2(t); if (errors.password2) setErrors((e) => ({ ...e, password2: undefined })); }} />

        <Text style={[styles.hint, { fontSize: 14, lineHeight: 18, fontStyle: 'italic' } ]}>{REGISTRATION_PASSWORD_HINT}</Text>

        {generalError ? <Text style={styles.errorText}>{generalError}</Text> : null}
          {existingRole ? (
            <Pressable accessibilityRole="link" onPress={() => router.replace(withAuthRedirect(
              `/login?showLogin=1&role=${existingRole}`, returnTo,
            ) as any)}>
              <Text style={styles.nextLink}>Войти в существующий аккаунт</Text>
            </Pressable>
          ) : null}
        </ScrollView>

        <View style={styles.footerRow}>
          <Text style={styles.terms}>
            Нажимая кнопку «Далее», вы принимаете{' '}
            <Text style={styles.termsLink} onPress={() => openInNewTab('/offer')}>публичную оферту</Text>
            {' '}и{' '}
            <Text style={styles.termsLink} onPress={() => openInNewTab('/privacy')}>политику конфиденциальности</Text>
          </Text>
          <Pressable onPress={onSubmit} disabled={isSubmitting}>
            <Text style={styles.nextLink}>{isSubmitting ? 'Отправляем…' : 'Далее'}</Text>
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
  card: { width: '100%', maxWidth: 480, maxHeight: '85%', backgroundColor: '#fff', padding: 24 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 },
  title: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 40, lineHeight: 36, color: '#010101' },
  close: { fontSize: 20, color: '#010101' },
  scroll: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  errorText: { fontFamily: 'Gramatika-Regular', fontSize: 18, color: '#E02D2D', marginBottom: 12 },
  hint: { fontStyle: 'italic', fontFamily: 'Gramatika-Regular', fontSize: 18, lineHeight: 22, color: '#687076', marginBottom: 4 },
  fieldWrap: { marginBottom: 24, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 },
  label: { fontStyle: 'normal', fontFamily: 'Gramatika-Regular', fontSize: 18, color: '#010101' },
  photoButton: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderColor: '#687076', paddingHorizontal: 12, paddingVertical: 8 },
  avatar: { width: 40, height: 40, backgroundColor: '#E5E5E5' },
  photoButtonText: { fontFamily: 'Gramatika-Regular', fontSize: 18, color: '#010101' },
  footerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, marginTop: 16 },
  terms: { flex: 1, fontFamily: 'Gramatika-Regular', fontSize: 18, lineHeight: 22, color: '#010101' },
  termsLink: { textDecorationLine: 'underline' },
  nextLink: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 18, color: '#E02D2D' },
});
