// Require surname, given name and patronymic. Allow compound names and Unicode letters.
const namePart = String.raw`(?!\p{L}(?: |$))\p{L}[\p{L}\p{M}]*(?:[-'’]\p{L}[\p{L}\p{M}]*)*`;
export const FULL_NAME_PATTERN = new RegExp(`^${namePart}(?: ${namePart}){2,}$`, 'u');
export const FULL_NAME_ERROR = 'Укажите фамилию, имя и отчество полностью, без инициалов.';

export function normalizeFullName(value: string): string {
  return value.trim().replace(/\s+/gu, ' ');
}

export function isFullName(value?: string | null): boolean {
  const name = normalizeFullName(value ?? '');
  return name.length <= 255 && FULL_NAME_PATTERN.test(name);
}
