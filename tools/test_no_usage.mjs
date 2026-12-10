// What the models used is for the server log only. The person making a character, and anyone they
// send a link to, must never see it: not in a reply, a card, a saved state, a link or a page.
// Runs with no network: every model answers with numbers that appear nowhere else.
import assert from 'node:assert/strict';
import { deflateSync, crc32 } from 'node:zlib';
import { createHmac } from 'node:crypto';

process.env.CARD_SECRET = 'test-secret';
process.env.HACKARS_API_KEY = 'test-key';
process.env.MODEL_API_KEY = 'test-model-key';
process.env.PUBLIC_BASE_URL = 'http://localhost';

const CHAT = { prompt_tokens: 7310001, completion_tokens: 7320002, total_tokens: 14630003 };
const IMAGE = { input_tokens: 8410004, output_tokens: 8420005, total_tokens: 16830009 };
// A redraw adds two calls together, so the sums are looked for as well.
const NUMBERS = [CHAT, IMAGE].flatMap((u) => Object.values(u).flatMap((n) => [n, n * 2])).concat(9510006);

const png = (w, h, at) => {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(at(x, y), y * (w * 4 + 1) + 1 + x * 4);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};
const drawing = png(128, 128, (x, y) => (Math.hypot(x - 64, y - 64) < 40 ? [230, 120, 40, 255] : [0, 255, 0, 255])).toString('base64');
// A mask that is full everywhere: 64 bytes of 0xff, packed in SAM's base85 with its length prefix.
const LETTERS = Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).filter((c) => !'"\\,;<>|'.includes(c));
const base85 = (value, size) => { let s = ''; for (let i = 0, v = value; i < size; i++, v = Math.floor(v / 85)) s = LETTERS[v % 85] + s; return s; };
const mask = `!${base85(64, 5)}${base85(0xffffffff, 5).repeat(16)}`;
const samText = `<0f>0<|box;x1=24;y1=24;x2=104;y2=104;w=81;h=81|><|mask;x=0;y=0;data=8,8,${mask}|>`;

const store = new Map(), log = [], calls = { compose: 0, check: 0, play: 0, image: 0, edit: 0, sam: 0 };
let checks = [];   // what Spark says about the next drawings
let broken = false;   // the store refuses to save
const chat = (o) => Response.json({ choices: [{ message: { content: JSON.stringify(o) } }], usage: CHAT });
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (broken && u.includes('/api/asset-store')) return new Response('{}', { status: 503 });
  if (u.includes('/api/asset-store')) {
    const { name, base64, kind } = JSON.parse(init.body), key = name || `11111111-1111-4111-8111-${String(store.size).padStart(12, '0')}`;
    if (store.has(key)) return new Response('{}', { status: 409 });
    if (kind === 'json') store.set(key, Buffer.from(base64, 'base64').toString());
    return Response.json({ url: `http://store/ar-creator/${key}.${kind}` });
  }
  if (u.includes('/api/project-create')) return Response.json({ url: 'http://hackars/1', projectId: 'p1' });
  if (u.endsWith('/images/generations')) { calls.image++; return Response.json({ data: [{ b64_json: drawing }], usage: IMAGE }); }
  if (u.endsWith('/images/edits')) { calls.edit++; return Response.json({ data: [{ b64_json: drawing }], usage: IMAGE }); }
  if (u.endsWith('/responses')) { calls.sam++; return Response.json({ output: [{ content: [{ text: samText }] }], usage: { images_processed: 9510006 } }); }
  if (u.endsWith('/chat/completions')) {
    const messages = JSON.stringify(JSON.parse(init.body).messages);
    if (messages.includes('small play experience')) {
      calls.play++;
      return chat({ title: 'A small rally', intro: 'Hi', clear: 'Well done', quiz: [{ q: 'Q', choices: ['a', 'b', 'c'], answer: 0, ok: 'Yes', ng: 'No', explain: 'E' }], riddle: [{ q: 'R', hints: ['h'], answers: ['umbrella'], explain: 'E' }], spots: [{ name: 'Gate', hint: 'h', say: 's' }, { name: 'Stage', hint: 'h', say: 's' }] });
    }
    if (messages.includes('image_url')) { calls.check++; return chat(checks.shift() || { ok: true, score: 9, issues: [], fix: '' }); }
    if (messages.includes('augmented reality')) return chat({ reply: 'Hello!', emotion: 'happy', action: 'jump' });
    calls.compose++;
    return chat({ title: 'Lantern', text: 'A light for you', color: '#ffaa00', effect: 'fire', name: 'Lumi', persona: 'Warm and shy.', ip: '', action: 'hops' });
  }
  const m = /(?:code\/|ar-creator\/)([A-Z0-9]+-\d{4}|[0-9a-f-]{36})\.json/.exec(u);
  if (m) return store.has(m[1]) ? new Response(store.get(m[1])) : new Response('{}', { status: 400 });
  return new Response('{}', { status: 404 });
};
console.log = (...a) => log.push(a.join(' '));

// Everything a string carries, with the signed parts opened, because anyone can decode them.
const opened = (s) => {
  let out = String(s);
  for (const b of out.match(/eyJ[A-Za-z0-9_-]{8,}/g) || []) out += `\n${opened(Buffer.from(b, 'base64url').toString())}`;
  return out;
};
const clean = (where, s) => {
  const all = opened(typeof s === 'string' ? s : JSON.stringify(s));
  const word = /.{0,30}(?:usage|\btokens?\b|トークン|credit|クレジット|"us":).{0,30}/i.exec(all);
  assert.equal(word, null, `${where} speaks of usage: ${word?.[0]}`);
  for (const n of NUMBERS) assert.ok(!all.includes(String(n)), `${where} carries ${n}`);
};

const { GET, POST } = await import('../api/mcp.js');
let id = 0;
const rpc = async (method, params) => {
  const res = await POST(new Request('http://localhost/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) }));
  const text = await res.text(), line = text.split('\n').find((l) => l.startsWith('data:'));
  return JSON.parse(line ? line.slice(5) : text).result;
};
const call = async (name, args) => {
  const r = await rpc('tools/call', { name, arguments: args });
  assert.ok(!r.isError, `${name} failed: ${r.content?.[0]?.text}`);
  clean(name, r);
  return { ...r.structuredContent, said: r.content[0].text };
};
const page = async (path) => (await GET(new Request(`http://localhost${path}`))).text();

// Nothing asks the model that talks to the user to pass the numbers on.
clean('the tool list', await rpc('tools/list', {}));
const { instructions } = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
assert.doesNotMatch(instructions, /トークン数|何トークン|使用量|usage|クレジット|credit/i);

for (const [lang, theme] of [['ja', '小さなランタン'], ['en', 'a small lantern']]) {
  const nickname = `t-${lang}`;
  const start = await call('start_create', { nickname, theme, agreed: true });
  // The first drawing fails and is drawn again, the path that uses the most.
  checks = [{ ok: false, score: 3, issues: ['two characters'], fix: 'one only' }, { ok: true, score: 9, issues: [], fix: '' }];
  const made = await call('compose_ar', { nickname, card: start.card });
  assert.equal(made.usedModel, true);
  assert.equal(made.selfCheck.redrawn, true);
  assert.equal(made.hasGlb, true);
  // What was made, and which models made it, is still told.
  for (const part of ['Lantern', 'Lumi', 'Warm and shy.', 'Muse Spark', 'Muse Image', 'SAM 3.1']) assert.ok(made.said.includes(part), `the ${lang} reply lost ${part}`);
  for (const key of ['sparkUsage', 'imageUsage', 'usage']) assert.ok(!(key in made), `${key} is back`);

  const again = await call('compose_ar', { nickname, card: start.card });   // a reply lost on the way
  assert.equal(again.resumed, true);
  assert.equal(again.usedModel, true);

  const live = await call('publish_ar', { nickname, card: made.card });
  assert.equal(live.url, 'http://hackars/1');
  const play = await call('make_play', { nickname, spots: 2, card: live.card });
  assert.match(play.url, /^https:\/\/hackar-s\.com\/play\//);
  const visit = await call('play_rally', { play: play.url });
  assert.equal(visit.total, 2);
  assert.equal((await call('play_rally', { play: play.url, spot: '1', answer: 'a', progress: visit.progress })).correct, true);
  const cert = await call('issue_certificate', { nickname, card: play.card });
  const html = await page(new URL(cert.url).pathname.replace('/c/', '/api/mcp?cert='));
  assert.ok(html.includes('Lantern') && html.includes('CERTIFICATE') && html.includes('http://hackars/1'));
  clean('the certificate page', html);
  clean('the certificate link', cert.url);
  const other = await call('remix_ar', { nickname, effect: 'light', card: cert.card });
  clean('the second certificate', (await call('issue_certificate', { nickname, card: other.card })).url);
}

// A certificate issued before this rule still opens, and no longer prints the numbers.
const old = Buffer.from(JSON.stringify({ n: 'old', ti: 'Old one', th: 'old', d: '2026-11-01', us: { s: { in: 7310001, out: 7320002, total: 14630003 }, i: { in: 8410004, out: 8420005, total: 16830009 }, a: { calls: 1 } } })).toString('base64url');
const oldPage = await page(`/api/mcp?cert=${old}.${createHmac('sha256', 'test-secret').update(old).digest('base64url').slice(0, 10)}`);
assert.ok(oldPage.includes('Old one'));
clean('an older certificate', oldPage);

// A character made before this rule: its saved state, its tokens and its certificate carry the
// numbers. Going on with it must not hand them out again, from a short card or a long one.
const signed = (o) => { const b = Buffer.from(JSON.stringify(o)).toString('base64url'); return `${b}.${createHmac('sha256', 'test-secret').update(b).digest('base64url').slice(0, 10)}`; };
const us = { s: { in: 7310001, out: 7320002, total: 14630003 }, i: { in: 8410004, out: 8420005, total: 16830009 }, a: { calls: 1 } };
const before = (o, c) => ({ n: 'before', o, a: 1, t: 'a lantern', ar: signed({ rq: ['auto', '', ''], i: 'OLD1', ti: 'Before', tx: 'x', c: '#ffaa00', e: 'fire', th: 'a lantern', us, g: 'http://store/old.glb', nm: 'Befo', ps: 'Calm.', lg: 'en' }), c: c ? signed({ n: 'before', ti: 'Before', th: 'a lantern', d: '2026-11-01', us, h: 'http://hackars/0' }) : null, us, hu: c ? 'http://hackars/0' : null, hp: null, ct: Date.now(), cq: 2, w: 0, h: null });
const short = (o, q) => `HC3.${o}.${q}.${createHmac('sha256', 'test-secret').update(`${o}.${q}`).digest('base64url').slice(0, 10)}`;
const added = [];
for (const [o, c] of [['beforeone', false], ['beforetwo', true]]) {
  store.set(`${o.toUpperCase()}-0002`, JSON.stringify(before(o, c)));
  added.push(`${o.toUpperCase()}-0002`);
  if (!c) {
    const resumed = await call('compose_ar', { nickname: 'before', card: short(o, 1) });
    assert.equal(resumed.resumed, true);
    assert.equal(resumed.usedModel, true);
    assert.ok((await call('publish_ar', { nickname: 'before', card: short(o, 2) })).url);
  }
  const cert = await call('issue_certificate', { nickname: 'before', card: short(o, 2) });
  assert.equal(cert.again, c);
  clean('a certificate link from before', cert.url);
  assert.ok((await page(new URL(cert.url).pathname.replace('/c/', '/api/mcp?cert='))).includes('Before'));
}
const long = await call('issue_certificate', { nickname: 'before', card: `HC1.${signed(before('beforelong', true))}` });
assert.equal(long.again, true);
clean('a certificate link from a long card', long.url);
assert.ok([...store.keys()].some((k) => k.startsWith('BEFORELONG-')), 'the long card was not read');
// With the store down the long card stands in for the short one.
store.set('BEFORETHR-0002', JSON.stringify(before('beforethr', false))); added.push('BEFORETHR-0002');
broken = true;
const standIn = await call('issue_certificate', { nickname: 'before', card: short('beforethr', 2) });
broken = false;
assert.match(standIn.card, /^HC1\./);
for (const name of added) store.delete(name);   // the files written back then are not ours to check

// The saved states and play pages are public files.
assert.ok(store.size > 10);
for (const [name, body] of store) clean(`the saved file ${name}`, body);

// Talking to the character answers a browser directly.
const talk = await import('../api/talk.js');
const said = await talk.POST(new Request('http://localhost/api/talk', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://hackar-s.com' }, body: JSON.stringify({ text: 'hi', name: 'Lumi', lang: 'en' }) }));
const answer = await said.json();
assert.equal(answer.reply, 'Hello!');
clean('a talk reply', answer);

// The record itself stays where only we can read it.
for (const tag of ['[AR] model-usage', '[AR] composed', '[AR] play-made', '[TALK]']) assert.ok(log.some((l) => l.startsWith(tag) && /7310001|14620002|8410004/.test(l)), `${tag} lost its record`);
for (const [what, n] of Object.entries(calls)) assert.ok(n > 0, `the test never reached ${what}`);

console.info('usage checks passed');
