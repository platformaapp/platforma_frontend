const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
let response, failure, request;
const cache = new Map();
function load(file) {
  if (cache.has(file)) return cache.get(file);
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const requireMock = name => {
    if (name === '@/lib/api/profile-response') return load('lib/api/profile-response.ts');
    if (name === '@/lib/slots-utils') return load('lib/slots-utils.ts');
    if (name === '@/constants/env') return { endpoints: { studentBookings: '/api/student/bookings', tutorProfile: '/api/tutor/profile', studentProfile: '/api/student/profile' } };
    if (name === '@/lib/auth') return { getAuthToken: async () => 'fixture-token' };
    if (name === '@/lib/api/auth-error') return { handle401: async () => { throw new Error('Unauthorized'); } };
    if (name === '@/lib/authed-fetch') return { authedFetch: async (url, init) => { request = { url, init }; if (failure) throw failure; return response; } };
    throw new Error('Unexpected dependency: ' + name);
  };
  new Function('require', 'exports', code)(requireMock, exports);
  cache.set(file, exports);
  return exports;
}
const tutor = load('lib/api/tutor.ts');
const student = load('lib/api/student.ts');
const reply = (data, status = 200, type = 'application/json') => ({ status, ok: status >= 200 && status < 300, headers: { get: () => type }, json: async () => { if (typeof data === 'string') throw new Error('Not JSON'); return data; }, text: async () => String(data) });

test('HTML with HTTP 200 cannot be accepted as a saved tutor or student profile', async () => {
  response = reply('<html>Unmatched Route</html>', 200, 'text/html'); failure = null;
  await assert.rejects(tutor.updateTutorProfile({ bio: 'New bio' }), /не подтвердил/);
  await assert.rejects(student.updateStudentProfile({ fullName: 'New name' }), /не подтвердил/);
});
test('student validation and network errors propagate instead of creating a local-only success', async () => {
  response = reply({ message: 'Invalid photo URL' }, 400); failure = null;
  await assert.rejects(student.updateStudentProfile({ avatarUrl: 'invalid' }), /Invalid photo URL/);
  failure = new Error('Network unavailable');
  await assert.rejects(student.updateStudentProfile({ fullName: 'New name' }), /Network unavailable/);
  failure = null;
});
test('profile reads bypass stale caches and writes return the server-confirmed fields', async () => {
  response = reply({ id: 'user-id', bio: 'Saved bio', avatarUrl: 'https://example.test/new.jpg' });
  const saved = await tutor.updateTutorProfile({ bio: 'Saved bio' });
  assert.equal(saved.bio, 'Saved bio');
  assert.equal((await tutor.getTutorProfile()).avatarUrl, 'https://example.test/new.jpg');
  assert.equal(request.init.cache, 'no-store');
  response = reply({ data: { id: 'student-id', fullName: 'Saved name' } });
  assert.equal((await student.getStudentProfile()).fullName, 'Saved name');
  assert.equal(request.init.cache, 'no-store');
});

test('a successful response containing unchanged old values is rejected', async () => {
  response = reply({ id: 'user-id', bio: 'Old bio', avatarUrl: 'https://example.test/old.jpg' }); failure = null;
  await assert.rejects(tutor.updateTutorProfile({ bio: 'New bio' }), /не подтвердил изменения/);
  await assert.rejects(student.updateStudentProfile({ avatarUrl: 'https://example.test/new.jpg' }), /не подтвердил изменения/);
});

test('slot booking uses the nested checkout URL and works without a linked card', async () => {
  failure = null;
  response = reply({ status: 'pending', paymentInfo: {
    payment_status: 'processing', payment_id: 'p1', confirmation_url: 'https://example.test/pay',
  } });
  assert.deepEqual(await tutor.bookTutorSlot('slot'), { status: 'redirect', id: 'p1', url: 'https://example.test/pay' });
  assert.deepEqual(JSON.parse(request.init.body), { slotId: 'slot' });
});

test('only successful or free bookings are confirmed', async () => {
  failure = null;
  for (const payment_status of ['success', 'not_required']) {
    response = reply({ paymentInfo: { payment_status } });
    assert.equal((await tutor.bookTutorSlot('slot')).status, 'confirmed');
  }
  response = reply({ paymentInfo: { payment_status: 'processing' } });
  assert.equal((await tutor.bookTutorSlot('slot')).status, 'pending');
  response = reply({ paymentInfo: { payment_status: 'failed' } });
  await assert.rejects(tutor.bookTutorSlot('slot'), /отклонена/);
  const message = 'На карте недостаточно средств. Попробуйте оплатить другой картой.';
  response = reply({ paymentInfo: { payment_status: 'failed', error_message: message } });
  await assert.rejects(tutor.bookTutorSlot('slot'), { message });
  response = reply({ data: { status: 'failed', errorMessage: message } });
  assert.deepEqual(await tutor.checkSlotPayment('payment'), { status: 'failed', message });
  response = reply({}, 409);
  await assert.rejects(tutor.bookTutorSlot('slot'), /занят/);
});

test('social links accept a bare domain and reject invalid addresses before saving', async () => {
  response = reply({ id: 'user-id', socialUrl: 'https://t.me/mentor' });
  await tutor.updateTutorProfile({ socialUrl: ' t.me/mentor ' });
  assert.equal(JSON.parse(request.init.body).socialUrl, 'https://t.me/mentor');
  await assert.rejects(tutor.updateTutorProfile({ socialUrl: 'javascript:alert(1)' }), /Укажите ссылку на соцсеть/);
  response = reply({ id: 'user-id', socialUrl: null });
  await tutor.updateTutorProfile({ socialUrl: '' });
  assert.equal(JSON.parse(request.init.body).socialUrl, '');
});

test('event order uses timestamps and puts undated items last', () => {
  const { compareEventStart } = load('lib/event-feed.ts');
  const items = [{id: 3}, {id: 2, datetimeStart: '2027-01-01T10:00:00Z'}, {id: 1, datetimeStart: '2027-01-01T12:00:00+03:00'}];
  assert.deepEqual(items.sort(compareEventStart).map(item => item.id), [1, 2, 3]);
});
