/** Public upload URLs for previews, outside API crawler restrictions. */
function publicMediaUrl(value, site = 'https://platformaapp.ru') {
  if (!value) return undefined;
  const url = new URL(value, site);
  if (url.origin === new URL(site).origin && url.pathname.startsWith('/api/uploads/')) {
    url.pathname = '/media/v2/' + url.pathname.slice('/api/uploads/'.length);
  }
  return url.href;
}
module.exports = { publicMediaUrl };
