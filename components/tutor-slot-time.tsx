import { Text, View } from 'react-native';
import type { Slot } from '@/lib/api/tutor';

export function TutorSlotTime({ slot, compact = false }: { slot: Slot; compact?: boolean }) {
  const paid = slot.paymentStatus === 'paid';
  const label = slot.status === 'cancelled' ? 'Отменён'
    : slot.status !== 'booked' ? ''
    : paid ? 'Занят · оплачен'
    : slot.paymentStatus === 'pending' ? 'Занят · ждём оплату' : 'Занят';

  return (
    <View style={{ alignItems: 'flex-start', gap: 4, maxWidth: '100%' }}>
      <Text style={{ fontSize: compact ? 14 : 18, lineHeight: compact ? 18 : 24, fontFamily: 'Gramatika-Regular', color: '#181818' }}>
        {slot.time.slice(0, 5)}
      </Text>
      {label ? (
        <Text style={{
          backgroundColor: paid ? '#E1F5E9' : '#FFF2D6', color: paid ? '#155F40' : '#78470B',
          borderRadius: 6, paddingHorizontal: 6, paddingVertical: 3, textAlign: 'center',
          fontSize: compact ? 12 : 14, fontWeight: '600',
        }}>{label}</Text>
      ) : null}
    </View>
  );
}
