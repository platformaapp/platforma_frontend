import type { PublicTutor } from '@/lib/api/tutor';
import { slotDateTimeMs, toMoscowSlot } from '@/lib/slots-utils';

const dateFormat = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'Europe/Moscow' });

export function mentorAvailability(tutor: PublicTutor, isOwn: boolean) {
  if (isOwn) return { action: 'edit', label: 'Редактировать профиль' } as const;

  const slot = tutor.nextAvailableSlot;
  if (slot) {
    const start = slotDateTimeMs(slot.date, slot.time);
    if (start > Date.now()) {
      return { action: 'book', label: 'Записаться', detail: `${dateFormat.format(start)} · ${toMoscowSlot(slot).time}` } as const;
    }
  }
  if (slot !== undefined) {
    return { action: 'dates', label: 'Узнать о новых датах', detail: 'Нет свободных слотов' } as const;
  }
  return { action: 'profile', label: 'Открыть профиль' } as const;
}

export function mentorNewDatesContact(tutor: PublicTutor): string | undefined {
  const handle = tutor.telegram?.trim().replace(/^@/, '');
  if (!handle || !/^[a-zA-Z0-9_]+$/.test(handle)) return undefined;
  const message = 'Здравствуйте! Подскажите, пожалуйста, когда появятся новые даты для консультации?';
  return `https://t.me/${handle}?text=${encodeURIComponent(message)}`;
}
