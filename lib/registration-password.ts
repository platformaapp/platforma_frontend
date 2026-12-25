export const REGISTRATION_PASSWORD_PATTERN = /^(?=[^\r\n]*\p{L})(?=[^\r\n]*\d)(?=[^\r\n]*[^\p{L}\p{M}\p{N}\s])[^\s]{7,}$/u;
export const REGISTRATION_PASSWORD_HINT = 'Пароль должен быть не меньше 7 символов и состоять из букв, цифр и прикольных символов';
