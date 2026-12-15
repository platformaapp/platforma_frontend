import { useRouter } from 'expo-router';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { EVENT_FORMATS, eventFilterPath, eventFormatSlug } from '@/lib/event-filters';

export function EventSections({ format, tag, compact }: {
  format?: string | null;
  tag?: string | null;
  compact?: boolean;
}) {
  const router = useRouter();
  const clear = () => router.replace('/events' as any);
  if (tag) return (
    <Pressable accessibilityLabel="Сбросить фильтр по тегу" onPress={clear} style={styles.link}>
      <Text style={[styles.text, compact && styles.small, styles.selected]}>#{tag}</Text>
    </Pressable>
  );
  return (
    <View style={[styles.group, compact && styles.compact]}>
      {EVENT_FORMATS.map(({ slug, label }) => {
        const selected = slug === eventFormatSlug(format);
        return (
          <Pressable key={slug} accessibilityRole="button" accessibilityState={{ selected }} style={styles.link}
            onPress={() => selected ? clear() : router.replace(eventFilterPath('format', slug) as any)}>
            <Text style={[styles.text, compact && styles.small, selected && styles.selected]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 46, rowGap: 12, flexShrink: 1 },
  compact: { columnGap: 16, rowGap: 4 },
  link: { paddingVertical: 4 },
  text: { fontFamily: 'Gramatika-Regular', fontSize: 30, lineHeight: 32, color: '#838383' },
  small: { fontSize: 16, lineHeight: 21 },
  selected: { color: '#010101' },
});
