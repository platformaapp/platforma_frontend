import React, { useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import { API_BASE } from '@/constants/env';
import { publicMediaUrl } from '@/lib/public-media';
import { updateSiteSettings, type SectionSeo } from '@/lib/api/site-settings';
import { publicPage, SEO_SECTIONS, type SectionKey } from '@/lib/seo-routes';

type Props = {
  initial: SectionSeo[];
  pickImage: () => Promise<string | null>;
  uploadImage: (uri: string) => Promise<string>;
  isLocalUri: (uri?: string) => boolean;
};

function toDrafts(entries: SectionSeo[]) {
  return Object.fromEntries(entries.map(item => [item.page, item])) as Partial<Record<SectionKey, SectionSeo>>;
}

export function SectionSeoEditor({ initial, pickImage, uploadImage, isLocalUri }: Props) {
  const [drafts, setDrafts] = useState(() => toDrafts(initial));
  const [active, setActive] = useState<SectionKey>('events');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const compact = useWindowDimensions().width < 730;
  const section = SEO_SECTIONS.find(item => item.page === active)!;
  const defaults = publicPage(section.path)!;
  const draft = drafts[active] ?? { page: active };
  const title = draft.title?.trim() || defaults.title;
  const description = draft.description?.trim() || defaults.description;

  const previewImage = isLocalUri(draft.ogImage)
    ? draft.ogImage
    : publicMediaUrl(draft.ogImage, API_BASE || 'https://platformaapp.ru', { articlePreview: true });

  function change(patch: Partial<SectionSeo>) {
    setDrafts(prev => ({ ...prev, [active]: { page: active, ...prev[active], ...patch } }));
    setError('');
    setSaved(false);
  }

  async function chooseImage() {
    setBusy(true);
    try {
      const uri = await pickImage();
      if (uri) change({ ogImage: uri });
    } catch {
      setError('Не удалось открыть изображение. Попробуйте другой файл.');
    } finally { setBusy(false); }
  }

  async function save() {
    setBusy(true);
    setSaved(false);
    setError('');
    try {
      const entries: SectionSeo[] = [];
      for (const { page, path } of SEO_SECTIONS) {
        const row = drafts[page];
        if (!row) continue;
        const base = publicPage(path)!;
        const ogTitle = row.ogTitle?.trim() || undefined;
        const ogDescription = row.ogDescription?.trim() || undefined;
        let ogImage = row.ogImage?.trim() || undefined;
        if (!row.title?.trim() && !row.description?.trim() && !ogTitle && !ogDescription && !ogImage) continue;
        if (ogImage && isLocalUri(ogImage)) ogImage = await uploadImage(ogImage);
        entries.push({ page, title: row.title?.trim() || base.title, description: row.description?.trim() || base.description,
          ogTitle, ogDescription, ogImage });
      }
      const result = await updateSiteSettings({ pageSeo: entries });
      if (!Array.isArray(result.pageSeo)) throw new Error('Сервер ещё не поддерживает настройки SEO страниц.');
      setDrafts(toDrafts(result.pageSeo));
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось сохранить SEO');
    } finally { setBusy(false); }
  }

  function field(key: 'title' | 'description' | 'ogTitle' | 'ogDescription', label: string, placeholder: string, multiline = false) {
    return (
      <View style={s.field}>
        <Text style={s.label}>{label}</Text>
        <TextInput key={active + key} accessibilityLabel={label} style={[s.input, multiline && s.description]}
          editable={!busy} value={draft[key] ?? ''} onChangeText={text => change({ [key]: text })}
          maxLength={multiline ? 400 : 150} placeholder={placeholder} placeholderTextColor="#72777B"
          multiline={multiline} textAlignVertical="top" />
      </View>
    );
  }

  return (
    <View style={s.section}>
      <Text style={s.title}>SEO и превью в соцсетях</Text>
      <View style={s.tabs}>
        {SEO_SECTIONS.map(({ page, label }) => (
          <Pressable key={page} accessibilityRole="tab" accessibilityState={{ selected: active === page }}
            disabled={busy} onPress={() => setActive(page)} style={[s.tab, active === page && s.selected]}>
            <Text style={[s.text, active === page && s.white]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      <Text style={s.note}>platformaapp.ru{section.path}</Text>
      <View style={[s.columns, compact && s.stack]}>
        <View style={s.form}>
          {field('title', 'Заголовок для поиска', defaults.title)}
          {field('description', 'Описание для поиска', defaults.description, true)}
          <Text style={s.note}>Оставьте поля соцсетей пустыми, чтобы использовать текст для поиска.</Text>
          {field('ogTitle', 'Заголовок для соцсетей', title)}
          {field('ogDescription', 'Описание для соцсетей', description, true)}
          <View style={s.tabs}>
            <Pressable accessibilityRole="button" disabled={busy} style={s.tab} onPress={chooseImage}>
              <Text style={s.text}>{draft.ogImage ? 'Заменить изображение' : 'Загрузить изображение'}</Text>
            </Pressable>
            {draft.ogImage ? <Pressable disabled={busy} onPress={() => change({ ogImage: undefined })} style={s.link}>
              <Text style={s.red}>Удалить фото</Text>
            </Pressable> : null}
          </View>
          <Text style={s.note}>Рекомендуемый размер — 1200 × 630 пикселей.</Text>
        </View>
        <View style={compact ? undefined : s.side}>
          <Text style={s.label}>Пример карточки в Telegram</Text>
          <View style={s.preview}>
            <Text style={s.brand}>p(34)</Text>
            <Text style={s.headline}>{draft.ogTitle?.trim() || title}</Text>
            <Text style={s.copy}>{draft.ogDescription?.trim() || description}</Text>
            {previewImage ? <Image style={s.cover} source={{ uri: previewImage }} resizeMode="contain" /> : null}
          </View>
          <Text style={s.note}>Telegram может некоторое время показывать старую карточку.</Text>
          <Pressable disabled={busy} style={s.link} onPress={() => change({
            title: '', description: '', ogTitle: '', ogDescription: '', ogImage: undefined,
          })}><Text style={s.red}>Сбросить SEO и превью этой страницы</Text></Pressable>
        </View>
      </View>
      <Pressable accessibilityRole="button" disabled={busy} onPress={save} style={s.save}>
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.white}>Сохранить SEO всех страниц</Text>}
      </Pressable>
      {saved ? <Text accessibilityLiveRegion="polite" style={s.success}>Настройки SEO сохранены</Text> : null}
      {error ? <Text accessibilityRole="alert" style={s.red}>{error}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  section: { padding: 16, borderWidth: 1, borderColor: '#181818', marginBottom: 20, gap: 12 },
  title: { fontFamily: 'Gramatika-Regular', fontSize: 20, color: '#181818' },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  tab: { borderWidth: 1, borderColor: '#222', paddingHorizontal: 11, paddingVertical: 8 },
  text: { fontSize: 14, color: '#181818' },
  selected: { backgroundColor: '#181818' },
  white: { color: '#fff', fontSize: 14 },
  note: { color: '#545D61', fontSize: 13, lineHeight: 18 },
  columns: { flexDirection: 'row', gap: 20, alignItems: 'flex-start' },
  stack: { flexDirection: 'column', alignItems: 'stretch' },
  form: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 12 },
  side: { width: '41%' },
  field: { gap: 5 },
  label: { fontSize: 14, fontWeight: '600', color: '#181818' },
  input: { padding: 10, borderWidth: 1, borderColor: '#A7ADB1', fontSize: 14, lineHeight: 20, color: '#181818' },
  description: { minHeight: 96 },
  preview: { borderLeftWidth: 4, borderColor: '#428605', backgroundColor: '#E1F7D1', borderRadius: 5, padding: 12, marginVertical: 10, gap: 4 },
  brand: { color: '#377509', fontWeight: '700', fontSize: 15 },
  headline: { color: '#121B0C', fontWeight: '700', fontSize: 16, lineHeight: 21 },
  copy: { color: '#121B0C', fontSize: 15, lineHeight: 21 },
  cover: { width: '100%', aspectRatio: 1200 / 630, backgroundColor: '#fff', marginTop: 6 },
  link: { paddingVertical: 9 },
  red: { fontSize: 14, color: '#BE2222' },
  save: { backgroundColor: '#181818', padding: 14, alignItems: 'center' },
  success: { color: '#27600C', fontSize: 14 },
});
