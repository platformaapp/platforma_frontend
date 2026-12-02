const { test } = require('node:test');
const assert = require('node:assert/strict');
const { publicMediaUrl } = require('../lib/public-media');
test('preview URLs move only same-origin API uploads, retaining file identity', () => {
  assert.equal(publicMediaUrl('/api/uploads/cover.jpg'), 'https://platformaapp.ru/media/v2/cover.jpg');
  assert.equal(publicMediaUrl('https://platformaapp.ru/api/uploads/cover.jpg?v=1'), 'https://platformaapp.ru/media/v2/cover.jpg?v=1');
  assert.equal(publicMediaUrl('https://external.test/api/uploads/cover.jpg'), 'https://external.test/api/uploads/cover.jpg');
  assert.equal(publicMediaUrl('/assets/cover.jpg'), 'https://platformaapp.ru/assets/cover.jpg');
  assert.equal(publicMediaUrl(null), undefined);
});
