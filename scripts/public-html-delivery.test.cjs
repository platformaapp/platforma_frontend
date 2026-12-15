const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { verifyPage } = require('./verify-public-pages');
const expected = '<html><head><title>Статья</title><meta name="description" content="Описание"><link rel="canonical" href="https://example.test/journal/article"><meta property="og:title" content="Превью статьи"><meta property="og:description" content="Описание статьи"><meta property="og:url" content="https://example.test/journal/article"><meta property="og:image" content="https://example.test/cover.jpg"></head><body>Текст статьи</body></html>';
test('HTTP verification rejects the generic SPA, duplicate tags and redirect responses', async () => {
  let mode = 'article';
  const server = http.createServer((_req, res) => {
    if (mode === 'redirect') { res.writeHead(301, { Location: '/journal/article/' }); res.end(); return; }
    res.setHeader('Content-Type', 'text/html');
    res.end(mode === 'generic' ? expected.replace('Превью статьи', 'Сервис') : mode === 'duplicate' ? expected.replace('</head>', '<meta property="og:title" content="Сервис"></head>') : expected);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await verifyPage(base, '/journal/article', expected);
    for (mode of ['generic', 'duplicate', 'redirect']) await assert.rejects(() => verifyPage(base, '/journal/article', expected));
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('published article verification follows its public cover URL and checks the image response', async () => {
  const cover = '/media/v2/legacy.jpg';
  const html = expected.replace('https://example.test/cover.jpg', cover);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aD1sAAAAASUVORK5CYII=', 'base64');
  let status = 200, mime = 'image/png', body = png;
  const server = http.createServer((req, res) => {
    if (req.url === cover) {
      res.writeHead(status, { 'Content-Type': mime });
      res.end(body);
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await verifyPage(base, '/journal/article', html);
    status = 404;
    await assert.rejects(() => verifyPage(base, '/journal/article', html), /Cover is not an HTTP 200 image/);
    status = 200;
    mime = 'text/html';
    body = html;
    await assert.rejects(() => verifyPage(base, '/journal/article', html), /Cover is not an HTTP 200 image/);
    mime = 'image/jpeg';
    body = png;
    await assert.rejects(() => verifyPage(base, '/journal/article', html), /content type does not match file signature/);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('sections must serve current settings, including when a preview has been reset', async () => {
  const original = expected.replaceAll('/journal/article', '/events');
  const template = original.replace('<title>Статья</title>',
    '<!--# block name="default_meta" --><title>Статья</title><!--# endblock --><!--# include virtual="/_site-head/events" stub="default_meta" -->');
  let tags = '<title>События</title>';
  let delivered = original.replace('<title>Статья</title>', tags);
  const server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.end(req.url === '/api/settings/head/events' ? tags : delivered);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const check = () => verifyPage(`http://127.0.0.1:${server.address().port}`, '/events', template);
  try {
    await check();
    tags = '';
    await assert.rejects(check, /wrong title/);
    delivered = original;
    await check();
    delivered = template;
    await assert.rejects(check, /nginx did not process/);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
