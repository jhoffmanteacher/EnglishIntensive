// Collects every text the site says (except word meanings and the made-up
// words, which have their own clips) and writes audio/say/manifest.json and
// audio/parts/manifest.json. Build-time only.
//
//   node tools/kokoro-say/collect.cjs            write the two manifests
//   node tools/kokoro-say/collect.cjs --check    write nothing; exit 1 if they are out of date
//
// Needs Playwright with its Chromium. It serves the repo itself, stands a
// fake Firebase in front of the two gstatic scripts, takes the localhost
// "Dev bypass" and opens every list's page, so the directions are read off
// the screen a student sees. Nothing leaves the machine.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const REPO = path.resolve(__dirname, '..', '..');
const CHECK = process.argv.includes('--check');

/* ── the slug rule (game-core.js Core.clipSlug and build.py agree) ── */
function clipSlug(text) {
  const nfd = String(text).normalize('NFD');
  const bare = nfd.replace(/[\u0300-\u036f]/g, '');
  const slug = bare.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return bare === nfd ? slug : slug + '-accent';
}
// Two texts may share a clip only if this is the same for both.
const spokenKey = t => String(t).normalize('NFC').toLowerCase()
  .replace(/[.,!?;:"“”()]+/g, ' ').replace(/\s+/g, ' ').trim();

/* ── a static server for the repo ── */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.mp3': 'audio/mpeg', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
function serve() {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(REPO, rel === '/' ? 'index.html' : rel);
    if (!file.startsWith(REPO + path.sep)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
        'Cache-Control': 'no-store' });
      res.end(data);
    });
  });
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok(server)));
}

/* ── no network: a signed-out Firebase, and a synthesiser that only notes ── */
const FAKE_FIREBASE = `window.firebase = (function(){
  function auth(){ return { onAuthStateChanged: function(cb){ setTimeout(function(){ cb(null); }, 0); },
    signOut: function(){ return Promise.resolve(); } }; }
  auth.GoogleAuthProvider = function(){ this.setCustomParameters = function(){}; };
  return { initializeApp: function(){}, auth: auth };
})();`;
const FAKE_SPEECH = `(function(){
  window.__spoken = [];
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
    speak: function(u){ window.__spoken.push(u.text); }, cancel: function(){},
    getVoices: function(){ return []; }, speaking: false, pending: false } });
  window.SpeechSynthesisUtterance = function(t){ this.text = t; };
})();`;

/* ── lines still built in code ────────────────────────────────────────
   texts.js assumes these words are in the engine source. A failure here
   means an engine changed what it says: fix texts.js to match. */
function checkSources(SOURCE) {
  const bad = [];
  for (const [file, needles] of Object.entries(SOURCE)) {
    const src = fs.readFileSync(path.join(REPO, file), 'utf8');
    for (const n of needles) if (!src.includes(n)) bad.push(file + ' no longer holds ' + JSON.stringify(n));
  }
  if (bad.length) throw new Error('the engines changed what they say:\n  ' + bad.join('\n  '));
}

/* ── main ── */
(async () => {
  const server = await serve();
  const base = 'http://localhost:' + server.address().port + '/';
  const browser = await chromium.launch();
  const context = await browser.newContext();
  await context.route(url => !['localhost', '127.0.0.1'].includes(url.hostname), route => {
    const u = route.request().url();
    if (u.endsWith('/firebase-app-compat.js')) return route.fulfill({ contentType: 'text/javascript', body: FAKE_FIREBASE });
    if (u.endsWith('/firebase-auth-compat.js')) return route.fulfill({ contentType: 'text/javascript', body: '' });
    return route.abort();
  });
  await context.addInitScript(FAKE_SPEECH);
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(page.url() + ': ' + e.message));

  async function open(href) {
    await page.goto(base + href);
    await page.click('#ei-dev-bypass');
    await page.waitForSelector('#s-start', { state: 'attached', timeout: 15000 });
  }

  // 1. The word lists and the shared lines, on a page that has every table loaded.
  await open('say-game.html?list=red-1-say');
  await page.addScriptTag({ url: base + 'tools/kokoro-say/texts.js' });
  checkSources(await page.evaluate(() => window.SpokenTexts.SOURCE));
  const { out, stats } = await page.evaluate(() => window.SpokenTexts.fromLists());
  if (stats.fuzzMissed.length) throw new Error('diagnose() can say lines that are not listed:\n  ' + stats.fuzzMissed.join('\n  '));

  // 2. The directions, off every list's own start screen.
  const lists = await page.evaluate(() => window.WORD_LISTS.map(l => ({ id: l.id, href: window.WordLists.hrefOf(l.id), title: l.config.title })));
  for (const l of lists) {
    await open(l.href);
    const title = (await page.textContent('#s-start h1')).trim();
    if (!title.startsWith(l.title)) throw new Error(l.id + ' opened "' + title + '", wanted "' + l.title + '"');
    const parts = () => page.evaluate(() => window.GameCore.directionParts(document.getElementById('s-start')));
    const first = await parts();
    if (!first.length) throw new Error(l.id + ': no directions');
    // Nothing on the button may go to the browser's voice without being one of these.
    await page.evaluate(() => { window.__spoken.length = 0; });
    await page.click('#btnDirections');
    const heard = await page.evaluate(() => window.__spoken.slice());
    for (const t of heard) if (!first.includes(t)) throw new Error(l.id + ': the button said something else: ' + t);
    // The start screen's switches must not change what is read.
    for (const b of ['#btnShuffle', '#btnVoice', '#btnListen']) {
      if (await page.isVisible(b)) { await page.click(b); if (JSON.stringify(await parts()) !== JSON.stringify(first)) throw new Error(l.id + ': ' + b + ' changes the directions'); await page.click(b); }
    }
    out.directions.push(...first);
  }
  await browser.close();
  server.close();
  if (errors.length) throw new Error('page errors:\n  ' + errors.join('\n  '));

  /* ── the manifests ── */
  const say = {}, parts = {};
  const bySlug = { say: new Map(), parts: new Map() };
  const counts = {};
  const put = (dir, map, kind, text) => {
    if (Object.prototype.hasOwnProperty.call(map, text)) return;
    const slug = clipSlug(text);
    if (!slug) throw new Error('no slug for ' + JSON.stringify(text));
    const other = bySlug[dir].get(slug);
    if (other !== undefined && spokenKey(other) !== spokenKey(text))
      throw new Error('two texts, one file (' + slug + '.mp3): ' + JSON.stringify(other) + ' and ' + JSON.stringify(text));
    bySlug[dir].set(slug, other === undefined ? text : other);
    map[text] = { slug, kind };
    counts[kind] = (counts[kind] || 0) + 1;
  };
  for (const kind of ['word', 'partner', 'sentence', 'coach', 'directions'])
    for (const t of [...new Set(out[kind])].sort()) put('say', say, kind, t);
  for (const t of [...new Set(out.syllable)].sort()) put('parts', parts, 'syllable', t);

  let stale = 0;
  for (const [dir, texts] of [['say', say], ['parts', parts]]) {
    const file = path.join(REPO, 'audio', dir, 'manifest.json');
    const json = '{"texts": {\n' + Object.entries(texts).map(([t, v]) => ' ' + JSON.stringify(t) + ': ' + JSON.stringify(v)).join(',\n') + '\n}}\n';
    const old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    if (old === json) continue;
    const was = old ? Object.keys(JSON.parse(old).texts) : [];
    const added = Object.keys(texts).filter(t => !was.includes(t)), gone = was.filter(t => !(t in texts));
    console.log('audio/' + dir + '/manifest.json: ' + added.length + ' new, ' + gone.length + ' gone');
    if (old) { added.forEach(t => console.log('  + ' + t)); gone.forEach(t => console.log('  - ' + t)); }
    stale++;
    if (!CHECK) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, json); }
  }
  console.log('texts: ' + Object.entries(counts).map(([k, n]) => k + ' ' + n).join(', ') +
    '; files: say ' + bySlug.say.size + ', parts ' + bySlug.parts.size);
  console.log('lists opened: ' + lists.length + '; hint lines: ' + out.coach.filter(t => /sound|vowel|blend|left to right|ending/.test(t)).length +
    ' (diagnose() produced ' + stats.fuzzLines + ' of them under fuzzing); longest round ' + stats.longestRound +
    '; added-ending lines ' + out.coach.filter(t => /added an ending/.test(t)).length);
  process.exit(CHECK && stale ? 1 : 0);
})().catch(e => { console.error(e.message || e); process.exit(2); });
