#!/usr/bin/env node
/** Build crawlable HTML and a manifest for every canonical public page. */
const { publicMediaUrl } = require('../lib/public-media');
const fs = require('node:fs');
const path = require('node:path');
const { eventPath, mentorPath } = require('../lib/public-paths');
const { SEO_SECTIONS, PUBLIC_PAGES, isPrivatePath } = require('../lib/seo-routes');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plain = value => String(value || '').replace(/<[^>]*>/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/[#*_]/g, '').trim();
const json = value => JSON.stringify(value).replace(/</g, '\\u003c');
// The same supported links as the client formatter, emitted as real anchors
// so mentor biographies remain navigable without JavaScript.
function linkedText(value) {
  const text = String(value || '');
  const pattern = /\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>]+[^\s<>.,!?;:)])/gi;
  let result = '', previous = 0;
  for (const match of text.matchAll(pattern)) {
    result += esc(text.slice(previous, match.index)).replace(/\n/g, '<br>');
    const url = match[2] || match[3], label = match[1] || url;
    result += /^(https?:\/\/|mailto:|tel:|\/(?!\/))/i.test(url)
      ? `<a href="${esc(url)}">${esc(label)}</a>` : esc(label);
    previous = match.index + match[0].length;
  }
  return result + esc(text.slice(previous)).replace(/\n/g, '<br>');
}
const MANIFEST = '_seo-manifest.json';

async function collection(api, endpoint) {
  const found = new Map();
  for (let page = 1; page <= 1000; page++) {
    const response = await fetch(`${api}${endpoint}?page=${page}&per_page=100&limit=100&include_past=true`, { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error(`${endpoint}: HTTP ${response.status}`);
    const payload = await response.json();
    const items = Array.isArray(payload) ? payload : payload.items ?? payload.data;
    if (!Array.isArray(items)) throw new Error(`${endpoint}: invalid list response`);
    let added = 0;
    for (const item of items) {
      if (!item.id) throw new Error(`${endpoint}: item without an ID`);
      if (!found.has(item.id)) { found.set(item.id, item); added++; }
    }
    const pagination = payload.pagination ?? payload.meta;
    const total = pagination?.total;
    if (Array.isArray(payload) || pagination?.hasNext === false || (typeof total === 'number' && found.size >= total)) return [...found.values()];
    if (!items.length || !added) {
      if (pagination?.hasNext === true || (typeof total === 'number' && found.size < total)) throw new Error(`${endpoint}: pagination stopped before all items were fetched`);
      return [...found.values()];
    }
    if (pagination?.hasNext !== true && typeof total !== 'number' && items.length < 100) return [...found.values()];
  }
  throw new Error(`${endpoint}: exceeded 1000 pages; refusing to publish an incomplete index`);
}

function metadata(html, { title, description, canonical, image, ogTitle, ogDescription, ogImage, schema, noindex, nofollow, section }) {
  html = html.replace(/<!--# block name="default_meta" -->[\s\S]*?<!--# endblock --><!--# include virtual="\/_site-head\/[^"]+" stub="default_meta" -->/g, '')
    .replace(/<title[^>]*>[\s\S]*?<\/title>/gi, '')
    .replace(/<meta\b[^>]*(?:name=["'](?:description|robots|twitter:[^"']*)["']|property=["']og:[^"']*["'])[^>]*>/gi, '')
    .replace(/<link\b[^>]*rel=["']canonical["'][^>]*>/gi, '')
    .replace(/<meta\b[^>]*\bcharset\s*=[^>]*>/gi, '');
  const robots = `${noindex ? 'noindex' : 'index'},${nofollow ? 'nofollow' : 'follow'}`;
  const socialTitle = esc(ogTitle || title);
  const socialDescription = esc(ogDescription || description.slice(0, 160));
  const cover = ogImage || image;
  const editable = [
    `<title>${esc(title)}</title>`,
    `<meta name="description" content="${esc(description.slice(0, 160))}">`,
    `<meta property="og:title" content="${socialTitle}">`,
    `<meta property="og:description" content="${socialDescription}">`,
    `<meta name="twitter:card" content="${cover ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${socialTitle}">`,
    `<meta name="twitter:description" content="${socialDescription}">`,
    cover ? `<meta property="og:image" content="${esc(cover)}"><meta name="twitter:image" content="${esc(cover)}">` : '',
  ].join('');
  // Nginx substitutes the saved tags. An empty response or offline API uses this static block.
  const tags = section
    ? `<!--# block name="default_meta" -->${editable}<!--# endblock --><!--# include virtual="/_site-head/${section.page}" stub="default_meta" -->`
    : editable;
  const head = [
    tags,
    `<link rel="canonical" href="${esc(canonical)}">`,
    `<meta name="robots" content="${robots}">`,
    '<meta property="og:site_name" content="p(34)">',
    `<meta property="og:url" content="${esc(canonical)}">`,
    `<meta property="og:type" content="${schema?.['@type'] === 'Article' ? 'article' : schema?.['@type'] === 'Person' ? 'profile' : 'website'}">`,
    schema ? `<script type="application/ld+json">${json({ '@context': 'https://schema.org', ...schema, url: canonical })}</script>` : '',
  ].join('');
  // Keep UTF-8 and preview metadata ahead of Expo's large inline stylesheet.
  // A callback also keeps literal dollar signs in editorial text intact.
  return html.replace(/<head\b[^>]*>/i, opening => opening + '<meta charset="utf-8">' + head.replace(/<(title|meta|link|script)\b/g, '<$1 data-rh="true"'));
}

function fallback(html, { heading, description, image, imageAlt, body, bodyHasDescription, route }) {
  html = html.replace(/<style\b[^>]*id=["']seo-boot-style["'][^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*id=["']seo-boot["'][^>]*>[\s\S]*?<\/script>/gi, '');
  html = html.replace(/<main id="seo-content"[^>]*>[\s\S]*?<\/main>/g, '').replace(/<script id="seo-fallback-cleanup"[^>]*>[\s\S]*?<\/script>/g, '');
  const content = `<main id="seo-content" style="position:fixed;inset:0;overflow:auto;background:white;z-index:1;padding:32px;font:18px/1.5 sans-serif"><h1>${esc(heading)}</h1>${image ? `<img src="${esc(image)}" alt="${esc(imageAlt || heading)}" style="max-width:339px;width:100%">` : ''}${bodyHasDescription ? '' : `<p>${esc(description).replace(/\n/g, '<br>')}</p>`}${body}</main>`;
  const script = `<script id="seo-fallback-cleanup">(function(){function ready(){var root=document.getElementById('root'),fallback=document.getElementById('seo-content');if(root&&fallback){var text=root.textContent.replace(/\\s+/g,' ').trim();var heading=${json(heading)}.replace(/\\s+/g,' ').trim();if(location.pathname.replace(/\\/$/,'')!==${json(route === '/' ? '' : route)}||(text.includes(heading)&&!/Failed to fetch|Не удалось|Ошибка загрузки/i.test(text)&&!root.querySelector('[role="progressbar"]'))){fallback.remove();observer.disconnect();}}}var observer=new MutationObserver(ready);observer.observe(document.documentElement,{childList:true,subtree:true});ready();})();</script>`;
  // The interactive app waits for fonts; its SEO fallback must not bypass that gate.
  // A blocked analytics script must never uncover the plain HTML while Expo loads.
  const bootstrap = `<style id="seo-boot-style">html[data-platforma-js] #seo-content{display:none}</style><script id="seo-boot">document.documentElement.setAttribute('data-platforma-js','');window.addEventListener('error',function(e){var target=e.target;if(target&&target.tagName==='SCRIPT'&&(target.getAttribute('src')||'').startsWith('/_expo/'))document.documentElement.removeAttribute('data-platforma-js');},true);</script>`;
  html = html.replace(/<head\b[^>]*>/i, opening => opening + bootstrap);
  return html.replace(/(<body[^>]*>)/, '$1' + content).replace('</body>', script + '</body>');
}
function pageLinks(items, route, title) {
  return `<ul>${items.map(item => `<li><a href="${esc(route(item))}">${esc(title(item))}</a></li>`).join('')}</ul>`;
}

async function generatePublicPages(out = 'dist') {
  const api = (process.env.EXPO_PUBLIC_API_BASE || 'https://platformaapp.ru').replace(/\/+$/, '');
  const site = (process.env.SITE_BASE_URL || 'https://platformaapp.ru').replace(/\/+$/, '');
  const [articles, events, mentors] = await Promise.all([
    collection(api, '/api/articles'), collection(api, '/api/events/feed'), collection(api, '/api/users/tutors'),
  ]);
  for (const article of articles) {
    if (!article.slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(article.slug)) throw new Error(`Article ${article.id}: missing or invalid slug`);
  }
  const articlePath = article => `/journal/${article.slug}`;
  const byId = new Map(mentors.map(m => [m.id, m]));
  const name = mentor => mentor.fullName || mentor.full_name || mentor.name || 'Наставник';
  const navigation = `<nav aria-label="Разделы сайта">${PUBLIC_PAGES.map(page => `<a href="${page.path}">${esc(page.heading)}</a>`).join(' · ')}</nav>`;
  const manifest = [];
  const redirects = [];
  const apacheRedirects = [];
  const nginxRedirects = new Map();
  const templates = new Map();
  function template(file) {
    if (!templates.has(file)) templates.set(file, fs.readFileSync(path.join(out, file), 'utf8'));
    return templates.get(file);
  }
  // Capture templates before root/list pages are overwritten.
  for (const page of PUBLIC_PAGES) template(page.template);
  for (const file of ['events/[id].html', 'explore/[id].html', 'journal/[slug].html']) template(file);

  function write(route, file, options) {
    const canonical = options.canonical || site + route;
    const image = options.image ? new URL(options.image, site).href : undefined;
    const ogImage = publicMediaUrl(options.ogImage || options.image, site, { articlePreview: file === 'journal/[slug].html' || file === 'events/[id].html' });
    const section = SEO_SECTIONS.find(item => item.path === route);
    let html = metadata(template(file), { ...options, canonical, image, ogImage, section });
    if (route === '/explore') {
      // Fetch the first local portraits while Expo loads the catalog and its fonts.
      const portraits = mentors.slice(0, 2).map(m => m.avatarUrl || m.avatar_url).filter(Boolean);
      const links = portraits.map(src => new URL(src, site))
        .filter(url => url.origin === new URL(site).origin && url.pathname.startsWith('/api/uploads/'))
        .map(url => `<link rel="preload" as="image" href="${esc(url.href)}">`).join('');
      html = html.replace('</head>', () => links + '</head>');
    }
    if (options.body !== undefined) html = fallback(html, { ...options, image, route, body: navigation + options.body });
    const outputFile = route === '/' ? 'index.html' : route.slice(1) + '/index.html';
    const target = path.join(out, outputFile);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, html);
    if (route !== '/') fs.writeFileSync(path.join(out, route.slice(1) + '.html'), html);
    manifest.push({ path: route, canonical, noindex: !!options.noindex, lastmod: options.lastmod, file: outputFile });
    redirects.push(`${route} ${route === '/' ? '/index.html' : route + '/index.html'} 200`);
  }
  function alias(from, to) {
    if (from !== to) nginxRedirects.set(from, to);
    redirects.unshift(`${from} ${to} 301`);
    apacheRedirects.push(`RewriteRule ^${from.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/?$ ${to} [R=301,L]`);
  }
  for (const page of PUBLIC_PAGES) {
    let body;
    if (page.path === '/events') body = pageLinks(events, eventPath, e => e.title);
    if (page.path === '/explore') body = pageLinks(mentors, mentorPath, name);
    if (page.path === '/journal') body = pageLinks(articles.filter(a => !a.noindex), articlePath, a => a.title);
    if (page.path === '/') body = '<h2>События</h2>' + pageLinks(events, eventPath, e => e.title) + '<h2>Наставники</h2>' + pageLinks(mentors, mentorPath, name) + '<h2>Журнал</h2>' + pageLinks(articles.filter(a => !a.noindex), articlePath, a => a.title);
    write(page.path, page.template, { ...page, body });
  }
  for (const a of articles) {
    const author = byId.get(a.author?.id) || a.author;
    write(articlePath(a), 'journal/[slug].html', {
      title: a.seo_title || a.title, heading: a.h1 || a.title, description: plain(a.meta_description || a.excerpt || a.content) || a.title, image: a.cover_url, imageAlt: a.cover_alt,
      ogTitle: a.og_title, ogDescription: a.og_description,
      canonical: a.canonical_url || undefined, noindex: a.noindex, nofollow: a.nofollow, lastmod: a.updated_at,
      body: `<article>${author ? `<p>Автор: <a href="${esc(mentorPath(author))}">${esc(name(author))}</a></p>` : ''}<p>${esc(plain(a.content)).replace(/\n/g, '<br>')}</p></article>`,
      schema: { '@type': 'Article', headline: a.h1 || a.title, description: plain(a.excerpt || a.content).slice(0, 300), ...(a.published_at ? { datePublished: a.published_at } : {}), ...(a.updated_at ? { dateModified: a.updated_at } : {}), ...(author ? { author: { '@type': 'Person', name: name(author), url: site + mentorPath(author) } } : {}) },
    });
  }
  for (const e of events) {
    const route = eventPath(e), date = e.datetimeStart || e.datetime_start, mentor = byId.get(e.mentor?.id) || e.mentor;
    write(route, 'events/[id].html', {
      title: e.meta_title || e.title, heading: e.title, description: plain(e.meta_description || e.description) || e.title,
      image: e.coverUrl || e.cover_url, imageAlt: e.cover_alt,
      ogTitle: e.og_title, ogDescription: e.og_description, ogImage: e.og_image,
      canonical: e.canonical_url || undefined, noindex: e.noindex, nofollow: e.nofollow, lastmod: e.updated_at,
      body: `${date ? `<p><time datetime="${esc(date)}">${esc(date)}</time></p>` : ''}${mentor ? `<p>Наставник: <a href="${esc(mentorPath(mentor))}">${esc(name(mentor))}</a>${mentor.bio ? ` — ${esc(plain(mentor.bio))}` : ''}</p>` : ''}<p>${esc(plain(e.description))}</p>${e.tags?.length ? `<nav>${e.tags.map(tag => `<a href="/events?tag=${encodeURIComponent(tag)}">#${esc(tag)}</a>`).join(' ')}</nav>` : ''}`,
      schema: { '@type': 'Event', name: e.title, description: plain(e.description), ...(date ? { startDate: date } : {}), ...(e.published_at ? { datePublished: e.published_at } : {}), ...(e.updated_at ? { dateModified: e.updated_at } : {}), eventAttendanceMode: 'https://schema.org/OnlineEventAttendanceMode', location: { '@type': 'VirtualLocation', url: site + route }, ...(mentor ? { organizer: { '@type': 'Person', name: name(mentor), description: mentor.bio, url: site + mentorPath(mentor) } } : {}) },
    });
    alias(`/events/${e.id}`, route);
    const legacy = eventPath({ id: e.id, title: e.title });
    if (legacy !== route && legacy !== `/events/${e.id}`) alias(legacy, route);
    for (const previous of e.slug_aliases || []) if (`/events/${previous}` !== route) alias(`/events/${previous}`, route);
  }
  for (const m of mentors) {
    const route = mentorPath(m), related = events.filter(e => e.mentor?.id === m.id);
    const authored = articles.filter(a => a.author?.id === m.id && !a.noindex);
    const bio = m.bio || m.shortBio || m.short_bio || m.specialization || '';
    write(route, 'explore/[id].html', {
      title: name(m), heading: name(m), description: plain(bio) || name(m), image: m.avatarUrl || m.avatar_url,
      schema: { '@type': 'Person', name: name(m), description: plain(bio), ...(authored.length ? { subjectOf: authored.map(a => ({ '@type': 'Article', headline: a.title, url: site + articlePath(a) })) } : {}) },
      bodyHasDescription: true,
      body: `<p>${linkedText(bio)}</p>`
        + (related.length ? '<h2>События наставника</h2>' + pageLinks(related, eventPath, e => e.title) : '')
        + (authored.length ? '<h2>О чём пишет</h2>' + pageLinks(authored, articlePath, a => a.title) : '')
        + (m.tags?.length ? '<nav>' + m.tags.map(tag => `<a href="/explore?tag=${encodeURIComponent(tag)}">#${esc(tag)}</a>`).join(' ') + '</nav>' : ''),
    });
    alias(`/explore/${m.id}`, route);
    const old = mentorPath({ ...m, mentorSlug: undefined });
    if (old !== route && old !== `/explore/${m.id}`) alias(old, route);
  }
  // Private screens and unresolved route templates must never become search results.
  function protect(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (!['_expo', 'assets'].includes(entry.name)) protect(file); continue; }
      if (!entry.name.endsWith('.html')) continue;
      const route = '/' + path.relative(out, file).replace(/\\/g, '/').replace(/(?:\/index)?\.html$/, '');
      if (isPrivatePath(route) || entry.name === '+not-found.html') {
        const html = fs.readFileSync(file, 'utf8').replace(/<meta\b[^>]*name=["']robots["'][^>]*>/gi, '');
        fs.writeFileSync(file, html.replace('</head>', '<meta data-rh="true" name="robots" content="noindex,nofollow"></head>'));
      }
    }
  }
  protect(out);
  // Keep the existing include filename so already deployed Docker nginx servers
  // can also redirect old /explore/name-UUID pages left behind by incremental copies.
  const detailRoutes = new Set(manifest.filter(page => /^\/(events|explore)\//.test(page.path)).map(page => page.path));
  const nginxRoutes = [`location ^~ /_site-head/ {
    internal;
    proxy_pass http://platforma_backend:3000/api/settings/head/;
    proxy_set_header Accept-Encoding "";
    proxy_set_header If-None-Match "";
    proxy_set_header If-Modified-Since "";
    proxy_set_header Cookie "";
    proxy_set_header Authorization "";
    proxy_connect_timeout 2s;
    proxy_read_timeout 3s;
    proxy_intercept_errors on;
    error_page 400 401 403 404 429 500 502 503 504 = @default_meta;
  }
  location @default_meta { return 200 ""; }`];
  for (const { path: route } of SEO_SECTIONS) {
    const file = route === '/' ? '/index.html' : route + '.html';
    nginxRoutes.push(`location = ${route} {
      ssi on;
      etag off;
      if_modified_since off;
      add_header Cache-Control "no-store";
      try_files ${file} =404;
    }`);
    if (route !== '/' && route !== '/events') {
      nginxRoutes.push(`location = ${route}/ { return 301 ${route}$is_args$args; }`);
    }
  }
  // Every event, including former slugs, must resolve against the live database.
  for (const route of detailRoutes) {
    if (route.startsWith('/events/')) continue;
    if (!/^\/(events|explore)\/[a-z0-9-]+$/i.test(route)) throw new Error(`Invalid nginx route: ${route}`);
    nginxRoutes.push(`location = ${route} { try_files $uri.html =404; }`);
    nginxRoutes.push(`location = ${route}/ { return 301 ${route}$is_args$args; }`);
  }
  for (const [from, to] of nginxRedirects) {
    if (from.startsWith('/events/') || detailRoutes.has(from)) continue;
    if (!/^\/(events|explore)\/[a-z0-9-]+$/i.test(from) || !detailRoutes.has(to)) {
      throw new Error(`Invalid nginx redirect: ${from} -> ${to}`);
    }
    nginxRoutes.push(`location = ${from} { return 301 ${to}$is_args$args; }`);
    nginxRoutes.push(`location = ${from}/ { return 301 ${to}$is_args$args; }`);
  }
  // A mentor may have changed their name since an older sitemap was published.
  for (const mentor of mentors) {
    if (!mentor.mentorSlug || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(mentor.id)) continue;
    const route = mentorPath(mentor);
    if (!route.endsWith(mentor.id)) {
      nginxRoutes.push(`location ~ ^/explore/[a-z0-9-]+-${mentor.id}/?$ { return 301 ${route}$is_args$args; }`);
    }
  }
  fs.writeFileSync(path.join(out, '_seo-events.conf'), nginxRoutes.join('\n') + '\n');
  fs.writeFileSync(path.join(out, '_redirects'), '/sitemap.xml /sitemap.xml 200\n/robots.txt /robots.txt 200\n' + redirects.join('\n') + '\n/* /index.html 200\n');
  const htaccess = path.join(out, '.htaccess');
  if (fs.existsSync(htaccess)) {
    const rules = fs.readFileSync(htaccess, 'utf8').replace(/\n# BEGIN SEO REDIRECTS[\s\S]*?# END SEO REDIRECTS\n?/g, '');
    fs.writeFileSync(htaccess, rules.replace('RewriteEngine On', 'RewriteEngine On\n# BEGIN SEO REDIRECTS\n' + apacheRedirects.join('\n') + '\n# END SEO REDIRECTS\n'));
  }
  // Manual SEO refreshes must also publish current crawler access rules.
  fs.copyFileSync(path.join(__dirname, '../public/robots.txt'), path.join(out, 'robots.txt'));
  fs.writeFileSync(path.join(out, MANIFEST), JSON.stringify({ site, pages: manifest }, null, 2));
  console.log(`Generated SEO HTML: ${PUBLIC_PAGES.length} public pages, ${articles.length} articles, ${events.length} events, ${mentors.length} mentors`);
  return { site, pages: manifest };
}
if (require.main === module) generatePublicPages(process.argv[2] || 'dist').catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { generatePublicPages, collection, MANIFEST };
