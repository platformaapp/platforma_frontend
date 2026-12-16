#!/usr/bin/env node
/** Check the HTML delivered over HTTP, without executing client JavaScript. */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { SEO_SECTIONS } = require('../lib/seo-routes');

function signals(html) {
  const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] || '';
  const result = { title: [...head.matchAll(/<title\b[^>]*>([\s\S]*?)<\/title>/gi)].map(m => m[1]) };
  for (const tag of head.matchAll(/<(?:meta|link)\b[^>]*>/gi)) {
    const attrs = Object.fromEntries([...tag[0].matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)].map(m => [m[1].toLowerCase(), m[2]]));
    const key = attrs.property || attrs.name || (attrs.rel === 'canonical' ? 'canonical' : '');
    if (['canonical', 'description', 'robots', 'og:title', 'og:description', 'og:image', 'og:url'].includes(key)) (result[key] ||= []).push(attrs.content ?? attrs.href);
  }
  return result;
}

function coverIssue(status, contentType, bytes) {
  const mime = (contentType || '').split(';', 1)[0].trim().toLowerCase();
  if (status !== 200 || !mime.startsWith('image/') || !bytes.length) return 'Cover is not an HTTP 200 image';

  const magic = bytes.subarray(0, 12).toString('hex');
  const signatures = {
    'image/jpeg': /^ffd8ff/,
    'image/png': /^89504e470d0a1a0a/,
    'image/gif': /^474946383[79]61/,
    'image/webp': /^52494646.{8}57454250/,
  };
  if (signatures[mime] && !signatures[mime].test(magic)) return `${mime} content type does not match file signature`;
}

function catalogLinks(html, prefix) {
  return new Set([...html.matchAll(/<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>/gi)]
    .map(match => match[1])
    .filter(href => href.startsWith(prefix) && href.length > prefix.length));
}

async function verifyPage(base, route, expected) {
  const url = new URL(route, base).href;
  const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20000) });
  assert.equal(response.status, 200, `${url}: expected HTTP 200 without redirects, got ${response.status}`);
  assert.match(response.headers.get('content-type') || '', /text\/html/i, `${url}: expected HTML`);
  const html = await response.text();
  const section = SEO_SECTIONS.find(item => item.path === route);
  if (section && expected.includes('<!--# block name="default_meta"')) {
    assert.ok(!html.includes('<!--# include virtual="/_site-head/'), `${url}: nginx did not process SEO includes`);
    const head = await fetch(new URL('/api/settings/head/' + section.page, base), { signal: AbortSignal.timeout(10000) });
    assert.equal(head.status, 200, 'Update backend before publishing page metadata');
    const tags = await head.text();
    if (tags) expected = expected.replace(/<!--# block name="default_meta" -->[\s\S]*?<!--# endblock -->/, () => tags);
  }
  const actual = signals(html), wanted = signals(expected);
  for (const key of ['title', 'canonical', 'og:title', 'og:description', 'og:url']) {
    assert.equal(wanted[key]?.length, 1, `${route}: generated HTML must have one ${key}`);
  }
  for (const [key, values] of Object.entries(wanted)) assert.deepEqual(actual[key], values, `${url}: wrong ${key}; check nginx routes and deployed directory`);
  if (route === '/events' || route === '/journal' || route === '/explore') {
    const prefix = route + '/';
    const links = catalogLinks(html, prefix);
    for (const href of catalogLinks(expected, prefix)) {
      assert.ok(links.has(href), `${url}: missing HTML link to ${href}`);
    }
  }
  if (route.startsWith('/events/') || route.startsWith('/explore/')) {
    const heading = /<main id="seo-content"[^>]*>\s*<h1>[\s\S]*?<\/h1>/;
    const expectedHeading = expected.match(heading)?.[0];
    assert.ok(expectedHeading && html.includes(expectedHeading), `${url}: missing generated page heading`);
  }
  if (section) assert.deepEqual(actual['og:image'], wanted['og:image'], `${url}: incorrect preview image`);
  const cover = actual['og:image']?.[0];
  if (cover) {
    const imageUrl = new URL(cover.replace(/&amp;/g, '&'), url);
    // The deployment owns this media route. External cover providers are checked by the audit.
    if (imageUrl.origin === new URL(url).origin && imageUrl.pathname.startsWith('/media/')) {
      const image = await fetch(imageUrl, { signal: AbortSignal.timeout(20000) });
      const mime = image.headers.get('content-type');
      const issue = coverIssue(image.status, mime, Buffer.from(await image.arrayBuffer()));
      assert.ok(!issue, `${imageUrl}: ${issue} (${image.status}, ${mime})`);
    }
  }
  return url;
}
async function main(out = 'dist', base = 'https://platformaapp.ru', mode) {
  const { pages: manifest, site } = JSON.parse(fs.readFileSync(path.join(out, '_seo-manifest.json'), 'utf8'));
  assert.ok(Array.isArray(manifest), 'Invalid SEO manifest');
  const catalogs = SEO_SECTIONS.map(({ path: route }) => {
    const page = manifest.find(entry => entry.path === route);
    assert.ok(page, `Missing catalog ${route} in SEO manifest`);
    return page;
  });
  const pages = [...catalogs, ...manifest.filter(page => page.path.startsWith('/explore/'))];
  if (mode !== '--mentors') {
    pages.push(...manifest.filter(page => page.path.startsWith('/events/')));
    if (mode !== '--events') pages.push(manifest.find(p => p.path.startsWith('/journal/') && !p.noindex && p.canonical === new URL(p.path, site).href));
  }
  for (const page of pages.filter(Boolean)) {
    const url = await verifyPage(base, page.path, fs.readFileSync(path.join(out, page.file), 'utf8'));
    console.log(`[public HTML] OK ${url}`);
  }
  if (mode === '--mentors') return;
  const missing = new URL(`/events/seo-check-missing-${require('node:crypto').randomUUID()}`, base);
  const response = await fetch(missing, { redirect: 'manual', signal: AbortSignal.timeout(20000) });
  assert.equal(response.status, 404, `${missing}: expected HTTP 404 for an unknown event`);
  if (mode === '--events') {
    // A generic Nginx 404 also passes the status check when only old static files work.
    assert.match(response.headers.get('cache-control') || '', /no-store/i, 'Nginx did not forward the new event URL to the backend');
    assert.ok((await response.text()).includes('Событие не найдено'), 'Unexpected response for a missing event');
  } else {
    await response.body?.cancel();
  }
  console.log(`[public HTML] OK HTTP 404 ${missing}`);
}
if (require.main === module) main(process.argv[2], process.argv[3], process.argv[4]).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { signals, coverIssue, verifyPage };
