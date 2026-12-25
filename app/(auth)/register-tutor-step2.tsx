import { FULL_NAME_ERROR, isFullName, normalizeFullName } from '@/lib/full-name';
import { getUserProfile } from '@/lib/auth';
import { submitTutorApplication } from '@/lib/api/tutor-application';
import { uploadEventImage } from '@/lib/api/events';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Alert, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';

const SHORT_BIO_LIMIT = 70;
const ABOUT_LIMIT = 400;

export default function RegisterTutorStep2Screen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [fullName, setFullName] = useState('');
  const [shortBio, setShortBio] = useState('');
  const [specialization, setSpecialization] = useState('');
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
  const [avatarUri, setAvatarUri] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isEditingRate, setIsEditingRate] = useState(true);

  const rateValue = Number(hourlyRate.trim());

  const shortBioRemaining = SHORT_BIO_LIMIT - shortBio.length;
  const aboutRemaining = ABOUT_LIMIT - about.length;

  async function pickImage() {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert('Ошибка', 'Необходимо разрешение на доступ к фотографиям');
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });

    if (!result.canceled && result.assets[0]) {
      setAvatarUri(result.assets[0].uri);
    }
  }

  async function onSubmit() {
    if (!isFullName(fullName)) { Alert.alert('Проверьте имя и фамилию', FULL_NAME_ERROR); return; }
    if (!avatarUri) { Alert.alert('Фото обязательно', 'Загрузите фотографию'); return; }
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
      Alert.alert('Заполните поля', missing.join(', '));
      return;
    }
    if (!phoneMatch) return;
    setIsSubmitting(true);
    try {
      const avatarUrl = await uploadEventImage(avatarUri);
      await submitTutorApplication({ fullName: normalizeFullName(fullName), phone: '+7' + phoneMatch[1], telegram: telegramHandle, avatarUrl, shortBio: shortBio.trim(), bio: about.trim(), hourlyRate: rateValue, socialUrl: socialUrl.trim(), groupMeetings: groupMeetings.trim(), specialization: specialization.trim() || undefined });
      router.replace('/tutor-application-sent');
    } catch (e: any) {
      Alert.alert('Ошибка', e?.message ?? 'Неизвестная ошибка');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.select({ ios: 'padding', android: undefined })} keyboardVerticalOffset={Platform.select({ ios: 80, android: 0 })}>
      <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
        <ThemedView>
          <Pressable style={[styles.close, { top: insets.top + 12 }]} onPress={() => router.back()}>
            <Svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <Path d="M2 2L22 22M22 2L2 22" stroke="#181818"/>
            </Svg>
          </Pressable>

          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <ThemedText type="title" style={styles.title}>РЕГИСТРАЦИЯ{"\n"}НАСТАВНИКА</ThemedText>
            <View style={styles.stepBadge}><ThemedText>Шаг 2</ThemedText></View>
          </View>

          <TextInput style={styles.input} placeholder="Имя и фамилия *" value={fullName} onChangeText={setFullName} maxLength={255} />

          <View style={styles.inputWithCounter}>
            <TextInput
              placeholder="Короткое био * (например, фотограф The Blueprint)"
              placeholderTextColor="#888"
              style={[styles.input, styles.textArea]}
              value={shortBio}
              onChangeText={(text) => {
                if (text.length <= SHORT_BIO_LIMIT) {
                  setShortBio(text);
                }
              }}
              multiline
              numberOfLines={3}
            />
            <View style={styles.counter}>
              <ThemedText style={[styles.counterText, shortBioRemaining === 0 && styles.counterTextError]}>
                {shortBioRemaining}
              </ThemedText>
            </View>
          </View>

          <View style={styles.inputWithCounter}>
            <TextInput
              placeholder="О себе в свободной форме * (расскажите, по каким вопросам к вам можно обратиться)"
              placeholderTextColor="#888"
              style={[styles.input, styles.textArea]}
              value={about}
              onChangeText={(text) => {
                if (text.length <= ABOUT_LIMIT) {
                  setAbout(text);
                }
              }}
              multiline
              numberOfLines={4}
            />
            <View style={styles.counter}>
              <ThemedText style={[styles.counterText, aboutRemaining === 0 && styles.counterTextError]}>
                {aboutRemaining}
              </ThemedText>
            </View>
          </View>

          <View style={styles.rateContainer}>
            {hourlyRate && !isEditingRate ? (
              <Pressable 
                style={{ flex: 1 }}
                onPress={() => setIsEditingRate(true)}
              >
                <ThemedText style={styles.rateDisplay}>
                  Стоимость часовой консультации * — {rateValue} Р
                </ThemedText>
              </Pressable>
            ) : (
              <TextInput
                placeholder="Стоимость часовой консультации *"
                placeholderTextColor="#888"
                style={styles.rateInput}
                value={hourlyRate}
                onChangeText={(text) => {
                  setHourlyRate(text);
                }}
                keyboardType="numeric"
                onBlur={() => {
                  if (hourlyRate && parseInt(hourlyRate) > 0) {
                    setIsEditingRate(false);
                  }
                }}
                autoFocus={isEditingRate && hourlyRate ? true : false}
              />
            )}
            {rateValue > 0 ? (
              <ThemedText style={styles.commissionText}>Ваша ставка комиссии будет видна в кабинете наставника.</ThemedText>
            ) : null}
          </View>

          {!hasSavedPhone ? <>
            <Text>Телефон *</Text>
            <TextInput style={styles.input} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
          </> : null}
          <Text>Телеграм для связи *</Text>
          <TextInput style={styles.input} value={telegram} onChangeText={setTelegram} autoCapitalize="none" />
          <Text>Соцсети *</Text>
          <TextInput style={styles.input} value={socialUrl} onChangeText={setSocialUrl} placeholder="https://" autoCapitalize="none" maxLength={500} />
          <Text>Оставьте одну ссылку, по которой можно узнать о вас подробнее.</Text>

          <TextInput
            placeholder="Собираетесь ли проводить групповые встречи? *"
            placeholderTextColor="#888"
            style={[styles.input, styles.textArea]}
            value={groupMeetings}
            onChangeText={setGroupMeetings}
            multiline
            numberOfLines={3}
          />

          <TextInput
            placeholder="Ваши интересы (например, философия, фотография или путешествия)"
            placeholderTextColor="#888"
            style={styles.input}
            value={specialization}
            onChangeText={setSpecialization}
            maxLength={1000}
          />

          <Text>Фотография * (портретная вертикальная фотография, где чётко видно ваше лицо)</Text>
          <Pressable style={[styles.upload, avatarUri && styles.uploadWithPhotoContainer]} onPress={pickImage}>
            {avatarUri ? (
              <View style={styles.uploadWithPhoto}>
                <Image source={{ uri: avatarUri }} style={styles.avatar} />
                <View style={styles.replacePhotoContainer}>
                  <ThemedText style={styles.replacePhotoText}>Заменить фото</ThemedText>
                </View>
              </View>
            ) : (
              <ThemedText style={{ textAlign: 'center' }}>Загрузить фото</ThemedText>
            )}
          </Pressable>

          <Pressable 
            style={[styles.btn, styles.btnPrimary, isSubmitting && { opacity: 0.6 }]} 
            onPress={onSubmit} 
            disabled={isSubmitting}
          >
            <ThemedText style={[styles.btnPrimaryText, styles.btnPrimaryTextCustom]}>
              Отправить заявку
            </ThemedText>
          </Pressable>
        </ThemedView>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    padding: 16,
    backgroundColor: '#fff',
  },
  title: {
    marginTop: 48,
    marginBottom: 24,
    fontFamily: "Gramatika-Regular",
    fontSize: 28,
    fontWeight: "400",
    fontStyle: "normal",
    lineHeight: 36,
    letterSpacing: -2,
    color: "#181818"
  },
  input: {
    borderWidth: 1,
    borderColor: "rgba(24, 24, 24, 1.0)",
    borderRadius: 0,
    paddingVertical: 14,
    paddingHorizontal: 12,
    marginBottom: 12,
    fontFamily: "Gramatika-Regular",
    fontSize: 14,
  },
  inputWithCounter: {
    position: 'relative',
    marginBottom: 12,
  },
  textArea: {
    minHeight: 80,
    textAlignVertical: 'top',
    paddingTop: 14,
    paddingRight: 50,
  },
  counter: { fontStyle: 'italic',
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: '#181818',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 0,
    minWidth: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  counterText: {
    fontFamily: "Gramatika-Regular",
    fontSize: 12,
    color: "#FFFFFF",
    fontWeight: "400",
  },
  counterTextError: {
    color: "#E02D2D",
  },
  rateContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1,
    borderColor: "rgba(24, 24, 24, 1.0)",
    borderRadius: 0,
    paddingVertical: 14,
    paddingHorizontal: 12,
    marginBottom: 12,
    minHeight: 52,
  },
  rateInput: {
    flex: 1,
    fontFamily: "Gramatika-Regular",
    fontSize: 14,
    color: "#181818",
    padding: 0,
    margin: 0,
    minHeight: 50,
    borderWidth: 0,
    outlineWidth: 0,
  },
  rateDisplay: {
    fontFamily: "Gramatika-Regular",
    fontSize: 14,
    color: "#181818",
    flex: 1,
    minHeight: 24,
    paddingVertical: 4,
  },
  commissionText: {
    fontFamily: "Gramatika-Regular",
    fontSize: 14,
    color: "#888",
    marginBottom: 4,
  },
  upload: {
    borderWidth: 1,
    borderColor: "rgba(24, 24, 24, 1.0)",
    borderRadius: 0,
    paddingVertical: 16,
    alignItems: 'center',
    marginBottom: 12,
    minHeight: 52,
    justifyContent: 'center',
  },
  uploadWithPhotoContainer: {
    paddingVertical: 0,
    paddingHorizontal: 0,
  },
  uploadWithPhoto: {
    flexDirection: 'row',
    width: '100%',
    alignItems: 'center',
    paddingHorizontal: 0,
  },
  avatar: {
    width: 52,
    height: 52,
    backgroundColor: '#f0f0f0',
    marginLeft: 0,
  },
  replacePhotoContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingLeft: 16,
    height: 52,
  },
  replacePhotoText: {
    fontFamily: "Gramatika-Regular",
    fontSize: 14,
    color: "#181818",
    textAlign: 'center',
  },
  btn: {
    borderRadius: 0,
    paddingVertical: 16,
    alignItems: 'center',
    borderWidth: 1,
    height: 52,
    marginTop: 4,
  },
  btnPrimary: {
    backgroundColor: '#111',
    borderColor: "rgba(24, 24, 24, 1.0)",
  },
  btnPrimaryText: {
    color: '#FFF',
  },
  btnPrimaryTextCustom: {
    fontFamily: "Gramatika-Regular",
    fontSize: 14,
    fontWeight: "400",
    fontStyle: "normal",
    lineHeight: 20,
    color: "#FAFAFA",
  },
  stepBadge: {
    borderWidth: 1,
    borderColor: '#111',
    borderRadius: 0,
    paddingVertical: 4,
    paddingHorizontal: 8,
    marginTop: 48,
  },
  close: {
    position: 'absolute',
    right: 16,
    zIndex: 1,
    padding: 16,
  },
});

