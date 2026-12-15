import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { parseTags } from '@/lib/event-filters';

// Keep the pending text in the form too: pressing Save without Enter must include it.
export function useEventTags(initial: string[] = []) {
  const [tags, setTags] = useState(initial);
  const [draft, setDraft] = useState('');
  return {
    input: { tags, onChange: setTags, draft, onDraft: setDraft },
    values: Array.from(new Set([...tags, ...parseTags(draft)])),
    reset(next: string[]) { setTags(next); setDraft(''); },
  };
}

/**
 * Редактор хэштегов для админки (статьи/события/наставники) — чипы с ✕ +
 * поле ввода, тег добавляется по Enter или запятой. Хранится без ведущего
 * "#" (см. backend utils/tags.ts) — "#" добавляется только на сайте при
 * отображении.
 */
export function AdminTagsInput({ tags, onChange, placeholder, draft, onDraft }: {
  tags: string[];
  onChange: (tags: string[]) => void;
  placeholder?: string;
  draft?: string;
  onDraft?: (text: string) => void;
}) {
  const [localInput, setLocalInput] = useState('');
  const input = draft ?? localInput;
  const setInput = onDraft ?? setLocalInput;

  function commit(text = input) {
    const next = Array.from(new Set([...tags, ...parseTags(text)]));
    if (next.length !== tags.length) onChange(next);
    setInput('');
  }

  function remove(tag: string) {
    onChange(tags.filter((t) => t !== tag));
  }

  return (
    <View>
      {tags.length > 0 ? (
        <View style={styles.chipsRow}>
          {tags.map((t) => (
            <View key={t} style={styles.chip}>
              <Text style={styles.chipText}>#{t}</Text>
              <Pressable accessibilityLabel={`Удалить тег ${t}`} onPress={() => remove(t)}><Text style={styles.chipRemove}>✕</Text></Pressable>
            </View>
          ))}
        </View>
      ) : null}
      <TextInput
        style={styles.input}
        value={input}
        accessibilityLabel="Хэштеги"
        onChangeText={v => {
          if (/[,;\n]$/.test(v)) commit(v);
          else setInput(v);
        }}
        onSubmitEditing={() => commit()}
        onBlur={() => commit()}
        placeholder={placeholder ?? 'Добавить тег и нажать Enter (например, искусство)'}
        placeholderTextColor="#9B9B9B"
        blurOnSubmit={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  chipsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: '#E5E5E5', paddingVertical: 6, paddingHorizontal: 10, backgroundColor: '#FAFAFA' },
  chipText: { fontSize: 13, fontFamily: 'Gramatika-Regular', color: '#181818' },
  chipRemove: { fontSize: 12, color: '#9B9B9B' },
  input: {
    borderBottomWidth: 1, borderColor: '#E5E5E5', paddingHorizontal: 12, paddingVertical: 10,
    fontSize: 14, fontFamily: 'Gramatika-Regular', color: '#181818', backgroundColor: '#FAFAFA',
  },
});
