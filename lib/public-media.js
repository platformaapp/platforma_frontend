/** Public upload URLs for previews, outside API crawler restrictions. */
function publicMediaUrl(value, site = 'https://platformaapp.ru', { articlePreview = false } = {}) {
  if (!value) return undefined;
  const url = new URL(value, site);
  if (url.origin === new URL(site).origin && url.pathname.startsWith('/api/uploads/')) {
    const filename = url.pathname.slice('/api/uploads/'.length);
    url.pathname = articlePreview ? `/media/preview/${filename}/cover.jpg` : `/media/v2/${filename}`;
  }
  return url.href;
}
module.exports = { publicMediaUrl };
