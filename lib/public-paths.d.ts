export function eventPath(event: { id: string; title?: string; slug?: string }): string;
export function mentorPath(mentor: { id: string; mentorSlug?: string | null; fullName?: string; full_name?: string; name?: string }): string;
export function publicId(value: string): string;
