import { Platform } from 'react-native';

const configuredApiBase = process.env.EXPO_PUBLIC_API_BASE?.trim();
export const API_BASE = Platform.OS === 'web'
  ? configuredApiBase ?? 'https://platformaapp.ru'
  : configuredApiBase || 'https://platformaapp.ru';

export const endpoints = {
  register: `${API_BASE}/api/auth/register`,
  login: `${API_BASE}/api/auth/login`,
  refreshToken: `${API_BASE}/api/auth/refresh`,
  forgotPassword: `${API_BASE}/api/auth/forgot`,
  resetPassword: `${API_BASE}/api/auth/reset`,
  changePassword: `${API_BASE}/api/auth/change-password`,
  /** Запрос/подтверждение удаления аккаунта без входа в приложение — публичная веб-страница /delete-account. */
  accountDeletionRequest: `${API_BASE}/api/auth/account-deletion/request`,
  accountDeletionConfirm: `${API_BASE}/api/auth/account-deletion/confirm`,
  /** Удаление своего аккаунта из приложения — требует пароль. */
  deleteAccount: `${API_BASE}/api/auth/account`,
  users: `${API_BASE}/api/users`,
  tutors: `${API_BASE}/api/users/tutors`,
  uploadImage: `${API_BASE}/api/uploads/image`,
  studentPayments: `${API_BASE}/api/student/payments`,
  studentPaymentsCallback: `${API_BASE}/api/student/payments/callback`,
  studentPaymentMethods: `${API_BASE}/api/student/payment-methods`,
  studentPaymentMethodsBind: `${API_BASE}/api/student/payment-methods/bind`,
  paymentMethodsBind: `${API_BASE}/api/payment-methods/bind`,
  paymentMethodsBindingStatus: `${API_BASE}/api/payment-methods/binding-status`,
  /** return_url для YooKassa — бэкенд должен использовать этот путь, не /api/student/payments */
  studentPaymentMethodsCallback: `${API_BASE}/api/student/payment-methods/callback`,
  paymentsMethod: `${API_BASE}/api/payments/method`,
  studentPaymentMethodsLegacy: `${API_BASE}/api/student/payment-methods`,
  paymentMethodsCallback: `${API_BASE}/api/payments/callback`,
  paymentMethodsCallbackLegacy: `${API_BASE}/payments/callback`,
  switchRole: `${API_BASE}/api/auth/switch-role`,

  // Student (Ученик) — профиль
  studentProfile: `${API_BASE}/api/student/profile`,

  // Tutor (Наставник) — профиль, слоты, платежи
  // (события у наставника создаются/читаются через общий /events, см. ниже —
  // отдельного /api/tutor/events на бэкенде нет)
  tutorProfile: `${API_BASE}/api/tutor/profile`,
  tutorSlots: `${API_BASE}/api/tutor/slots`,
  tutorArticles: `${API_BASE}/api/tutor/articles`,
  tutorPayments: `${API_BASE}/api/tutor/payments`,
  tutorPaymentsSummary: `${API_BASE}/api/tutor/payments/summary`,
  tutorPayoutsBalance: `${API_BASE}/api/tutor/payouts/balance`,
  tutorPayouts: `${API_BASE}/api/tutor/payouts`,
  tutorPaymentMethodsBind: `${API_BASE}/api/tutor/payment-methods/bind`,

  // Events (события)
  events: `${API_BASE}/api/events`,
  eventsFeed: `${API_BASE}/api/events/feed`,
  /** Мои мероприятия / session_based (студент): GET ?role=student&filter=... */
  eventsMy: `${API_BASE}/api/events/my`,

  // Student → booking slots (личные встречи с наставниками)
  studentBookings: `${API_BASE}/api/student/bookings`,

  // Tutor → встречи с учениками
  tutorBookings: `${API_BASE}/api/tutor/bookings`,

  // Student → публичные слоты конкретного тьютора
  studentTutorSlotsBase: `${API_BASE}/api/student/tutors`,

  // Payment status sync with YooKassa (per event)
  studentPaymentEventStatusBase: `${API_BASE}/api/student/payments/event`,

  // Журнал (статьи) — публичный список/детали
  articles: `${API_BASE}/api/articles`,

  // Настройки сайта (навигация/баннер/партнёры/рубрикатор) — публичное чтение
  settingsSite: `${API_BASE}/api/settings/site`,

  // Admin
  adminLogin: `${API_BASE}/api/admin/auth/login`,
  adminApplications: `${API_BASE}/api/admin/tutor-applications`,
  adminUsers: `${API_BASE}/api/admin/users`,
  adminEventsAdmin: `${API_BASE}/api/admin/events`,
  adminSettings: `${API_BASE}/api/admin/settings`,
  adminSettingsSite: `${API_BASE}/api/admin/settings/site`,
  adminArticles: `${API_BASE}/api/admin/articles`,
  adminPaymentsExport: `${API_BASE}/api/admin/payments/export`,
};
