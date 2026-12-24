import { FULL_NAME_ERROR, isFullName, normalizeFullName } from '@/lib/full-name';
import { GMAIL_REGISTRATION_NOTICE, RegistrationEmailNotice } from '@/components/registration-email-notice';
import { safeAuthRedirect, withAuthRedirect } from '@/lib/creator-entry';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { PlusField } from '@/components/web/plus-field';
import { SiteShell } from '@/components/web/site-shell';
import { endpoints } from '@/constants/env';
import { extractRefreshTokenFromResponse, extractTokenFromResponse, extractUserFromResponse, saveAuthToken, type UserProfile } from '@/lib/auth';
import { getTutorProfile } from '@/lib/api/tutor';
import { openInNewTab } from '@/lib/open-in-new-tab';

const REGISTER_URL = endpoints.register;

function translateAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('already registered with role: tutor')) return 'Этот аккаунт уже зарегистрирован как наставник. Войдите в аккаунт.';
  if (m.includes('already registered with role: student')) return 'Этот аккаунт уже зарегистрирован как студент. Войдите в аккаунт.';
  if (m.includes('already registered')) return 'Пользователь с такими данными уже зарегистрирован. Войдите в аккаунт.';
  if (m.includes('email already exists') || (m.includes('email') && m.includes('already'))) return 'Такой email уже зарегистрирован';
  if (m.includes('already exists')) return 'Пользователь с такими данными уже существует';
  return message;
}

export default function RegisterTutorScreenWeb() {
  const router = useRouter();
  const { redirect } = useLocalSearchParams<{ redirect?: string }>();
  const returnTo = safeAuthRedirect(redirect);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [telegram, setTelegram] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [generalError, setGeneralError] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ fullName?: string; email?: string; phone?: string; telegram?: string; password?: string; password2?: string }>({});
  // canGoBack() может быть false (зашли по прямой ссылке/обновили страницу) —
  // тогда router.back() молча ничего не делает, и попап нечем закрыть.
  const handleClose = () => (router.canGoBack() ? router.back() : router.replace('/(tabs)/events' as any));

  async function onSubmit() {
    const newErrors: typeof errors = {};
    const phoneDigits = phone.replace(/\D/g, '');
    const phoneMatch = phoneDigits.match(/^(?:[78])?(\d{10})$/);
    if (!phoneMatch) newErrors.phone = phone.trim() ? 'Неверный формат телефона' : 'Укажите телефон';
    if (!/^[a-zA-Z0-9_]{1,100}$/.test(telegram.trim().replace(/^@/, ''))) newErrors.telegram = 'Укажите Telegram';
    if (!isFullName(fullName)) newErrors.fullName = FULL_NAME_ERROR;
    if (!email.trim()) newErrors.email = 'Поле не заполнено!';
    else if (!email.includes('@')) newErrors.email = 'Неверный формат email';
    if (password.length < 7) newErrors.password = 'Пароль слишком короткий!';
    if (!password2.trim()) newErrors.password2 = 'Поле не заполнено!';
    else if (password !== password2) newErrors.password2 = 'Пароли не совпадают!';

    if (/@(?:gmail|googlemail)\.com$/i.test(email.trim())) newErrors.email = GMAIL_REGISTRATION_NOTICE;
    setErrors(newErrors);
    setGeneralError(null);
    if (Object.keys(newErrors).length > 0 || !phoneMatch) return;

    setIsSubmitting(true);
    try {
      const requestBody: Record<string, string> = {
        email: email.trim(),
        password,
        fullName: normalizeFullName(fullName),
        role: 'tutor',
        bio: '',
        phone: '+7' + phoneMatch[1],
      };
      if (telegram.trim()) requestBody.telegram = telegram.trim().replace(/^@/, '');

      const res = await fetch(REGISTER_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(requestBody),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        if (res.status === 409) {
          const errorMessage = data?.message || data?.error || '';
          const lowerMessage = errorMessage.toLowerCase();
          const translated = translateAuthError(errorMessage);
          if (lowerMessage.includes('already registered') || lowerMessage.includes('уже зарегистрирован')) {
            setGeneralError(translated);
          } else if (lowerMessage.includes('email') || lowerMessage.includes('почта')) {
            setErrors((e) => ({ ...e, email: translated }));
          } else {
            setGeneralError(translated || 'Пользователь с такими данными уже существует');
          }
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

      const token = extractTokenFromResponse(data);
      const refreshToken = extractRefreshTokenFromResponse(data);
      const user = extractUserFromResponse(data);

      if (token) {
        // Сохраняем профиль сразу же, как при регистрации студента и логине —
        // без этого auth_user_profile остаётся пустым, currentUserId на
        // страницах событий не определяется, и наставник может
        // "зарегистрироваться" на собственное мероприятие (isOwnEvent всегда false).
        await saveAuthToken(token, 'tutor', refreshToken, user ? { ...user, role: 'tutor' } : undefined);

        try {
          const tp = await getTutorProfile();
          const fresh: UserProfile = {
            id: String((tp as any).id ?? user?.id ?? ''),
            email: tp.email ?? user?.email ?? email.trim(),
            full_name: tp.full_name ?? (tp as any).fullName ?? user?.full_name ?? normalizeFullName(fullName),
            avatar_url: (tp as any).avatar_url ?? (tp as any).avatarUrl ?? user?.avatar_url,
            role: 'tutor',
          };
          if (fresh.id) await saveAuthToken(token, 'tutor', refreshToken, fresh);
        } catch { /* исходного сохранения выше достаточно, чтобы продолжить */ }
      }

      router.push(withAuthRedirect('/register-tutor-step2', returnTo) as any);
    } catch (e: any) {
      setGeneralError(translateAuthError(e?.message ?? '') || 'Неизвестная ошибка');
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
            <Text style={styles.title}>Регистрация наставника</Text>
            <Pressable onPress={handleClose}><Text style={styles.close}>✕</Text></Pressable>
          </View>

          <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
            <PlusField label="Фамилия, имя, отчество *" value={fullName} error={errors.fullName}
              onChangeText={(t) => { setFullName(t); if (errors.fullName) setErrors((e) => ({ ...e, fullName: undefined })); }} />

            <RegistrationEmailNotice />
            <PlusField label="Почта" value={email} error={errors.email} autoCapitalize="none" keyboardType="email-address"
              onChangeText={(t) => { setEmail(t); if (errors.email) setErrors((e) => ({ ...e, email: undefined })); }} />

            <PlusField label="Телефон" value={phone} error={errors.phone} keyboardType="phone-pad"
              onChangeText={(value) => { setPhone(value); setErrors((e) => ({ ...e, phone: undefined })); }} />

            <PlusField label="Телеграм" value={telegram} error={errors.telegram} autoCapitalize="none" placeholder="Телеграм без @"
              onChangeText={(t) => { setTelegram(t.replace(/^@/, '')); setErrors((e) => ({ ...e, telegram: undefined })); }} />

            <PlusField label="Пароль" value={password} error={errors.password} secureTextEntry
              onChangeText={(t) => { setPassword(t); if (errors.password) setErrors((e) => ({ ...e, password: undefined })); }} />

            <PlusField label="Еще раз пароль" value={password2} error={errors.password2} secureTextEntry
              onChangeText={(t) => { setPassword2(t); if (errors.password2) setErrors((e) => ({ ...e, password2: undefined })); }} />

            <Text style={[styles.hint, { fontSize: 14, lineHeight: 18, fontStyle: 'italic' } ]}>Пароль должен быть не меньше 7 символов и состоять из букв, цифр и прикольных символов</Text>

            <Pressable onPress={() => router.replace(withAuthRedirect('/login?role=tutor&showLogin=1', returnTo) as any)} style={{ marginTop: 16 }}>
              <Text style={{ fontFamily: 'Gramatika-Regular', fontSize: 14, color: '#E02D2D' }}>Уже есть аккаунт? Войти</Text>
            </Pressable>

            {generalError ? <Text style={styles.errorText}>{generalError}</Text> : null}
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
  card: { width: '100%', maxWidth: 520, maxHeight: '85%', backgroundColor: '#fff', padding: 24 },
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 },
  title: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 40, lineHeight: 36, color: '#010101' },
  close: { fontSize: 20, color: '#010101' },
  scroll: { flexGrow: 0 },
  errorText: { fontFamily: 'Gramatika-Regular', fontSize: 18, color: '#E02D2D', marginBottom: 12 },
  hint: { fontStyle: 'italic', fontFamily: 'Gramatika-Regular', fontSize: 18, lineHeight: 22, color: '#687076', marginBottom: 4 },
  footerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', gap: 16, marginTop: 16 },
  terms: { flex: 1, fontFamily: 'Gramatika-Regular', fontSize: 18, lineHeight: 22, color: '#010101' },
  termsLink: { textDecorationLine: 'underline' },
  nextLink: { fontFamily: 'Gramatika-Regular', fontWeight: 'normal', fontSize: 18, color: '#E02D2D' },
});
