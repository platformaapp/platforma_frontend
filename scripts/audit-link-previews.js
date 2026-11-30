#!/usr/bin/env node
/** Inspect actual HTTP responses used for previews; Google indexing is unrelated. */
const { createHash } = require('node:crypto');
const { signals } = require('./verify-public-pages');
const UA = 'TelegramBot (like TwitterBot)';
const defaults = [
  'https://platformaapp.ru/journal/kak-fasad-bolshogo-teatra-diktuet-neglasnyy-dress-kod-vsey-strane',
  'https://platformaapp.ru/journal/masterskaya-petra-fomenko-kak-sohranit-kamernost-kogda-teatr-stanovitsya-bolshe',
];
const decode = value => value.replace(/&(?:amp|quot|apos|lt|gt|#39);/g, c => ({'&amp;':'&','&quot;':'"','&apos;':"'",'&#39;':"'",'&lt;':'<','&gt;':'>'})[c]);
async function request(url) {
  const start = Date.now();
  const response = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
  const bytes = Buffer.from(await response.arrayBuffer());
  return { url: response.url, status: response.status, redirected: response.redirected, type: response.headers.get('content-type'), bytes, ms: Date.now()-start,
    headers: Object.fromEntries(['x-robots-tag','content-encoding','cache-control','age','last-modified'].map(k=>[k,response.headers.get(k)]).filter(([,v])=>v!==null)) };
}
async function audit(url) {
  const report = { requested: url, issues: [], warnings: [] };
  try {
    const page = await request(url), html = page.bytes.toString('utf8'), meta = signals(html);
    report.page = { finalUrl: page.url, status: page.status, redirected: page.redirected, type: page.type, bytes: page.bytes.length, ms: page.ms, sha256: createHash('sha256').update(page.bytes).digest('hex'), headers: page.headers };
    report.metadata = meta;
    const directives = [...(meta.robots || []), page.headers['x-robots-tag'] || ''].join(',');
    if (/\b(noindex|none)\b/i.test(directives)) report.warnings.push('Search indexing is restricted by robots noindex/none. This alone does not prove a Telegram preview failure.');
    if (/\bnosnippet\b|max-image-preview\s*:\s*none/i.test(directives)) report.warnings.push('Snippet/image preview restrictions are present; inspect the robots directives.');
    const positions = {};
    for (const key of ['og:title','og:description','og:image']) {
      const match = new RegExp(`<meta\\b[^>]*property=["']${key}["'][^>]*>`, 'i').exec(html);
      positions[key] = match ? Buffer.byteLength(html.slice(0, match.index)) : null;
      if (meta[key]?.length !== 1) report.issues.push(`${key}: expected one tag, found ${meta[key]?.length || 0}`);
    }
    report.byteOffsets = positions;
    if (page.status !== 200) report.issues.push(`Article HTTP ${page.status}`);
    if (!/text\/html/i.test(page.type || '')) report.issues.push('Article is not HTML');
    if (meta.canonical?.length !== 1) report.issues.push('Missing or duplicate canonical');
    else if (decode(meta.canonical[0]) !== new URL(url).origin + new URL(url).pathname.replace(/\/$/,'')) report.issues.push('Canonical differs from requested article; review whether intentional');
    for (const [key, values] of Object.entries(meta)) if (values.length > 1) report.issues.push(`Duplicate ${key}`);
    if (meta['og:image']?.length === 1) {
      try {
        const imageUrl = new URL(decode(meta['og:image'][0]), page.url).href;
        const parsedImage = new URL(imageUrl);
        if (parsedImage.origin === new URL(page.url).origin && parsedImage.pathname.startsWith('/api/uploads/')) report.warnings.push('Preview still uses the legacy /api/uploads/ path; the public /media/ cover URL change is not active in this response.');
        const image = await request(imageUrl);
        const magic = image.bytes.subarray(0,12).toString('hex');
        report.image = { requested: imageUrl, finalUrl: image.url, status: image.status, type: image.type, bytes: image.bytes.length, ms: image.ms, magic, headers: image.headers };
        if (image.status !== 200 || !/^image\//i.test(image.type || '')) report.issues.push('Cover is not an HTTP 200 image');
        if (/jpeg/i.test(image.type || '') && !magic.startsWith('ffd8ff')) report.issues.push('JPEG content type does not match file signature');
      } catch (error) { report.issues.push(`Cover fetch failed: ${error.message} ${error.cause?.code || ''}`); }
    }
    try {
      const robots = await request(new URL('/robots.txt',url).href);
      report.robots = { status: robots.status, text: robots.bytes.toString('utf8') };
      if (report.robots.text.includes('Disallow: /api/') && !/^Allow:\s*\/api\/uploads\//m.test(report.robots.text)) report.issues.push('robots.txt disallows /api/ with no explicit /api/uploads/ exception');
    } catch (error) { report.issues.push(`robots.txt fetch failed: ${error.message}`); }
  } catch (error) { report.issues.push(`Page fetch failed: ${error.message} ${error.cause?.code || ''}`); }
  return report;
}
async function main(urls = defaults) {
  for (const url of urls) console.log(JSON.stringify(await audit(url), null, 2));
  console.log('HTTP checks cannot inspect Telegram cache or guarantee preview generation. No messages were sent.');
}
if (require.main === module) main(process.argv.length > 2 ? process.argv.slice(2) : defaults).catch(e => { console.error(e.message); process.exitCode=1; });
module.exports = { audit };
