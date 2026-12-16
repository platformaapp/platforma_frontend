export type EventPublication = 'published' | 'pending' | 'rejected' | 'draft' | 'cancelled' | 'hidden';

export const EVENT_PUBLICATION_LABELS: Record<EventPublication, string> = {
  published: 'Опубликовано',
  pending: 'На модерации',
  rejected: 'Отклонено',
  draft: 'Черновик',
  cancelled: 'Отменено',
  hidden: 'Скрыто из афиши',
};

export function accountEventPath(id: string): string {
  return '/myevents?event=' + encodeURIComponent(id);
}
