const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { eventPath, mentorPath, publicId } = require('../lib/public-paths');
const { PUBLIC_PAGES, SEO_SECTIONS } = require('../lib/seo-routes');
const { collection } = require('./generate-public-pages');
const mentor = { id: '22222222-2222-4222-8222-222222222222', name: 'Анна Иванова', avatarUrl: '/api/uploads/anna.jpg', bio: 'Биография наставника' };
const event = { id: '11111111-1111-4111-8111-111111111111', title: 'Разговор об искусстве', description: 'Описание <script>alert(1)</script>', datetimeStart: '2026-12-01T12:00:00Z', mentor };
const articles = [
  { id: 'article-1', slug: 'iskusstvo', title: 'Искусство и город', content: 'Полный текст статьи о городе', author: mentor, seo_title: 'Искусство — авторская статья', og_title: 'Превью конкретной статьи', og_description: 'Описание для мессенджера', cover_url: '/api/uploads/article-cover.jpg', updated_at: '2026-11-01T12:00:00Z' },
  { id: 'article-2', slug: 'hidden', title: 'Не индексировать', content: 'Текст', noindex: true },
  { id: 'article-3', slug: 'duplicate', title: 'Копия', content: 'Текст', canonical_url: 'https://other.example/original' },
];
const template = '<html><head><meta charset="utf-8"><style>' + '/* styles */'.repeat(5000) + '</style><title>Generic</title><meta name="description" content="Generic"><meta name="google-site-verification" content="keep-me"></head><body><div id="root"></div></body></html>';
function fixture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'platforma-seo-'));
  for (const file of [...PUBLIC_PAGES.map(page => page.template), 'events/[id].html', 'explore/[id].html', 'journal/[slug].html', 'login.html', 'profile/index.html']) {
    fs.mkdirSync(path.dirname(path.join(tmp, file)), { recursive: true });
    fs.writeFileSync(path.join(tmp, file), template);
  }
  fs.writeFileSync(path.join(tmp, '.htaccess'), 'RewriteEngine On\n');
  return tmp;
}
async function run(script, out, api, ...args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [script, out, ...(script.endsWith('verify-public-pages.js') ? [api, ...args] : [])], { env: { ...process.env, EXPO_PUBLIC_API_BASE: api, SITE_BASE_URL: 'https://example.test' }, stdio: 'pipe' });
    let output = '';
    child.stdout.on('data', data => { output += data; }); child.stderr.on('data', data => { output += data; });
    child.on('error', reject); child.on('exit', code => resolve({ code, output }));
  });
}
async function serve(handler) {
  const server = http.createServer(handler);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}` };
}

test('readable public paths retain UUID identity and support old URLs', () => {
  assert.match(eventPath(event), /^\/events\/razgovor-ob-iskusstve-/);
  assert.equal(publicId(eventPath(event).split('/').pop()), event.id);
  assert.equal(publicId(event.id), event.id);
  assert.equal(mentorPath({ ...mentor, mentorSlug: 'anna-ivanova' }), '/explore/anna-ivanova');
  assert.equal(publicId('anna-ivanova-' + mentor.id), mentor.id);
  assert.match(mentorPath(mentor), /^\/explore\/anna-ivanova-/);
});

test('public catalogs, articles, events and mentors have HTML and a complete canonical sitemap without JavaScript', async () => {
  const tmp = fixture();
  const { server, url } = await serve((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url.startsWith('/api/articles') ? { data: articles, pagination: { total: articles.length } } : req.url.startsWith('/api/events') ? { items: [event], pagination: { hasNext: false } } : [mentor]));
  });
  try {
    const generated = await run('scripts/generate-public-pages.js', tmp, url);
    assert.equal(generated.code, 0, generated.output);
    const sitemap = await run('scripts/generate-sitemap.js', tmp, url);
    assert.equal(sitemap.code, 0, sitemap.output);
    const robots = fs.readFileSync(path.join(tmp, 'robots.txt'), 'utf8');
    assert.match(robots, /^Allow: \/api\/uploads\/$/m);
    assert.match(robots, /^Disallow: \/api\/$/m);
    assert.equal(robots, fs.readFileSync(path.join(__dirname, '../public/robots.txt'), 'utf8'));
    const xml = fs.readFileSync(path.join(tmp, 'sitemap.xml'), 'utf8');
    for (const page of PUBLIC_PAGES) {
      assert.ok(xml.includes(`<loc>https://example.test${page.path}</loc>`), page.path);
      assert.ok(fs.readFileSync(path.join(tmp, page.template), 'utf8').includes(`<title data-rh="true">${page.title}</title>`));
    }
    const html = fs.readFileSync(path.join(tmp, eventPath(event), 'index.html'), 'utf8');
    assert.match(html, /<h1>Разговор об искусстве<\/h1>/);
    assert.ok(html.includes(`rel="canonical" href="https://example.test${eventPath(event)}"`));
    assert.match(html, /"@type":"Event"/);
    assert.ok(html.includes(`href="${mentorPath(mentor)}"`));
    assert.ok(!html.includes('<script>alert(1)</script>'));
    const article = fs.readFileSync(path.join(tmp, 'journal/iskusstvo/index.html'), 'utf8');
    assert.match(article, /property="og:title" content="Превью конкретной статьи"/);
    assert.match(article, /property="og:description" content="Описание для мессенджера"/);
    assert.match(article, /property="og:image" content="https:\/\/example.test\/media\/preview\/article-cover.jpg\/cover.jpg"/);
    assert.equal((article.match(/property="og:title"/g) || []).length, 1);
    assert.ok(article.indexOf('property="og:image"') < article.indexOf('<style>'));
    assert.ok(Buffer.byteLength(article.slice(0, article.indexOf('property="og:image"'))) < 4096);
    assert.equal((article.match(/charset="utf-8"/g) || []).length, 1);
    assert.ok(article.indexOf('id="seo-boot"') < article.indexOf('id="seo-content"'));
    assert.ok(article.includes('html[data-platforma-js] #seo-content{display:none}'));
    assert.match(article, /Полный текст статьи о городе/); assert.match(article, /"@type":"Article"/);
    assert.match(article, /<title[^>]*>Искусство — авторская статья<\/title>/);
    const explore = fs.readFileSync(path.join(tmp, 'explore.html'), 'utf8');
    assert.ok(explore.includes('<link rel="preload" as="image" href="https://example.test/api/uploads/anna.jpg">'));
    const documentElement = { setAttribute() {}, removeAttribute() { this.visible = true; } };
    let onError;
    require('node:vm').runInNewContext(explore.match(/<script id="seo-boot">(.+?)<\/script>/)[1], {
      document: { documentElement }, window: { addEventListener(_, handler) { onError = handler; } },
    });
    const fail = src => onError({ target: { tagName: 'SCRIPT', getAttribute: () => src } });
    fail('https://mc.yandex.ru/metrika/tag.js');
    assert.ok(!documentElement.visible);
    fail('/_expo/static/js/web/entry-123.js');
    assert.ok(documentElement.visible);
    const routes = fs.readFileSync(path.join(tmp, '_seo-events.conf'), 'utf8');
    assert.ok(routes.includes('proxy_pass http://platforma_backend:3000/api/settings/head/;'));
    assert.equal(routes.match(/ssi on;/g).length, 5);
    for (const { page, path: route } of SEO_SECTIONS) {
      const section = fs.readFileSync(path.join(tmp, route === '/' ? 'index.html' : route + '.html'), 'utf8');
      assert.ok(routes.includes(`location = ${route} {`));
      assert.ok(section.includes(`<!--# include virtual="/_site-head/${page}" stub="default_meta" -->`));
      assert.equal(section.match(/property="og:title"/g).length, 1);
    }
    assert.ok(!article.includes('/_site-head/'));
    assert.ok(!html.includes('/_site-head/'));
    // Production routing must return generated metadata, without running JS.
    let liveEvents = false;
    const { server: published, url: publishedUrl } = await serve((req, res) => {
      if (req.url.startsWith('/api/settings/head/')) return res.end('');
      const file = req.url === '/' ? path.join(tmp, 'index.html') : path.join(tmp, req.url.replace(/^\//, '') + '.html');
      if (!fs.existsSync(file)) {
        res.statusCode = 404;
        if (liveEvents && req.url.startsWith('/events/')) {
          res.setHeader('Cache-Control', 'no-store');
          res.end('<h1>Событие не найдено</h1>');
        } else res.end();
        return;
      }
      res.setHeader('Content-Type', 'text/html');
      res.end(fs.readFileSync(file, 'utf8').replace(/<!--#.*?-->/g, ''));
    });
    try {
      const verified = await run('scripts/verify-public-pages.js', tmp, publishedUrl);
      // A local delivery host must still serve the production canonical metadata.
      assert.equal(verified.code, 0, verified.output);
      assert.match(verified.output, /public HTML/);
      const verifyEvents = () => run('scripts/verify-public-pages.js', tmp, publishedUrl, '--events');
      const stale = await verifyEvents();
      assert.notEqual(stale.code, 0);
      assert.match(stale.output, /Nginx did not forward/);
      liveEvents = true;
      const live = await verifyEvents();
      assert.equal(live.code, 0, live.output);
    } finally { published.close(); }
    const catalog = fs.readFileSync(path.join(tmp, 'journal/index.html'), 'utf8');
    assert.match(catalog, /href="\/journal\/iskusstvo"/);
    assert.ok(xml.includes('/journal/iskusstvo</loc>'));
    assert.ok(!xml.includes('/journal/hidden')); assert.ok(!xml.includes('/journal/duplicate'));
    assert.match(fs.readFileSync(path.join(tmp, 'journal/hidden/index.html'), 'utf8'), /content="noindex,follow"/);
    assert.match(fs.readFileSync(path.join(tmp, 'login.html'), 'utf8'), /content="noindex,nofollow"/);
    assert.match(fs.readFileSync(path.join(tmp, 'profile/index.html'), 'utf8'), /content="noindex,nofollow"/);
    assert.match(fs.readFileSync(path.join(tmp, 'events/[id].html'), 'utf8'), /content="noindex,nofollow"/);
    assert.match(fs.readFileSync(path.join(tmp, 'index.html'), 'utf8'), /google-site-verification/);
    assert.match(fs.readFileSync(path.join(tmp, '_redirects'), 'utf8'), / 301/);
    assert.match(fs.readFileSync(path.join(tmp, '.htaccess'), 'utf8'), /R=301/);
    assert.equal((xml.match(/<loc>/g) || []).length, PUBLIC_PAGES.length + 3);
  } finally { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('a failing API cannot silently replace a complete sitemap with a partial one', async () => {
  const tmp = fixture(); fs.writeFileSync(path.join(tmp, 'sitemap.xml'), 'existing sitemap');
  const { server, url } = await serve((_req, res) => { res.statusCode = 503; res.end('Unavailable'); });
  try {
    const result = await run('scripts/generate-sitemap.js', tmp, url);
    assert.notEqual(result.code, 0);
    assert.equal(fs.readFileSync(path.join(tmp, 'sitemap.xml'), 'utf8'), 'existing sitemap');
  } finally { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('pagination follows the reported total even if the API caps page size below 100', async () => {
  const { server, url } = await serve((req, res) => {
    const page = Number(new URL(req.url, 'http://local').searchParams.get('page'));
    const items = Array.from({ length: page < 3 ? 30 : 1 }, (_, i) => ({ id: String((page - 1) * 30 + i) }));
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ items, pagination: { total: 61 } }));
  });
  try { assert.equal((await collection(url, '/api/items')).length, 61); } finally { server.close(); }
});

test('event SEO overrides survive static export, old URLs redirect and index flags govern sitemap', async () => {
  const tmp = fixture();
  const custom = { ...event, slug: 'kino-i-gorod', slug_aliases: ['old-kino'], meta_title: 'Название для поиска', meta_description: 'Описание для поиска', og_title: 'Для Telegram', og_description: 'Описание для Telegram', og_image: 'https://example.test/og.png', coverUrl: 'https://example.test/cover.png', cover_alt: 'Наставник у окна', published_at: '2026-11-21T10:00:00Z', updated_at: '2026-11-21T11:00:00Z', nofollow: true, mentor: { ...mentor, bio: 'Мини-био наставника' }, tags: ['кино'] };
  const excluded = [{ ...custom, id: 'hidden-event', slug: 'hidden-event', noindex: true, slug_aliases: [] }, { ...custom, id: 'duplicate-event', slug: 'duplicate-event', canonical_url: 'https://example.test/events/kino-i-gorod', slug_aliases: [] }];
  const { server, url } = await serve((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url.startsWith('/api/events') ? { items: [custom, ...excluded], pagination: { hasNext: false } } : []));
  });
  try {
    assert.equal(eventPath(custom), '/events/kino-i-gorod');
    let result = await run('scripts/generate-public-pages.js', tmp, url); assert.equal(result.code, 0, result.output);
    result = await run('scripts/generate-sitemap.js', tmp, url); assert.equal(result.code, 0, result.output);
    const html = fs.readFileSync(path.join(tmp, 'events/kino-i-gorod/index.html'), 'utf8');
    const nginx = fs.readFileSync(path.join(tmp, '_seo-events.conf'), 'utf8');
    assert.ok(!nginx.includes('location = /events/kino-i-gorod '));
    assert.ok(!nginx.includes('location = /events/old-kino '));
    const config = fs.readFileSync(path.join(__dirname, '../deploy/nginx.conf'), 'utf8');
    assert.ok(config.includes('proxy_pass http://platforma_backend:3000/api/seo/events/;'));
    assert.ok(config.includes('alias /usr/share/nginx/html/events/[id].html;'));
    for (const part of ['Название для поиска', '<h1>Разговор об искусстве</h1>', 'name="description" content="Описание для поиска"', 'property="og:title" content="Для Telegram"', 'property="og:description" content="Описание для Telegram"', 'property="og:image" content="https://example.test/og.png"', 'alt="Наставник у окна"', 'Мини-био наставника', 'content="index,nofollow"', '"datePublished":"2026-11-21T10:00:00Z"', '"dateModified":"2026-11-21T11:00:00Z"', '/events?tag=', '#кино']) assert.ok(html.includes(part), part);
    const redirects = fs.readFileSync(path.join(tmp, '_redirects'), 'utf8');
    for (const old of [`/events/${event.id}`, eventPath(event), '/events/old-kino']) assert.ok(redirects.includes(`${old} /events/kino-i-gorod 301`));
    const robots = fs.readFileSync(path.join(tmp, 'robots.txt'), 'utf8');
    assert.match(robots, /^Allow: \/api\/uploads\/$/m);
    assert.match(robots, /^Disallow: \/api\/$/m);
    assert.equal(robots, fs.readFileSync(path.join(__dirname, '../public/robots.txt'), 'utf8'));
    const xml = fs.readFileSync(path.join(tmp, 'sitemap.xml'), 'utf8');
    assert.ok(xml.includes('/events/kino-i-gorod</loc>')); assert.ok(!xml.includes('/events/hidden-event</loc>')); assert.ok(!xml.includes('/events/duplicate-event</loc>'));
  } finally { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('mentor pages expose biography links, events and authored articles without JavaScript', async () => {
  const tmp = fixture();
  const tutor = { ...mentor, mentorSlug: 'anna-ivanova', bio: 'Читайте [мой сайт](https://example.test/mentor) и https://example.test/portfolio. [опасно](javascript:alert)', tags: ['кино'] };
  const { server, url } = await serve((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url.startsWith('/api/articles') ? { data: articles, pagination: { total: articles.length } } : req.url.startsWith('/api/events') ? { items: [event], pagination: { hasNext: false } } : [tutor]));
  });
  try {
    const result = await run('scripts/generate-public-pages.js', tmp, url);
    assert.equal(result.code, 0, result.output);
    const sitemap = await run('scripts/generate-sitemap.js', tmp, url);
    assert.equal(sitemap.code, 0, sitemap.output);
    const xml = fs.readFileSync(path.join(tmp, 'sitemap.xml'), 'utf8');
    assert.ok(xml.includes('/explore/anna-ivanova</loc>'));
    assert.ok(!xml.includes(mentor.id));
    const nginx = fs.readFileSync(path.join(tmp, '_seo-events.conf'), 'utf8');
    assert.ok(nginx.includes(`location ~ ^/explore/[a-z0-9-]+-${mentor.id}/?$ { return 301 /explore/anna-ivanova$is_args$args; }`));
    for (const old of [mentorPath(mentor), '/explore/' + mentor.id]) {
      assert.ok(nginx.includes(`location = ${old} { return 301 /explore/anna-ivanova$is_args$args; }`));
    }
    const html = fs.readFileSync(path.join(tmp, mentorPath(tutor), 'index.html'), 'utf8');
    for (const expected of ['href="https://example.test/mentor"', 'href="https://example.test/portfolio"', `href="${eventPath(event)}"`, 'href="/journal/iskusstvo"', 'О чём пишет', '"@type":"Person"', '/explore?tag=', 'content="index,follow"']) assert.ok(html.includes(expected), expected);
    assert.ok(!html.includes('href="javascript:'));
    assert.ok(html.includes(`rel="canonical" href="https://example.test${mentorPath(tutor)}"`));
  } finally { server.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Nginx upgrade replaces the old events 404 once, preserving unrelated rules', () => {
  const { execFileSync } = require('node:child_process');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'event-routes-'));
  const file = path.join(tmp, 'nginx.conf');
  const script = path.join(__dirname, '../deploy/event-routes.py');
  const patch = () => execFileSync('python3', [script, file], { encoding: 'utf8', stdio: 'pipe' });
  try {
    const old = `server {
  location ^~ /events/ { return 404; }
  location /custom { return 204; }
}
server {
  listen 8080;
  location = /article-template { default_type text/html; }
}`;
    fs.writeFileSync(file, old);
    const migrated = patch();
    assert.ok(migrated.includes('public, max-age=31536000, immutable'));
    assert.ok(migrated.includes('location /custom { return 204; }'));
    assert.ok(migrated.includes('proxy_pass http://platforma_backend:3000/api/seo/events/;'));
    assert.ok(migrated.indexOf('location = /event-template') > migrated.indexOf('listen 8080;'));
    fs.writeFileSync(file, migrated);
    assert.equal(patch(), migrated);
    fs.writeFileSync(file, old.replace('return 404;', 'return 403;'));
    assert.throws(patch);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
