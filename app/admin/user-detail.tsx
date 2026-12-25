import { MENTOR_CATEGORIES, MENTOR_CATEGORY_KEYS, type MentorCategory } from '@/constants/mentor-categories';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Image,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AdminTagsInput } from '@/components/admin/tags-input';
import { BackArrowIcon } from '@/components/web/back-arrow-icon';
import { API_BASE, endpoints } from '@/constants/env';
import { clearAdminToken, getAdminToken } from '@/lib/admin-auth';
import { adminGoBack } from '@/lib/admin-nav';

type UserDetail = {
  id: string;
  email: string;
  fullName: string;
  phone?: string | null;
  telegram?: string | null;
  roles: string[];
  avatarUrl?: string | null;
  bio?: string | null;
  shortBio?: string | null;
  specialization?: string | null;
  hourlyRate?: number | string | null;
  groupMeetings?: string | null;
  isBlocked: boolean;
  commissionRate?: number | null;
  defaultPaymentMethodId?: string | null;
  createdAt?: string;
  updatedAt?: string;
  mentorCategory?: MentorCategory;
  applicationId?: string | null;
  applicationStatus?: string | null;
  rejectionReason?: string | null;
};

function resolveUrl(url: unknown): string | null {
  if (!url || typeof url !== 'string') return null;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  return `${API_BASE}${url}`;
}

// Пустое значение — не "нет такого поля", а "наставник его не заполнил":
// всегда показываем строку, просто с прочерком, а не прячем целиком.
function Row({ label, value }: { label: string; value?: string | null }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue}>{value != null && value !== '' ? value : '—'}</Text>
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function fmtDate(iso?: string | null): string {
  if (!iso) return '';
  try { return new Date(iso).toLocaleString('ru-RU'); } catch { return iso; }
}

function fmtBool(v: boolean): string {
  return v ? 'Да' : 'Нет';
}

const APPLICATION_STATUS_LABELS: Record<string, string> = {
  pending: 'На рассмотрении',
  approved: 'Одобрена',
  rejected: 'Отклонена',
};

export default function AdminUserDetailScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();

  const [user, setUser] = useState<UserDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [showRejectBox, setShowRejectBox] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [isActioning, setActioning] = useState(false);
  const [actionError, setActionError] = useState('');
  const [mentorCategory, setMentorCategory] = useState<MentorCategory>('recommended');

  const [tags, setTags] = useState<string[]>([]);
  const [savingTags, setSavingTags] = useState(false);
  const [tagsError, setTagsError] = useState('');
  const [tagsSaved, setTagsSaved] = useState(false);
  const [commissionInput, setCommissionInput] = useState('');
  const [savingCommission, setSavingCommission] = useState(false);
  const [commissionMessage, setCommissionMessage] = useState('');

  useEffect(() => {
    if (!id) return;
    let active = true;

    const load = async () => {
      const token = await getAdminToken();
      if (!token) { router.replace('/admin/login'); return; }

      try {
        const res = await fetch(`${endpoints.adminUsers}/${id}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.status === 401 || res.status === 403) {
          await clearAdminToken();
          router.replace('/admin/login');
          return;
        }
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          if (active) setError(d?.message ?? `Ошибка ${res.status}`);
          return;
        }
        const data = await res.json();
        const raw = data?.data ?? data?.user ?? data;
        if (active) setTags(Array.isArray(raw.tags) ? raw.tags : []);
        if (active) setCommissionInput(String(raw.commissionRate ?? raw.commission_rate ?? ''));
        const category = MENTOR_CATEGORY_KEYS.find(key => key === raw.mentorCategory) ?? 'recommended';
        if (active) setMentorCategory(category);
        if (active) setUser({
          id: String(raw.id ?? ''),
          email: raw.email ?? '',
          fullName: raw.fullName ?? raw.full_name ?? raw.name ?? '',
          phone: raw.phone ?? null,
          telegram: raw.telegram ?? null,
          roles: Array.isArray(raw.roles)
            ? raw.roles.map((r: any) => typeof r === 'string' ? r : r?.name ?? '')
            : typeof raw.role === 'string' ? [raw.role] : [],
          avatarUrl: resolveUrl(raw.avatarUrl ?? raw.avatar_url),
          bio: raw.bio ?? null,
          shortBio: raw.shortBio ?? raw.short_bio ?? null,
          specialization: raw.specialization ?? null,
          hourlyRate: raw.hourlyRate ?? raw.hourly_rate ?? null,
          groupMeetings: raw.groupMeetings ?? raw.group_meetings ?? null,
          isBlocked: Boolean(raw.isBlocked ?? raw.is_blocked ?? false),
          commissionRate: raw.commissionRate ?? raw.commission_rate ?? null,
          defaultPaymentMethodId: raw.defaultPaymentMethodId ?? raw.default_payment_method_id ?? null,
          createdAt: raw.createdAt ?? raw.created_at,
          updatedAt: raw.updatedAt ?? raw.updated_at,
          mentorCategory: category,
          applicationId: raw.applicationId ?? raw.application_id ?? null,
          applicationStatus: raw.applicationStatus ?? raw.application_status ?? null,
          rejectionReason: raw.rejectionReason ?? raw.rejection_reason ?? null,
        });
      } catch {
        if (active) setError('Не удалось загрузить данные');
      } finally {
        if (active) setLoading(false);
      }
    };

    load();
    return () => { active = false; };
  }, [id]);

  async function handleApprove() {
    if (!user?.applicationId) return;
    setActioning(true);
    setActionError('');
    try {
      const token = await getAdminToken();
      if (!token) return;
      const res = await fetch(`${endpoints.adminApplications}/${user.applicationId}/approve`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mentorCategory }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setActionError(d?.message ?? `Ошибка (${res.status})`);
        return;
      }
      if (user.applicationStatus === 'approved') {
        setUser(current => current ? { ...current, mentorCategory } : current);
      } else {
        adminGoBack(router, '/admin/users');
      }
    } catch {
      setActionError('Не удалось выполнить действие');
    } finally {
      setActioning(false);
    }
  }

  async function handleRejectConfirm() {
    if (!user?.applicationId) return;
    setActioning(true);
    setActionError('');
    try {
      const token = await getAdminToken();
      if (!token) return;
      const res = await fetch(`${endpoints.adminApplications}/${user.applicationId}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ reason: rejectReason.trim() || undefined }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        setActionError(d?.message ?? `Ошибка (${res.status})`);
        return;
      }
      adminGoBack(router, '/admin/users');
    } catch {
      setActionError('Не удалось выполнить действие');
    } finally {
      setActioning(false);
    }
  }

  async function handleSaveCommission() {
    if (!id || savingCommission) return;
    const input = commissionInput.trim().replace(',', '.');
    const rate = input ? Number(input) : null;
    if (input && (!/^\d+(?:\.\d{1,2})?$/.test(input) || rate === null || rate > 100)) {
      setCommissionMessage('Введите процент от 0 до 100, до двух знаков после запятой.');
      return;
    }

    setSavingCommission(true);
    setCommissionMessage('');
    try {
      const token = await getAdminToken();
      if (!token) { router.replace('/admin/login'); return; }
      const res = await fetch(`${endpoints.adminUsers}/${id}/commission`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ commissionRate: rate }),
      });
      if (res.status === 401 || res.status === 403) {
        await clearAdminToken();
        router.replace('/admin/login');
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.message ?? `Ошибка ${res.status}`);
      }
      setUser(current => current && { ...current, commissionRate: rate });
      setCommissionMessage('Комиссия сохранена');
    } catch (error) {
      setCommissionMessage(error instanceof Error ? error.message : 'Не удалось сохранить комиссию');
    } finally {
      setSavingCommission(false);
    }
  }

  async function handleSaveTags() {
    if (!id) return;
    setSavingTags(true);
    setTagsError('');
    setTagsSaved(false);
    try {
      const token = await getAdminToken();
      if (!token) { router.replace('/admin/login'); return; }
      const res = await fetch(`${endpoints.adminUsers}/${id}/tags`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ tags }),
      });
      if (res.status === 401 || res.status === 403) { await clearAdminToken(); router.replace('/admin/login'); return; }
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        throw new Error(d?.message ?? `Ошибка ${res.status}`);
      }
      setTagsSaved(true);
    } catch (e) {
      setTagsError((e as Error)?.message ?? 'Не удалось сохранить теги');
    } finally {
      setSavingTags(false);
    }
  }

  if (loading) {
    return (
      <View style={[styles.centered, { paddingTop: insets.top }]}>
        <ActivityIndicator size="large" color="#181818" />
      </View>
    );
  }

  if (error || !user) {
    return (
      <View style={[styles.centered, { paddingTop: insets.top }]}>
        <Text style={styles.errorText}>{error || 'Пользователь не найден'}</Text>
        <Pressable style={[styles.retryBackBtn, styles.retryBackRow]} onPress={() => adminGoBack(router, '/admin/users')}>
          <BackArrowIcon width={16} height={15} />
          <Text style={styles.retryBackText}>Назад</Text>
        </Pressable>
      </View>
    );
  }

  const isTutor = user.roles.includes('tutor');
  const statusLabel = user.applicationStatus
    ? (APPLICATION_STATUS_LABELS[user.applicationStatus] ?? user.applicationStatus)
    : null;
  // Заявка на роль наставника ещё не даёт роль tutor — её присваивают только
  // при одобрении (см. backend admin.service.ts approveApplication). Значит
  // ровно в момент, когда нужно посмотреть анкету для решения, isTutor ещё
  // false — поэтому секцию профиля наставника показываем и по заявке тоже.
  const hasTutorProfile = isTutor || Boolean(user.applicationStatus);

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable onPress={() => adminGoBack(router, '/admin/users')} style={styles.backButton}>
          <Text style={styles.backArrow}>‹</Text>
        </Pressable>
        <Text style={styles.headerTitle} numberOfLines={1}>{user.fullName || user.email}</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {/* Hero — большое фото во всю ширину: перед аппрувом наставника
            нужно нормально видеть человека, а не пиктограмму 72×72. */}
        {user.avatarUrl ? (
          <Image source={{ uri: user.avatarUrl }} style={styles.heroPhoto} resizeMode="contain" />
        ) : (
          <View style={[styles.heroPhoto, styles.avatarPlaceholder]}>
            <Text style={styles.heroPhotoInitial}>{(user.fullName || user.email || '?')[0].toUpperCase()}</Text>
          </View>
        )}
        <View style={styles.heroTextBlock}>
          <Text style={styles.heroName}>{user.fullName || '—'}</Text>
          <Text style={styles.heroRoles}>{user.roles.join(', ') || 'без роли'}</Text>
          <View style={[styles.statusBadge, { backgroundColor: user.isBlocked ? '#F8D7DA' : '#D4EDDA' }]}>
            <Text style={[styles.statusText, { color: user.isBlocked ? '#721c24' : '#155724' }]}>
              {user.isBlocked ? 'Заблокирован' : 'Активен'}
            </Text>
          </View>
        </View>

        {/* Contacts */}
        <Section title="Контакты">
          <Row label="ID" value={user.id} />
          <Row label="Email" value={user.email} />
          <Row label="Телефон" value={user.phone} />
          <Row label="Телеграм" value={user.telegram} />
        </Section>

        {/* Tutor profile — см. hasTutorProfile выше: доступно и по заявке,
            не только состоявшимся наставникам. */}
        {hasTutorProfile && (
          <Section title="Профиль наставника">
            <Row label="Короткое био" value={user.shortBio} />
            <Row label="Специализация" value={user.specialization} />
            <Row label="О себе" value={user.bio} />
            <Row label="Групповые встречи" value={user.groupMeetings} />
            <Row
              label="Стоимость часа"
              value={user.hourlyRate != null ? `${Number(user.hourlyRate).toLocaleString('ru-RU')} Р` : null}
            />
          </Section>
        )}

        {/* Теги — показываются на странице наставника напротив имени
            (#тег), редактируются только из админки. */}
        {hasTutorProfile && (
          <Section title="Теги">
            <AdminTagsInput tags={tags} onChange={(next) => { setTags(next); setTagsSaved(false); }} />
            {tagsError ? <Text style={styles.actionErrorText}>{tagsError}</Text> : null}
            <Pressable style={[styles.approveActionBtn, savingTags && styles.btnDisabled]} onPress={handleSaveTags} disabled={savingTags}>
              {savingTags ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.approveActionBtnText}>{tagsSaved ? 'Сохранено' : 'Сохранить теги'}</Text>}
            </Pressable>
          </Section>
        )}

        {/* Financials */}
        <Section title="Финансы">
          <Row
            label="Комиссия"
            value={user.commissionRate != null ? `${user.commissionRate}%` : 'Платформенная (по умолчанию)'}
          />
          {hasTutorProfile && (
            <View style={styles.commissionEditor}>
              <TextInput
                accessibilityLabel="Индивидуальная комиссия в процентах"
                style={styles.rejectInput}
                placeholder="Платформенная комиссия"
                keyboardType="decimal-pad"
                value={commissionInput}
                editable={!savingCommission}
                onChangeText={(value) => { setCommissionInput(value); setCommissionMessage(''); }}
              />
              <Text style={styles.rowLabel}>Оставьте поле пустым, чтобы вернуть платформенную комиссию.</Text>
              {commissionMessage ? <Text accessibilityLiveRegion="polite">{commissionMessage}</Text> : null}
              <Pressable
                style={[styles.approveActionBtn, savingCommission && styles.btnDisabled]}
                onPress={handleSaveCommission}
                disabled={savingCommission}
              >
                <Text style={styles.approveActionBtnText}>{savingCommission ? 'Сохраняем…' : 'Сохранить комиссию'}</Text>
              </Pressable>
            </View>
          )}
          <Row label="Метод оплаты по умолч." value={user.defaultPaymentMethodId} />
        </Section>

        {/* Application — гейт на statusLabel, не на isTutor: у заявки на
            рассмотрении роли tutor ещё нет, а кнопки "Одобрить"/"Отклонить"
            здесь и находятся — если завязать на isTutor, их вообще нельзя
            будет увидеть до одобрения. */}
        {statusLabel && (
          <Section title="Заявка наставника">
            <Row label="Статус заявки" value={statusLabel} />
            {user.applicationStatus === 'rejected' && (
              <Row label="Причина отказа" value={user.rejectionReason} />
            )}
            {user.applicationId && !showRejectBox && (user.applicationStatus === 'pending' || user.applicationStatus === 'approved') ? (
              <View style={styles.appActions}>
                <Text style={styles.rowLabel}>Рубрика в каталоге наставников</Text>
                <View style={styles.mentorCategoryOptions}>
                  {MENTOR_CATEGORY_KEYS.map(key => (
                    <Pressable key={key} accessibilityRole="radio" accessibilityState={{ checked: key === mentorCategory }}
                      disabled={isActioning} onPress={() => setMentorCategory(key)}
                      style={[styles.mentorCategoryChoice, key === mentorCategory && styles.mentorCategoryChoiceActive]}>
                      <Text>{MENTOR_CATEGORIES[key]}</Text>
                    </Pressable>
                  ))}
                </View>
                {user.applicationStatus === 'approved' ? (
                  <>
                    {actionError ? <Text style={styles.actionErrorText}>{actionError}</Text> : null}
                    <Pressable style={[styles.approveActionBtn, (isActioning || mentorCategory === user.mentorCategory) && styles.btnDisabled]}
                      disabled={isActioning || mentorCategory === user.mentorCategory} onPress={handleApprove}>
                      <Text style={styles.approveActionBtnText}>Сохранить рубрику</Text>
                    </Pressable>
                  </>
                ) : null}
              </View>
            ) : null}
            {user.applicationStatus === 'pending' && user.applicationId && (
              <View style={styles.appActions}>
                {actionError ? <Text style={styles.actionErrorText}>{actionError}</Text> : null}
                {!showRejectBox ? (
                  <View style={styles.appActionBtnRow}>
                    <Pressable
                      style={[styles.approveActionBtn, isActioning && styles.btnDisabled]}
                      onPress={handleApprove}
                      disabled={isActioning}
                    >
                      {isActioning ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.approveActionBtnText}>Одобрить</Text>}
                    </Pressable>
                    <Pressable
                      style={[styles.rejectActionBtn, isActioning && styles.btnDisabled]}
                      onPress={() => setShowRejectBox(true)}
                      disabled={isActioning}
                    >
                      <Text style={styles.rejectActionBtnText}>Отклонить</Text>
                    </Pressable>
                  </View>
                ) : (
                  <>
                    <TextInput
                      style={styles.rejectInput}
                      placeholder="Причина отклонения (необязательно)"
                      placeholderTextColor="#9B9B9B"
                      value={rejectReason}
                      onChangeText={setRejectReason}
                      multiline
                      numberOfLines={3}
                      textAlignVertical="top"
                    />
                    <View style={styles.appActionBtnRow}>
                      <Pressable
                        style={[styles.rejectActionBtn, isActioning && styles.btnDisabled]}
                        onPress={handleRejectConfirm}
                        disabled={isActioning}
                      >
                        {isActioning ? <ActivityIndicator color="#721c24" size="small" /> : <Text style={styles.rejectActionBtnText}>Подтвердить отклонение</Text>}
                      </Pressable>
                      <Pressable
                        style={styles.cancelActionBtn}
                        onPress={() => { setShowRejectBox(false); setRejectReason(''); setActionError(''); }}
                        disabled={isActioning}
                      >
                        <Text style={styles.cancelActionBtnText}>Отмена</Text>
                      </Pressable>
                    </View>
                  </>
                )}
              </View>
            )}
          </Section>
        )}

        {/* Meta */}
        <Section title="Служебное">
          <Row label="Заблокирован" value={fmtBool(user.isBlocked)} />
          <Row label="Зарегистрирован" value={fmtDate(user.createdAt)} />
          <Row label="Обновлён" value={fmtDate(user.updatedAt)} />
        </Section>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  mentorCategoryOptions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 8 },
  mentorCategoryChoice: { borderWidth: 1, borderColor: '#BEBEBE', padding: 8 },
  mentorCategoryChoiceActive: { backgroundColor: '#D4EDDA', borderColor: '#155724' },
  container: { flex: 1, backgroundColor: '#fff' },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  errorText: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#E02D2D', textAlign: 'center', marginBottom: 16 },
  retryBackBtn: { borderWidth: 1, borderColor: '#181818', paddingVertical: 10, paddingHorizontal: 20 },
  retryBackRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  retryBackText: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#181818' },

  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderColor: '#1E1E1E', gap: 12 },
  backButton: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  backArrow: { fontSize: 28, lineHeight: 30, color: '#181818', marginTop: -2 },
  headerTitle: { flex: 1, fontSize: 16, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#181818' },

  content: { width: '100%', maxWidth: 840, alignSelf: 'center', paddingBottom: 48 },

  // Было 72×72 в ряд с текстом, потом 140×140 — теперь фото на всю ширину
  // (нужно нормально видеть человека перед аппрувом заявки).
  heroPhoto: { width: '100%', height: 340, backgroundColor: '#E5E5E5' },
  avatarPlaceholder: { alignItems: 'center', justifyContent: 'center' },
  heroPhotoInitial: { fontSize: 72, fontFamily: 'Gramatika-Regular', color: '#9B9B9B' },
  heroTextBlock: { padding: 16, borderBottomWidth: 1, borderColor: '#E5E5E5' },
  heroName: { fontSize: 20, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#181818', marginBottom: 2 },
  heroRoles: { fontSize: 12, fontFamily: 'Gramatika-Regular', color: '#9B9B9B', marginBottom: 6 },
  statusBadge: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 3 },
  statusText: { fontSize: 12, fontFamily: 'Gramatika-Regular', fontWeight: 'normal' },

  section: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6, borderBottomWidth: 1, borderColor: '#E5E5E5' },
  sectionTitle: { fontSize: 11, fontFamily: 'Gramatika-Regular', fontWeight: 'normal', color: '#9B9B9B', textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 8 },

  row: { flexDirection: 'row', paddingVertical: 7, borderTopWidth: 1, borderColor: '#F0F0F0' },
  rowLabel: { width: 160, fontSize: 13, fontFamily: 'Gramatika-Regular', color: '#9B9B9B' },
  rowValue: { flex: 1, fontSize: 13, fontFamily: 'Gramatika-Regular', color: '#181818' },

  // Одобрить/отклонить заявку — прямо на странице, без модалок.
  appActions: { paddingTop: 12, paddingBottom: 8 },
  appActionBtnRow: { flexDirection: 'row', gap: 10 },
  approveActionBtn: { flex: 1, backgroundColor: '#155724', height: 44, alignItems: 'center', justifyContent: 'center' },
  approveActionBtnText: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#fff' },
  rejectActionBtn: { flex: 1, borderWidth: 1, borderColor: '#721c24', height: 44, alignItems: 'center', justifyContent: 'center' },
  rejectActionBtnText: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#721c24' },
  cancelActionBtn: { flex: 1, borderWidth: 1, borderColor: '#1E1E1E', height: 44, alignItems: 'center', justifyContent: 'center' },
  cancelActionBtnText: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#181818' },
  commissionEditor: { gap: 8, paddingVertical: 12 },
  rejectInput: {
    borderBottomWidth: 1, borderColor: '#1E1E1E',
    paddingHorizontal: 12, paddingVertical: 10,
    fontSize: 13, fontFamily: 'Gramatika-Regular', color: '#181818',
    minHeight: 80, marginBottom: 10,
  },
  btnDisabled: { opacity: 0.5 },
  actionErrorText: { fontSize: 13, fontFamily: 'Gramatika-Regular', color: '#E02D2D', marginBottom: 10 },
});
