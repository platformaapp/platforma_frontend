import { MENTOR_CATEGORIES, MENTOR_CATEGORY_KEYS, type MentorCategory } from '@/constants/mentor-categories';
import { useFocusEffect } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Image,
    Linking,
    Pressable,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { getPublicTutorList, type PublicTutor } from '@/lib/api/tutor';
import { getCabinetAccess } from '@/lib/api/tutor-application';
import { getUserProfile } from '@/lib/auth';
import { mentorAvailability, mentorNewDatesContact } from '@/lib/mentor-catalog';

const PLACEHOLDER_AVATAR = require('@/assets/images/avatar.png');

export default function MentorsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [category, setCategory] = useState<MentorCategory>('recommended');
  const [tutors, setTutors] = useState<PublicTutor[]>([]);
  const [myId, setMyId] = useState<string | null>(null);
  const [access, setAccess] = useState<Awaited<ReturnType<typeof getCabinetAccess>>>();
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [listResult, profileResult, accessResult] = await Promise.allSettled([
        getPublicTutorList(),
        getUserProfile(),
        getCabinetAccess(),
      ]);
      const viewer = accessResult.status === 'fulfilled' ? accessResult.value : undefined;
      setAccess(viewer);
      setMyId(viewer?.role && profileResult.status === 'fulfilled' ? profileResult.value?.id ?? null : null);
      if (listResult.status === 'rejected') throw listResult.reason;
      setTutors(listResult.value);
    } catch {
      setError('Не удалось загрузить наставников');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      setLoading(true);
      load();
    }, [load])
  );

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color="#181818" />
      </View>
    );
  }

  const visibleTutors = tutors.filter(tutor => (tutor.mentorCategory ?? 'recommended') === category);
  const needsProfile = access?.application?.needsProfile === true;
  const isApplicationPending = access?.application?.status === 'pending' && !needsProfile;
  const canApply = needsProfile || !access?.role || (access?.role === 'student' && !isApplicationPending);

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
    >
      <Text style={[styles.title, { paddingTop: insets.top + 16 }]}>НАСТАВНИКИ</Text>
      {isApplicationPending ? <Text style={styles.availability}>Заявка на рассмотрении</Text> : canApply ? (
        <Pressable style={styles.applyButton} onPress={() => router.push((access?.role ? '/register-tutor-step2?existing=1' : '/register-tutor') as any)}>
          <Text style={styles.contactButtonSecondaryText}>Стать наставником</Text>
        </Pressable>
      ) : null}

      <View style={styles.categories}>
        {MENTOR_CATEGORY_KEYS.map(key => (
          <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: key === category }} onPress={() => setCategory(key)}>
            <Text style={[styles.category, key === category && styles.categorySelected]}>{MENTOR_CATEGORIES[key]}</Text>
          </Pressable>
        ))}
      </View>
      {error ? (
        <View style={styles.centered}>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : visibleTutors.length === 0 ? (
        <View style={styles.centered}>
          <Text style={styles.emptyText}>Наставники не найдены</Text>
        </View>
      ) : (
        visibleTutors.map((tutor) => {
          const isOwn = tutor.id === myId;
          const bio = tutor.bio ?? '';
          const rate = Number(tutor.hourlyRate ?? tutor.hourly_rate ?? tutor.pricePerHour);
          const shortBio = tutor.shortBio ?? tutor.short_bio ?? '';
          const availability = mentorAvailability(tutor, isOwn);
          const profilePath = `/(tabs)/explore/${tutor.id}`;

          return (
            <Pressable
              key={tutor.id}
              style={styles.card}
              onPress={() => router.push(profilePath as any)}
            >
              {/* Header: avatar + name + shortBio */}
              <View style={styles.cardHeader}>
                <Image
                  source={tutor.avatarUrl && !tutor.avatarUrl.startsWith('blob:') ? { uri: tutor.avatarUrl } : PLACEHOLDER_AVATAR}
                  style={styles.avatar}
                />
                <View style={styles.headerText}>
                  <Text style={styles.name}>{tutor.fullName}</Text>
                  {shortBio ? (
                    <Text style={styles.shortBio} numberOfLines={2}>{shortBio}</Text>
                  ) : null}
                </View>
              </View>

              {/* Bio: long description, max 6 lines */}
              {bio ? (
                <View style={styles.bioSection}>
                  <Text style={styles.bioText} numberOfLines={6}>{bio}</Text>
                </View>
              ) : null}

              {/* Price row */}
              {Number.isFinite(rate) && rate > 0 ? (
                <View style={styles.priceRow}>
                  <Text style={styles.priceLabel}>Стоимость консультации</Text>
                  <Text style={styles.priceValue}>{rate.toLocaleString('ru-RU')} ₽ в час</Text>
                </View>
              ) : null}

              {'detail' in availability ? <Text style={styles.availability}>{availability.detail}</Text> : null}
              <Pressable
                style={styles.contactButton}
                accessibilityRole="button"
                onPress={(e) => {
                  e.stopPropagation();
                  if (availability.action === 'edit') return router.push('/(tabs)/profile/edit-profile');
                  if (availability.action === 'book') return router.push(`${profilePath}?book=1` as any);
                  if (availability.action === 'dates') {
                    const url = mentorNewDatesContact(tutor);
                    if (url) void Linking.openURL(url).catch(() => Alert.alert('Не удалось открыть Telegram'));
                    else Alert.alert('Новые даты', 'Наставник не указал способ связи. Когда появятся новые даты, они будут видны здесь.');
                    return;
                  }
                  router.push(profilePath as any);
                }}
              >
                <Text style={styles.contactButtonText}>{availability.label}</Text>
              </Pressable>
            </Pressable>
          );
        })
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  categories: { flexDirection: 'row', flexWrap: 'wrap', gap: 16, marginBottom: 16 },
  category: { fontSize: 16, color: '#687076', fontFamily: 'Gramatika-Regular' },
  categorySelected: { color: '#181818', textDecorationLine: 'underline' },
  container: { flex: 1, backgroundColor: '#fff' },
  content: { paddingHorizontal: 16, paddingBottom: 24 },
  centered: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 80 },
  title: {
    paddingBottom: 12,
    fontSize: 20, lineHeight: 26, fontFamily: 'Gramatika-Regular', color: '#181818', 
  },
  card: { borderWidth: 1, borderColor: '#1E1E1E', marginBottom: 16, backgroundColor: '#fff' },
  cardHeader: { flexDirection: 'row', borderBottomWidth: 1, borderColor: '#1E1E1E' },
  avatar: { width: 72, height: 72 },
  headerText: { flex: 1, paddingHorizontal: 12, paddingVertical: 10, justifyContent: 'center' },
  name: { fontSize: 16, lineHeight: 22, fontFamily: 'Gramatika-Regular', color: '#181818', marginBottom: 2 },
  shortBio: { fontSize: 12, lineHeight: 16, fontFamily: 'Gramatika-Regular', color: '#181818' },
  bioSection: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: '#1E1E1E',
  },
  bioText: { fontSize: 14, lineHeight: 20, fontFamily: 'Gramatika-Regular', color: '#181818' },
  priceRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderColor: '#1E1E1E',
  },
  priceLabel: { fontSize: 14, lineHeight: 20, fontFamily: 'Gramatika-Regular', color: '#181818' },
  priceValue: { fontSize: 14, lineHeight: 20, fontFamily: 'Gramatika-Regular', color: '#181818' },
  contactButton: { backgroundColor: '#111', paddingVertical: 14, alignItems: 'center' },
  contactButtonText: { fontSize: 14, lineHeight: 20, fontFamily: 'Gramatika-Regular', color: '#FFFFFF' },
  contactButtonSecondaryText: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#181818' },
  applyButton: { alignSelf: 'flex-start', paddingVertical: 10, marginBottom: 12 },
  availability: { paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Gramatika-Regular', color: '#687076' },
  errorText: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#E02D2D', textAlign: 'center' },
  emptyText: { fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#9B9B9B', textAlign: 'center' },
});
