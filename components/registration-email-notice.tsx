import React from 'react';
import { StyleSheet, Text, View } from 'react-native';

export const GMAIL_REGISTRATION_NOTICE = 'Регистрация с почтой Gmail недоступна. Используйте другой email.';

export function RegistrationEmailNotice() {
  return (
    <View style={styles.banner}>
      <Text style={styles.text}>{GMAIL_REGISTRATION_NOTICE}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { backgroundColor: '#FFF3CE', paddingHorizontal: 12, paddingVertical: 8, marginBottom: 12 },
  text: { color: '#4A3500', fontSize: 14, lineHeight: 19 },
});
