import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

const GMAIL_REGISTRATION_HEADING = 'Увы, с почтой Gmail зарегистрироваться не получится';
const GMAIL_REGISTRATION_REASON = ' — так требует странный российский закон.';
export const GMAIL_REGISTRATION_NOTICE = GMAIL_REGISTRATION_HEADING + GMAIL_REGISTRATION_REASON;

export function RegistrationEmailNotice() {
  return (
    <View style={styles.banner}>
      <Text style={styles.text}>
        <Text style={styles.emphasis}>{GMAIL_REGISTRATION_HEADING}</Text>{GMAIL_REGISTRATION_REASON}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { backgroundColor: '#FFF3CE', paddingHorizontal: 12, paddingVertical: 8, marginBottom: 12 },
  emphasis: { fontWeight: '700' },
  text: { color: '#4A3500', fontSize: 14, lineHeight: 19 },
});
