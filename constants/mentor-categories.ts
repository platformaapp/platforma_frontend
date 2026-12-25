export const MENTOR_CATEGORIES = {
  recommended: 'Рекомендуем',
  popular: 'Популярно',
  unusual: 'Необычно',
} as const;

export type MentorCategory = keyof typeof MENTOR_CATEGORIES;
export const MENTOR_CATEGORY_KEYS = Object.keys(MENTOR_CATEGORIES) as MentorCategory[];
