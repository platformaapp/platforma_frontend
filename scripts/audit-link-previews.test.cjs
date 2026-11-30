const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { audit } = require('./audit-link-previews');
test('audit fetches real article, image bytes and robots and catches homepage fallback',async()=>{
  let base, fallback=false, noindex=false;
  const server=http.createServer((req,res)=>{
    if(req.url==='/robots.txt'){res.end('User-agent: *\nDisallow: /api/\nAllow: /api/uploads/\n');return;}
    if(req.url==='/api/uploads/cover.jpg'){res.setHeader('Content-Type','image/jpeg');res.end(Buffer.from([255,216,255,217]));return;}
    res.setHeader('Content-Type','text/html');res.end(`<html><head><title>Article</title>${noindex ? '<meta name="robots" content="noindex,follow">' : ''}<link rel="canonical" href="${base}${fallback?'/':'/journal/article'}"><meta property="og:title" content="Article"><meta property="og:description" content="Description"><meta property="og:image" content="${base}/api/uploads/cover.jpg"></head></html>`);
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));base=`http://127.0.0.1:${server.address().port}`;
  try{let result=await audit(base+'/journal/article');assert.deepEqual(result.issues,[]);assert.equal(result.image.status,200);assert.ok(result.warnings.some(s=>s.includes('legacy /api/uploads/')));assert.equal(result.image.magic,'ffd8ffd9');assert.ok(result.byteOffsets['og:image']>0);noindex=true;result=await audit(base+'/journal/article');assert.deepEqual(result.issues,[]);assert.ok(result.warnings.some(s=>s.includes('noindex')));fallback=true;result=await audit(base+'/journal/article');assert.ok(result.issues.some(s=>s.includes('Canonical differs')));}
  finally{await new Promise(r=>server.close(r));}
});
