// A solid 3D model made outside: who may ask for one, that nobody pays twice for the same one, how
// many a day, and what comes back is dressed like a semi-3D character. Runs with no network.
import assert from 'node:assert/strict';
import { deflateSync, crc32 } from 'node:zlib';
import jpeg from 'jpeg-js';

Object.assign(process.env, { CARD_SECRET: 'test-secret', HACKARS_API_KEY: 'test-key', MODEL_API_KEY: 'test-model-key', PUBLIC_BASE_URL: 'http://localhost' });
for (const k of ['TRIPO_API_KEY', 'SOLID_CODE', 'SOLID_DAILY']) delete process.env[k];
const log = [];
const print = console.log;
console.log = (...a) => log.push(a.join(' '));

// waiting costs no time here: the clock jumps instead
const realTimeout = globalThis.setTimeout, realNow = Date.now;
let ahead = 0;
Date.now = () => realNow() + ahead;
globalThis.setTimeout = (f, ms, ...a) => { if (ms >= 100 && ms <= 5000) ahead += ms; return realTimeout(f, ms >= 100 && ms <= 5000 ? 0 : ms, ...a); };

const png = (w, h, at) => {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(at(x, y), y * (w * 4 + 1) + 1 + x * 4);
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type, 'ascii'), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out; };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
};
const drawing = png(128, 128, (x, y) => (Math.hypot(x - 64, y - 64) < 40 ? [230, 120, 40, 255] : [0, 255, 0, 255])).toString('base64');

// What the service returns: centred on its middle, the picture's side towards +X, no clips. Four
// corners of a slab 0.4 deep (x), 1 tall (y) and 0.6 wide (z), with a nose that sticks out at +X.
function serviceModel({ noise = 64, scale = 1, mirror = 1 } = {}) {
  const pos = [-0.2, -0.5, -0.3, 0.2, -0.5, 0.3, -0.2, 0.5, 0.3, 0.2, 0.5, -0.3, 0.35, 0.1, 0];
  const f = (a) => { const b = Buffer.alloc(a.length * 4); a.forEach((v, i) => b.writeFloatLE(v, i * 4)); return b; };
  const idx = Buffer.alloc(20); [0, 1, 2, 1, 3, 2, 1, 3, 4].forEach((v, i) => idx.writeUInt16LE(v, i * 2));
  const px = Buffer.alloc(noise * noise * 4, 255); for (let i = 0; i < px.length; i++) if (i % 4 < 3) px[i] = (i * 7919) % 256;
  const tex = jpeg.encode({ width: noise, height: noise, data: px }, 95).data;
  const parts = [f(pos), f([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]), f([0, 0, 1, 0, 0, 1, 1, 1, 0.5, 0.5]), idx, tex], views = [];
  let at = 0; const body = [];
  for (const p of parts) { views.push({ buffer: 0, byteOffset: at, byteLength: p.length }); const pad = Buffer.alloc((4 - p.length % 4) % 4); body.push(p, pad); at += p.length + pad.length; }
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ children: [1], scale: [scale, scale, scale * mirror] }, { mesh: 0, translation: [3, 4, 5] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }], materials: [{ name: 'tripo_material_1', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }], images: [{ bufferView: 4, mimeType: 'image/jpeg' }], buffers: [{ byteLength: at }], bufferViews: views,
    accessors: [{ bufferView: 0, componentType: 5126, count: 5, type: 'VEC3' }, { bufferView: 1, componentType: 5126, count: 5, type: 'VEC3' }, { bufferView: 2, componentType: 5126, count: 5, type: 'VEC2' }, { bufferView: 3, componentType: 5123, count: 9, type: 'SCALAR' }] };
  let j = Buffer.from(JSON.stringify(json)); j = Buffer.concat([j, Buffer.alloc((4 - j.length % 4) % 4, 32)]);
  const head = Buffer.alloc(20), bh = Buffer.alloc(8), bin = Buffer.concat(body);
  head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + j.length + bin.length, 8); head.writeUInt32LE(j.length, 12); head.write('JSON', 16); bh.writeUInt32LE(bin.length, 0); bh.write('BIN\0', 4);
  return Buffer.concat([head, j, bh, bin]);
}
const open = (glb) => {
  const n = glb.readUInt32LE(12), j = JSON.parse(glb.subarray(20, 20 + n)), bin = glb.subarray(28 + n);
  const read = (i) => { const a = j.accessors[i], o = j.bufferViews[a.bufferView].byteOffset, k = { VEC2: 2, VEC3: 3, VEC4: 4, SCALAR: 1 }[a.type]; return Array.from({ length: a.count * k }, (_, x) => (a.componentType === 5126 ? bin.readFloatLE(o + x * 4) : a.componentType === 5125 ? bin.readUInt32LE(o + x * 4) : bin[o + x])); };
  return { j, read };
};

// ---- the dressing ----
const { dressSolid } = await import('../api/solid.mjs');
const encodePng = (w, h, px) => png(w, h, (x, y) => px.subarray((y * w + x) * 4, (y * w + x) * 4 + 4));
{
  const { glb, aspect } = dressSolid(serviceModel({ scale: 2 }), { encodePng }), { j, read } = open(glb);
  const prim = j.meshes[0].primitives[0], pos = read(prim.attributes.POSITION), near = (a, b, what) => assert.ok(Math.abs(a - b) < 1e-4, `${what}: ${a} is not ${b}`);
  const axis = (c) => pos.filter((_, i) => i % 3 === c);
  near(Math.min(...axis(1)), 0, 'the feet'); near(Math.max(...axis(1)), 0.578, 'the height');
  near(Math.min(...axis(0)), -Math.max(...axis(0)), 'the middle'); near(aspect, 0.6, 'the width to the height');
  near(axis(2)[4], Math.max(...axis(2)), 'the nose points at the viewer');
  assert.ok(axis(0)[0] > 0, 'left and right are not mirrored');   // -Z in the source is the viewer's right
  near(read(prim.attributes.NORMAL)[2], 1, 'the normals turn with it');
  assert.deepEqual(j.animations.map((a) => a.name), ['idle', 'happy', 'surprised', 'sad', 'angry', 'talk', 'dangle', 'land', 'zap']);
  assert.ok(j.nodes.some((n) => n.name === 'BlobShadow' && n.mesh === 1));
  assert.doesNotMatch(glb.toString('latin1'), /tripo/i, 'the file does not name the service');
  // leaning forward in `sad`, the toes stay on the floor
  const sad = j.animations.find((a) => a.name === 'sad'), out = (node, path) => { const c = sad.channels.find((x) => x.target.node === node && x.target.path === path); return read(sad.samplers[c.sampler].output); };
  const ty = out(1, 'translation').at(-2), q = out(1, 'rotation').slice(-4), lean = 2 * Math.asin(q[0]), [sx, sy] = out(2, 'scale').slice(-3);
  assert.ok(lean > 0.2);
  const toes = pos.flatMap((y, i) => (i % 3 === 1 && y < 0.05 ? [ty + y * sy * Math.cos(lean) - pos[i + 1] * sx * Math.sin(lean)] : []));
  assert.ok(Math.min(...toes) > -0.01, `the toes are ${Math.min(...toes)} under the floor`);
  // a mirrored part is turned right side out: the triangle's side and its normal agree as in the plain one
  const side = (g) => { const o = open(g), pr = o.j.meshes[0].primitives[0], P = o.read(pr.attributes.POSITION), I = o.read(pr.indices), n = o.read(pr.attributes.NORMAL), v = (k) => P.slice(I[k] * 3, I[k] * 3 + 3), [a, b, c] = [v(0), v(1), v(2)], e = b.map((x, i) => x - a[i]), f = c.map((x, i) => x - a[i]); return Math.sign((e[1] * f[2] - e[2] * f[1]) * n[0] + (e[2] * f[0] - e[0] * f[2]) * n[1] + (e[0] * f[1] - e[1] * f[0]) * n[2]); };
  assert.equal(side(dressSolid(serviceModel({ mirror: -1 }), { encodePng }).glb), side(glb));
  const w = read(prim.attributes.WEIGHTS_0); for (let i = 0; i < w.length; i += 4) assert.equal(w[i] + w[i + 1] + w[i + 2] + w[i + 3], 255);
  assert.equal(j.images[j.textures[j.materials[prim.material].pbrMetallicRoughness.baseColorTexture.index].source].mimeType, 'image/jpeg');
  const big = serviceModel({ noise: 1024 }), small = dressSolid(big, { encodePng, limit: 400_000 });
  assert.ok(big.length > 400_000 && small.glb.length <= 400_000, 'a large texture is made smaller');
  assert.throws(() => dressSolid(Buffer.from('<html>not a model at all</html>'), { encodePng }));
}

// ---- the tool ----
const store = new Map(), made = [], pages = { art: [], publish: [] };
let task = { status: 'success', output: { model_url: 'https://cdn.service/model.glb' }, credits_consumed: 7310001 }, refuse = null, storeDown = false, glbs = 0, model = () => new Response(serviceModel()), lost = false, atStart = null, atSave = null, atRead = null, atWait = null, atSaved = null, atPublish = null;
const chat = (o) => Response.json({ choices: [{ message: { content: JSON.stringify(o) } }], usage: {} });
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.startsWith('https://openapi.tripo3d.ai/v3/')) {
    assert.equal(init.headers.authorization, 'Bearer tsk_test');
    if (init.method === 'POST') { if (refuse) return Response.json(refuse.body, { status: refuse.status }); const b = JSON.parse(init.body); made.push(b); await atStart?.(); if (lost) throw new Error('connection reset'); return Response.json({ code: 0, data: { task_id: `task-${made.length}` } }); }
    const n = u.split('/').pop();
    const unsure = await atWait?.();
    if (unsure) return unsure;
    // By the time anybody waits for a model its number is saved, so a call cut off here does not pay twice.
    assert.ok([...store.values()].some((v) => v.includes(`"task":"${n}"`)), 'the number is not saved yet');
    return Response.json({ code: 0, data: { task_id: n, ...task } });
  }
  if (u === 'https://cdn.service/model.glb') return model();
  if (u.includes('/api/asset-store')) {
    const { name, base64, kind } = JSON.parse(init.body);
    if (storeDown && kind === 'glb') return new Response('{}', { status: 500 });
    const instead = await atSave?.(name, base64);
    if (instead) return instead;
    const key = name || `11111111-1111-4111-8111-${String(store.size).padStart(12, '0')}`;
    if (store.has(key)) { if (atSave) await nap(60); return new Response('{}', { status: 409 }); }
    store.set(key, Buffer.from(base64, 'base64').toString(kind === 'json' ? 'utf8' : 'latin1'));
    if (kind === 'glb') glbs++;
    const unheard = await atSaved?.(name);
    if (unheard) return unheard;
    return Response.json({ url: `http://store/ar-creator/${key}.${kind}` });
  }
  if (u.includes('/api/project-create')) { pages.publish.push(JSON.parse(init.body)); const at = pages.publish.length; await atPublish?.(); return Response.json({ url: `http://hackars/${at}`, projectId: `p${at}` }); }
  if (u.endsWith('/images/generations') || u.endsWith('/images/edits')) return Response.json({ data: [{ b64_json: drawing }], usage: {} });
  if (u.endsWith('/chat/completions')) return init.body.includes('image_url') ? chat({ ok: true, score: 9, issues: [], fix: '' }) : chat({ title: 'Lantern', text: 'A light', color: '#ffaa00', effect: 'fire', name: 'Lumi', persona: 'Warm.', ip: '', action: 'hops' });
  const m = /(?:code\/|ar-creator\/)([A-Z0-9]+-\d{4}|[0-9a-f-]{36})\.json/.exec(u);
  if (m) { const now = store.get(m[1]), odd = await atRead?.(now); if (odd) return odd; return now ? new Response(now) : new Response('{}', { status: 400 }); }
  return new Response('{}', { status: 404 });
};
const nap = (ms) => new Promise((r) => realTimeout(r, ms));
let id = 0;
const client = async (path, from = null) => {
  const { POST } = await import(path);
  const rpc = async (method, params) => {
    const res = await POST(new Request('http://localhost/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-forwarded-for': from || `10.0.0.${++id % 250}` }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) }));
    const text = await res.text(), line = text.split('\n').find((l) => l.startsWith('data:'));
    return JSON.parse(line ? line.slice(5) : text).result;
  };
  return { tools: async () => { const { tools } = await rpc('tools/list', {}); assert.doesNotMatch(JSON.stringify(tools), /tripo/i); return tools.map((t) => t.name); },
    call: async (name, args) => { const r = await rpc('tools/call', { name, arguments: args }); assert.ok(!r.isError, `${name}: ${r.content?.[0]?.text}`); const all = JSON.stringify(r); assert.doesNotMatch(all, /7310001|credit|クレジット|残高|balance|tripo|tsk_test|open sesame/i); return { ...r.structuredContent, said: r.content[0].text }; } };
};

// Without a key and a passphrase nothing is different from before.
assert.ok(!(await (await client('../api/mcp.js?none')).tools()).includes('make_solid'));
process.env.TRIPO_API_KEY = ' tsk_\n\u200btest\r\n';   // as it can come out of a copy and paste
assert.ok(!(await (await client('../api/mcp.js?keyonly')).tools()).includes('make_solid'), 'a key alone does not open it to everybody');
process.env.SOLID_CODE = 'short';
assert.ok(!(await (await client('../api/mcp.js?short')).tools()).includes('make_solid'));
Object.assign(process.env, { SOLID_CODE: 'open sesame', SOLID_DAILY: '4' });
const { tools, call } = await client('../api/mcp.js?on');
assert.ok((await tools()).includes('make_solid'));

const passphrase = 'open sesame';
const compose = async (nickname) => {
  const made = await call('compose_ar', { nickname, card: (await call('start_create', { nickname, theme: 'a small lantern', agreed: true })).card });
  ahead += 1000;   // nobody asks for a change within the same millisecond
  return made;
};

// Only with the passphrase, and the semi-3D character is untouched without it.
const one = await compose('one');
const lines = store.size;
for (const wrong of [undefined, '', 'open sesam', 'OPEN SESAME']) assert.equal((await call('make_solid', { card: one.card, passphrase: wrong })).needsPassphrase, true);
assert.equal(store.size, lines, 'a stranger writes nothing');
assert.equal(made.length, 0);

// Made, published as a solid without the drawing's faces, and the picture was the full cut-out.
const live = await call('publish_ar', { card: one.card });
assert.ok(pages.publish.at(-1).expressions?.neutral);
const solid = await call('make_solid', { card: live.card, passphrase });
assert.equal(solid.solid, true);
assert.notEqual(solid.glb, one.glb);
assert.equal(made.length, 1);
assert.match(made[0].input, /^http:\/\/store\/ar-creator\/.*\.png$/);
assert.deepEqual([made[0].orientation, made[0].export_orientation], ['align_image', '+x'], 'dressSolid counts on this side being the front');
const live2 = await call('publish_ar', { card: solid.card });
assert.notEqual(live2.url, live.url, 'a solid model is a new project');
assert.equal(pages.publish.at(-1).modelGlbUrl, solid.glb);
assert.equal(pages.publish.at(-1).expressions, undefined);
assert.ok(Math.abs(pages.publish.at(-1).modelAspect - 0.6) < 1e-6);

// Asked again (a lost reply), back, and forward again: still one paid model. Another spell keeps it.
assert.equal((await call('make_solid', { card: live.card, passphrase })).solid, true);
const back = await call('make_solid', { card: live2.card, undo: true });
assert.equal(back.solid, false);
const semi = await call('publish_ar', { card: back.card });
assert.equal(pages.publish.at(-1).modelGlbUrl, one.glb);
assert.ok(pages.publish.at(-1).expressions?.neutral);
const forth = await call('make_solid', { card: semi.card, passphrase });
assert.equal(forth.glb, solid.glb);
await call('publish_ar', { card: (await call('remix_ar', { card: forth.card, effect: 'light' })).card });
assert.equal(pages.publish.at(-1).modelGlbUrl, solid.glb);
assert.equal(pages.publish.at(-1).expressions, undefined);
assert.equal(made.length, 1);

// Slow: it says so, and the next call goes on with the same model, with no passphrase asked again.
const two = await compose('two');
task = { status: 'running', progress: 40 };
const slow = await call('make_solid', { card: two.card, passphrase });
assert.equal(slow.stillMaking, true);
assert.equal((await call('make_solid', { card: two.card })).stillMaking, true, 'an older card finds the same model');
task = { status: 'success', output: { model_url: 'https://cdn.service/model.glb' } };
storeDown = true;
assert.equal((await call('make_solid', { card: slow.card })).solidFailed, true);
storeDown = false;
assert.equal((await call('make_solid', { card: slow.card })).solid, true);
assert.equal(made.length, 2);

// A file that arrives broken, or cannot be read, is fetched again. The paid model is not thrown away.
const broken = await compose('broken');
model = () => new Response('<html>try later</html>');
for (let k = 0; k < 3; k++) assert.equal((await call('make_solid', { card: broken.card, passphrase })).solidFailed, true);
model = () => new Response(serviceModel());
assert.equal((await call('make_solid', { card: broken.card, passphrase })).solid, true);
assert.equal(made.length, 3);

// Failed at the service: the semi-3D character can still be published.
const three = await compose('three');
task = { status: 'failed', error_code: 1 };
const failed = await call('make_solid', { card: three.card, passphrase });
assert.equal(failed.solidFailed, true);
assert.equal(made.length, 4);
await call('publish_ar', { card: failed.card });
assert.equal(pages.publish.at(-1).modelGlbUrl, three.glb);

// Four a day were asked for, so the fifth waits for tomorrow.
task = { status: 'success', output: { model_url: 'https://cdn.service/model.glb' } };
const full = await call('make_solid', { card: failed.card, passphrase });
assert.equal(full.dayIsFull, true);
assert.equal(made.length, 4);
ahead += 86_400_000;

// Refused (no money left there, say) any number of times: nothing was made, so the day's number stays.
const four = await call('start_create', { nickname: 'four', theme: '小さなランタン', agreed: true }).then((r) => call('compose_ar', { nickname: 'four', card: r.card }));
refuse = { status: 403, body: { code: 2010, message: 'not enough credit' } };
for (let k = 0; k < 6; k++) { const r = await call('make_solid', { card: four.card, passphrase }); assert.equal(r.solidFailed, true); assert.ok(!r.askBeforeAgain); }
refuse = null;
assert.equal((await call('make_solid', { card: four.card, passphrase })).solid, true);
assert.equal(made.length, 5);

// The order went out and its answer was lost: it may be paid for, so nobody orders again without asking.
const five = await compose('five');
lost = true;
assert.equal((await call('make_solid', { card: five.card, passphrase })).askBeforeAgain, true);
lost = false;
assert.equal(made.length, 6);
assert.equal((await call('make_solid', { card: five.card, passphrase })).askBeforeAgain, true);
assert.equal(made.length, 6);
assert.match(made.at(-1).external_task_id, /^[\w.:-]{1,64}$/);
assert.ok(log.some((l) => l.includes('solid-failed') && l.includes(made.at(-1).external_task_id)), 'the log has the tag to look it up with');
assert.equal((await call('make_solid', { card: five.card, passphrase, again: true })).solid, true);
assert.equal(made.length, 7);

// Two at the same moment, on an instance that did not make the character: one order.
const other = await client('../api/mcp.js?other');
ahead += 86_400_000;   // a fresh day, so that the limit is not what stops the second order
const six = await compose('six');
// the second is still reading the character when the first takes the job, and the store turns it away
// while the first waits for its order
atRead = atSave = async () => nap(100);
atStart = async () => nap(800);
const both = await Promise.all([0, 50].map((ms) => nap(ms).then(() => other.call('make_solid', { card: six.card, passphrase }))));
atRead = atSave = atStart = null;
assert.deepEqual(both.map((r) => !!r.solid).sort(), [false, true]);
assert.equal(made.length, 8);

// A change of spell while it is being made has to wait. One that slipped in just before is kept, and
// so is the order.
ahead += 86_400_000;
const seven = await compose('seven');
let during;
atStart = async () => { during = await other.call('remix_ar', { card: seven.card, effect: 'light' }); };
assert.equal((await call('make_solid', { card: seven.card, passphrase })).solid, true);
assert.equal(during.composing, true);
const eight = await compose('eight');
let claimed, slip;
const claim = new Promise((r) => { claimed = r; });
atSave = async (name, b64) => { if (name && /"w":[1-9]/.test(Buffer.from(b64, 'base64').toString())) realTimeout(claimed, 5); else if (name && !slip.saved) { slip.saved = true; await claim; } };
slip = { saved: false };
const remixed = other.call('remix_ar', { card: eight.card, effect: 'light' });
await nap(20);
atStart = async () => { await remixed; };
task = { status: 'running' };
const waiting = await call('make_solid', { card: eight.card, passphrase });
atSave = atStart = null;
assert.equal(waiting.stillMaking, true);
task = { status: 'success', output: { model_url: 'https://cdn.service/model.glb' } };
const n = made.length;
const late = await call('make_solid', { card: waiting.card });
assert.equal(late.solid, true, 'the order was lost');
assert.equal(made.length, n);
await call('publish_ar', { card: late.card });
assert.ok(JSON.stringify(pages.publish.at(-1)).includes('light'), 'the new spell was lost');

// The same, but the change of spell is saved after the order: the order and the new spell both stay.
const slow8 = await compose('slow8');
let ordered;
const order = new Promise((r) => { ordered = r; });
slip = { saved: false };
atSave = async (name, b64) => { const t = name && Buffer.from(b64, 'base64').toString(); if (t && !slip.saved) { slip.saved = true; await order; } else if (t?.includes('"task":')) realTimeout(ordered, 5); };
const remixing = other.call('remix_ar', { card: slow8.card, effect: 'light' });
await nap(20);
task = { status: 'running' };
assert.equal((await call('make_solid', { card: slow8.card, passphrase })).stillMaking, true);
await remixing;
atSave = null;
const m = made.length;
task = { status: 'success', output: { model_url: 'https://cdn.service/model.glb' } };
const kept = await (await client('../api/mcp.js?third')).call('make_solid', { card: slow8.card, passphrase });
assert.equal(kept.solid, true);
assert.equal(made.length, m, 'the order was lost');
await call('publish_ar', { card: kept.card });
assert.ok(JSON.stringify(pages.publish.at(-1)).includes('light'), 'the new spell was lost');

// The server stops right after the order goes out. Whoever comes next is asked, not charged.
const dead = await compose('dead');
atStart = () => new Promise(() => {});
call('make_solid', { card: dead.card, passphrase });
await nap(150);
atStart = null;
const orders = made.length;
assert.equal((await other.call('make_solid', { card: dead.card, passphrase })).composing, true);
ahead += 180_000;
assert.equal((await other.call('make_solid', { card: dead.card, passphrase })).askBeforeAgain, true);
assert.equal(made.length, orders);
// The instance itself is free again as well.
assert.equal((await call('make_solid', { card: dead.card, passphrase })).askBeforeAgain, true);

// Nothing is ordered when the order cannot be written down.
ahead += 86_400_000;
const down = await compose('down');
let saves = 0;
atSave = async (name, b64) => (name && !Buffer.from(b64, 'base64').toString().includes('solid model') && ++saves > 1 ? new Response('{}', { status: 500 }) : null);
await call('make_solid', { card: down.card, passphrase });
atSave = null;
assert.equal(made.length, orders);

// Two at once on an instance that does not know the character yet, and the second one's save fails once.
ahead += 86_400_000;
const twins = await compose('twins'), fresh = await client('../api/mcp.js?fresh');
let nth = 0;
atRead = async () => nap(100);
atSave = async (name) => { await nap(100); return name && ++nth === 2 ? new Response('{}', { status: 429 }) : null; };
atStart = async () => nap(1500);
const pair = await Promise.all([0, 50].map((ms) => nap(ms).then(() => fresh.call('make_solid', { card: twins.card, passphrase }))));
atRead = atSave = atStart = null;
assert.deepEqual(pair.map((r) => !!r.solid).sort(), [false, true]);
assert.equal(made.length, orders + 1);

// A certificate asked for at the same moment does not hide that the model is being made. The next
// theme told to another instance copies that mark, and still the finished model can be published at once.
const cert = await compose('cert'), fresh2 = await client('../api/mcp.js?fresh2');
atRead = atSave = async () => nap(40);
let early;
atStart = async () => { await nap(600); early = await other.call('publish_ar', { card: cert.card }); };
atWait = async () => { atWait = null; await other.call('start_create', { card: cert.card, theme: 'a brass bell', agreed: true }); };
const [stood] = await Promise.all([fresh2.call('make_solid', { card: cert.card, passphrase }), nap(60).then(() => fresh2.call('issue_certificate', { card: cert.card }))]);
atRead = atSave = atStart = null;
assert.equal(early.composing, true, 'published while it was being made');
assert.equal(stood.solid, true);
assert.ok((await other.call('publish_ar', { card: stood.card })).url);

// An order that was never answered stays noted: a second one that is turned away, or that the service
// gives up on, does not open the way for a third without asking.
ahead += 86_400_000;
const eleven = await compose('eleven');
lost = true;
assert.equal((await call('make_solid', { card: eleven.card, passphrase })).askBeforeAgain, true);
lost = false;
refuse = { status: 403, body: { code: 2010, message: 'not enough credit' } };
assert.equal((await call('make_solid', { card: eleven.card, passphrase, again: true })).solidFailed, true);
refuse = null;
let count = made.length;
assert.equal((await call('make_solid', { card: eleven.card, passphrase })).askBeforeAgain, true);
task = { status: 'failed' };
assert.equal((await call('make_solid', { card: eleven.card, passphrase, again: true })).solidFailed, true);
task = { status: 'success', output: { model_url: 'https://cdn.service/model.glb' } };
assert.equal((await call('make_solid', { card: eleven.card, passphrase })).askBeforeAgain, true);
assert.equal(made.length, count + 1);

// A claim that has to be written again looks first at who got in meanwhile.
const gate = () => { let open; const wait = new Promise((r) => { open = r; }); return { wait, open }; };
const turnedAway = () => new Response('{}', { status: 503 });
const firstSave = (f) => { let first = true; return async (name) => { if (!name || !first) return null; first = false; return f(); }; };
ahead += 86_400_000;
const twelve = await compose('twelve'), fresh3 = await client('../api/mcp.js?fresh3');
count = made.length;
let g = gate();
atSave = firstSave(() => { g.open(); return turnedAway(); });
atStart = async () => nap(900);
const again12 = fresh3.call('make_solid', { card: twelve.card, passphrase });
await g.wait;
const holder = other.call('make_solid', { card: twelve.card, passphrase });
await nap(60);
assert.equal((await fresh3.call('publish_ar', { card: twelve.card })).composing, true);
assert.equal((await again12).composing, true);
assert.equal((await holder).solid, true);
atSave = atStart = null;
assert.equal(made.length, count + 1);

// The model came in and was put away again while this call waited for its turn: it is taken out, not paid for.
const thirteen = await compose('thirteen');
task = { status: 'running' };
const open13 = await call('make_solid', { card: thirteen.card, passphrase });
task = { status: 'success', output: { model_url: 'https://cdn.service/model.glb' } };
count = made.length;
g = gate(); let reached = gate();
atSave = firstSave(async () => { reached.open(); await g.wait; return turnedAway(); });
const behind13 = other.call('make_solid', { card: open13.card, passphrase });
await reached.wait;
const in13 = await call('make_solid', { card: open13.card });
assert.equal((await call('make_solid', { card: in13.card, undo: true })).solid, false);
g.open();
assert.equal((await behind13).glb, in13.glb);
atSave = null;
assert.equal(made.length, count);

// A change of spell that started before the model was finished keeps the finished model.
const fourteen = await compose('fourteen');
task = { status: 'running' };
const open14 = await call('make_solid', { card: fourteen.card, passphrase });
task = { status: 'success', output: { model_url: 'https://cdn.service/model.glb' } };
g = gate(); reached = gate();
const real14 = Date.now;
atSave = firstSave(async () => { reached.open(); await g.wait; });
Date.now = () => real14() + 5000;   // its clock is ahead, so it counts as the newer one
const remix14 = other.call('remix_ar', { card: open14.card, effect: 'light' });
await reached.wait;
Date.now = real14;
const in14 = await call('make_solid', { card: open14.card });
g.open();
await call('publish_ar', { card: (await remix14).card });
atSave = null;
assert.equal(pages.publish.at(-1).modelGlbUrl, in14.glb);
assert.ok(JSON.stringify(pages.publish.at(-1)).includes('light'));

// ---- the same care for the tools everybody uses ----
// The claim was saved and only the answer was lost: the job is ours, so it goes on.
const p1 = await compose('p1');
atSaved = firstSave(turnedAway);
assert.ok((await call('publish_ar', { card: p1.card })).url);
atSaved = null;

// A certificate that started before the publish was finished keeps its link: no second project.
const p2 = await compose('p2');
g = gate(); reached = gate();
atSave = firstSave(async () => { reached.open(); await g.wait; });
const cert2 = other.call('issue_certificate', { card: p2.card });
await reached.wait;
const pub2 = await call('publish_ar', { card: p2.card });
g.open();
count = pages.publish.length;
assert.equal((await other.call('publish_ar', { card: (await cert2).card })).url, pub2.url);
atSave = null;
assert.equal(pages.publish.length, count);

// A change of spell during a publish copies the mark of that job. It can be published right after.
const p3 = await compose('p3');
g = gate(); reached = gate();
atSave = firstSave(async () => { reached.open(); await g.wait; });
const remix3 = other.call('remix_ar', { card: p3.card, effect: 'light' });
await reached.wait;
atPublish = async () => { atPublish = null; g.open(); await remix3; };
await call('publish_ar', { card: p3.card });
atSave = null;
assert.ok((await other.call('publish_ar', { card: (await remix3).card })).url);
assert.ok(JSON.stringify(pages.publish.at(-1)).includes('light'));

// A slow read that ends after the change of spell does not bring the old one back.
const p4 = await compose('p4'), fresh4 = await client('../api/mcp.js?fresh4');
g = gate(); let reads = 0, holding = true;
atRead = async () => { if (holding && ++reads > 1) await g.wait; };
const cert4 = fresh4.call('issue_certificate', { card: p4.card });
while (reads < 2) await nap(2);
holding = false;
const remix4 = await fresh4.call('remix_ar', { card: p4.card, effect: 'light' });
g.open();
await cert4;
atRead = null;
await call('publish_ar', { card: remix4.card });
assert.ok(JSON.stringify(pages.publish.at(-1)).includes('light'));

// Two things asked for at once on one server: the publish waits for the other save, and goes on.
const p5 = await compose('p5');
atSave = async () => nap(60);
const [, pub5] = await Promise.all([call('issue_certificate', { card: p5.card }), nap(20).then(() => call('publish_ar', { card: p5.card }))]);
atSave = null;
assert.ok(pub5.url);

// A newer card that arrives while this server is still saving an older state: the newer one counts.
// It waits for that save, or says "in a moment" when it takes too long. The old link never comes back.
const p6 = await compose('p6'), fresh6 = await client('../api/mcp.js?fresh6');
const pub6 = await call('publish_ar', { card: p6.card });
g = gate(); reached = gate();
atSave = firstSave(async () => { reached.open(); await g.wait; });
const cert6 = fresh6.call('issue_certificate', { card: pub6.card });
await reached.wait;
const remix6 = await call('remix_ar', { card: pub6.card, effect: 'light' });
assert.equal((await fresh6.call('publish_ar', { card: remix6.card })).retryLater, true);
const late6 = fresh6.call('publish_ar', { card: remix6.card });
await nap(20);
g.open();
assert.notEqual((await late6).url, pub6.url);
assert.ok(JSON.stringify(pages.publish.at(-1)).includes('light'));
await cert6;
atSave = null;

// The claim was saved and its answer is late. Another call on the same server reads that claim
// meanwhile: the job is still ours, so it goes on, once.
const p7 = await compose('p7');
g = gate(); reached = gate(); count = pages.publish.length;
atSaved = firstSave(async () => { reached.open(); await g.wait; return turnedAway(); });
const pub7 = call('publish_ar', { card: p7.card });
await reached.wait;
await call('issue_certificate', { card: p7.card });
g.open();
assert.ok((await pub7).url);
atSaved = null;
assert.equal(pages.publish.length, count + 1);

// Two publishes at once on one server. The second looks for newer versions so slowly that the first is
// done by then: what it saw does not put back the state before the publish.
const p8 = await compose('p8');
g = gate(); reached = gate(); count = pages.publish.length;
let claims = 0, looks = 0;
atSave = async (name) => { if (name) claims++; };
atRead = async () => { if (claims > 1 && ++looks > 1) { reached.open(); await g.wait; } };
atSaved = firstSave(async () => { await reached.wait; });   // the first hears that it has the job after the second has started to look
const both8 = [call('publish_ar', { card: p8.card }), call('publish_ar', { card: p8.card })];
const first8 = await Promise.race(both8);
g.open();
const all8 = await Promise.all(both8);
atSave = atSaved = atRead = null;
assert.deepEqual(all8.map((r) => r.url), [first8.url, first8.url]);
assert.equal(pages.publish.length, count + 1);

// The claim is saved on the last but one try and only its answer is lost: the last try finds it.
const p10 = await compose('p10');
let tries = 0;
atSave = async (name) => (name && ++tries < 5 ? turnedAway() : null);
atSaved = async (name) => (name && tries === 5 ? turnedAway() : null);
assert.ok((await call('publish_ar', { card: p10.card })).url);
atSave = atSaved = null;

// A change of spell that could not be saved yet is kept when the publish finds a newer version.
const p9 = await compose('p9'), fresh9 = await client('../api/mcp.js?fresh9');
atSave = async (name) => (name ? turnedAway() : null);
const remix9 = await fresh9.call('remix_ar', { card: p9.card, effect: 'light' });
atSave = null;
assert.match(remix9.card, /^HC1/);
await other.call('issue_certificate', { card: p9.card });
atRead = async () => new Promise((r) => realTimeout(r, 1));
assert.ok((await fresh9.call('publish_ar', { card: remix9.card })).url);
atRead = null;
assert.ok(JSON.stringify(pages.publish.at(-1)).includes('light'));

// A finished model that was put away stays known when an older change of spell is saved after it.
ahead += 86_400_000;
const fifteen = await compose('fifteen');
g = gate(); reached = gate(); count = made.length;
const real15 = Date.now;
atSave = firstSave(async () => { reached.open(); await g.wait; });
Date.now = () => real15() + 600_000;   // its clock is ahead, so it counts as the newer one
const remix15 = other.call('remix_ar', { card: fifteen.card, effect: 'light' });
await reached.wait;
Date.now = real15;
const in15 = await call('make_solid', { card: fifteen.card, passphrase });
assert.equal((await call('make_solid', { card: in15.card, undo: true })).solid, false);
g.open();
const out15 = await call('make_solid', { card: (await remix15).card, passphrase });
atSave = null;
assert.equal(out15.glb, in15.glb);
assert.equal(made.length, count + 1);

// The same with this server still saving a certificate from before the model was ordered.
const sixteen = await compose('sixteen'), fresh16 = await client('../api/mcp.js?fresh16');
g = gate(); reached = gate(); count = made.length;
atSave = firstSave(async () => { reached.open(); await g.wait; });
const cert16 = fresh16.call('issue_certificate', { card: sixteen.card });
await reached.wait;
const in16 = await call('make_solid', { card: sixteen.card, passphrase });
const back16 = await call('make_solid', { card: in16.card, undo: true });
assert.equal((await fresh16.call('remix_ar', { card: back16.card, effect: 'light' })).retryLater, true);
g.open();
await cert16;
const remix16 = await fresh16.call('remix_ar', { card: back16.card, effect: 'light' });
atSave = null;
assert.equal((await fresh16.call('make_solid', { card: remix16.card, passphrase })).glb, in16.glb);
assert.equal(made.length, count + 1);

// The first model failed and the second order was never answered, or its server stopped. A certificate
// from before that, saved late by another server, does not take away the note that one may be paid for.
for (const how of ['lost', 'stopped']) {
  ahead += 86_400_000;
  const it = await compose(`late-${how}`), mine = await client(`../api/mcp.js?mine-${how}`), late17 = await client(`../api/mcp.js?late-${how}`);
  count = made.length;
  task = { status: 'running' };
  const open17 = await mine.call('make_solid', { card: it.card, passphrase });
  assert.equal(open17.stillMaking, true);
  g = gate(); reached = gate();
  atSave = firstSave(async () => { reached.open(); await g.wait; });
  const cert17 = late17.call('issue_certificate', { card: open17.card });
  await reached.wait;
  task = { status: 'failed' };
  const gone = await mine.call('make_solid', { card: open17.card });
  assert.deepEqual([gone.solidFailed, gone.askBeforeAgain], [true, undefined]);
  if (how === 'lost') lost = true; else atStart = () => new Promise(() => {});
  const unheard = mine.call('make_solid', { card: gone.card, passphrase });
  if (how === 'lost') assert.equal((await unheard).askBeforeAgain, true);
  else while (made.length < count + 2) await nap(5);
  lost = false; atStart = null;
  g.open();
  let from17 = (await cert17).card;
  atSave = null;
  ahead += 180_000;
  for (let k = 0; k < 3; k++) { const r = await late17.call('make_solid', { card: from17, passphrase }); assert.equal(r.askBeforeAgain, true, how); from17 = r.card; }
  assert.equal(made.length, count + 2, how);
}

// Two orders, because the first server took longer than anybody waits for it. One number is kept, and
// when that model fails the other may still be there, so nobody orders a third without asking.
ahead += 86_400_000;
const eighteen = await compose('eighteen'), late18 = await client('../api/mcp.js?late18');
g = gate(); count = made.length;
task = { status: 'running' };
atStart = async () => { if (made.length === count + 1) await g.wait; };
const long18 = late18.call('make_solid', { card: eighteen.card, passphrase });
while (made.length < count + 1) await nap(5);
ahead += 180_000;
assert.equal((await call('make_solid', { card: eighteen.card, passphrase, again: true })).stillMaking, true);
g.open();
let from18 = (await long18).card;
atStart = null;
task = { status: 'failed' };
for (let k = 0; k < 3; k++) { const r = await late18.call('make_solid', { card: from18, passphrase }); assert.equal(r.askBeforeAgain, true); from18 = r.card; }
assert.equal(made.length, count + 2);

// On a server with two saves on their way, the answer to the older one comes last. It does not turn back
// what that server has read since, so its other save still follows the order that came after.
ahead += 86_400_000;
const twenty = await compose('twenty'), mine20 = await client('../api/mcp.js?mine20'), late20 = await client('../api/mcp.js?late20');
count = made.length;
task = { status: 'running' };
const gates = Object.fromEntries(['order', 'theme', 'themeAgain', 'answer', 'atTheme', 'atThemeAgain', 'atAnswer'].map((k) => [k, gate()]));
atStart = () => gates.order.wait;
const first20 = mine20.call('make_solid', { card: twenty.card, passphrase });
while (made.length < count + 1) await nap(5);
atStart = null;
atSave = firstSave(async () => { gates.atTheme.open(); await gates.theme.wait; });
const theme20 = late20.call('start_create', { nickname: 'twenty', card: twenty.card, theme: 'a brass bell', agreed: true });
await gates.atTheme.wait;
atSave = null;
atSaved = firstSave(async () => { gates.atAnswer.open(); await gates.answer.wait; });
const cert20 = late20.call('issue_certificate', { card: twenty.card });
await gates.atAnswer.wait;
atSaved = null;
gates.order.open();
const open20 = await first20;
assert.equal(open20.stillMaking, true);
atSave = firstSave(async () => { gates.atThemeAgain.open(); await gates.themeAgain.wait; });
gates.theme.open();
await gates.atThemeAgain.wait;
atSave = null;
gates.answer.open();
await cert20;
task = { status: 'failed' };
const gone20 = await mine20.call('make_solid', { card: open20.card });
assert.deepEqual([gone20.solidFailed, gone20.askBeforeAgain], [true, undefined]);
lost = true;
assert.equal((await mine20.call('make_solid', { card: gone20.card, passphrase })).askBeforeAgain, true);
lost = false;
gates.themeAgain.open();
let from20 = (await theme20).card;
for (let k = 0; k < 3; k++) { const r = await late20.call('make_solid', { card: from20, passphrase }); assert.equal(r.askBeforeAgain, true); from20 = r.card; }
assert.equal(made.length, count + 2);

// The order is written down but the answer is lost, and a change of spell gets in before the next try.
ahead += 86_400_000;
const nineteen = await compose('nineteen');
task = { status: 'success', output: { model_url: 'https://cdn.service/model.glb' } };
g = gate(); reached = gate(); count = made.length;
atSave = firstSave(async () => { reached.open(); await g.wait; });
const remix19 = other.call('remix_ar', { card: nineteen.card, effect: 'light' });
await reached.wait;
let cut = false;
atSaved = async (name) => { if (cut || !name || !store.get(name).startsWith('{"at":')) return null; cut = true; g.open(); await remix19; return turnedAway(); };
const in19 = await call('make_solid', { card: nineteen.card, passphrase });
atSave = atSaved = null;
assert.ok(cut);
assert.equal(in19.solid, true);
assert.equal(made.length, count + 1);
await call('publish_ar', { card: in19.card });
assert.ok(JSON.stringify(pages.publish.at(-1)).includes('light'), 'the new spell was lost');

// ---- what was ordered is kept apart from the session ----
// A long card from before the order brings the character back over a newer one, with no trace of the
// order in it. The book still has it: first as one that may be there, then as the finished model.
ahead += 86_400_000;
const maker21 = await client('../api/mcp.js?maker21');
const started21 = await maker21.call('start_create', { nickname: 'twentyone', theme: 'a small lantern', agreed: true });
let through = 1;   // the job is taken, and then nothing can be saved
atSave = async (name) => (name && --through < 0 ? turnedAway() : null);
const long21 = (await maker21.call('compose_ar', { nickname: 'twentyone', card: started21.card })).card;
atSave = null;
assert.match(long21, /^HC1/);
ahead += 1000; count = made.length; lost = true;
const r21 = await maker21.call('make_solid', { card: long21, passphrase });
assert.equal(r21.askBeforeAgain, true);
lost = false;
const next21 = await maker21.call('start_create', { nickname: 'twentyone', card: r21.card, theme: 'a brass bell', agreed: true });
await maker21.call('compose_ar', { nickname: 'twentyone', card: next21.card });
ahead += 1000;
const old21 = await (await client('../api/mcp.js?old21')).call('remix_ar', { card: long21, effect: 'light' });
assert.equal((await call('make_solid', { card: old21.card, passphrase })).askBeforeAgain, true);
assert.equal(made.length, count + 1);
const in21 = await call('make_solid', { card: old21.card, passphrase, again: true });
assert.equal(in21.solid, true);
assert.equal(made.length, count + 2);
const older21 = await (await client('../api/mcp.js?older21')).call('remix_ar', { card: long21, effect: 'starfall' });
assert.equal((await call('make_solid', { card: older21.card })).glb, in21.glb, 'the paid model is put in again, and needs no passphrase');
assert.equal(made.length, count + 2);

// Turned away, and the note of that gets through without its answer. Somebody else orders meanwhile.
ahead += 86_400_000;
const c22 = await compose('twentytwo'), mine22 = await client('../api/mcp.js?mine22');
g = gate(); reached = gate(); count = made.length;
refuse = { status: 429, body: { code: 2000, message: 'too many at once' } };
atSaved = async (name) => { if (!name || !store.get(name).startsWith('{"over":1')) return null; atSaved = null; reached.open(); await g.wait; return turnedAway(); };
const first22 = mine22.call('make_solid', { card: c22.card, passphrase });
await reached.wait;
refuse = null; lost = true; ahead += 180_000;
assert.equal((await other.call('make_solid', { card: c22.card, passphrase })).askBeforeAgain, true);
lost = false;
g.open();
assert.equal((await first22).solidFailed, true);
for (const s of [mine22, other, { call }]) assert.equal((await s.call('make_solid', { card: c22.card, passphrase })).askBeforeAgain, true);
assert.equal(made.length, count + 1);

// So slow that its turn was over before it ordered, and somebody else has: it does not order as well.
ahead += 86_400_000;
const c23 = await compose('twentythree'), slow23 = await client('../api/mcp.js?slow23');
g = gate(); reached = gate(); count = made.length;
task = { status: 'running' };
atSave = async (name, b64) => { if (!name || !Buffer.from(b64, 'base64').toString().startsWith('{"at":')) return; atSave = null; reached.open(); await g.wait; };
const first23 = slow23.call('make_solid', { card: c23.card, passphrase });
await reached.wait;
ahead += 180_000;
assert.equal((await other.call('make_solid', { card: c23.card, passphrase })).stillMaking, true);
g.open();
assert.equal((await first23).retryLater, true);
assert.equal(made.length, count + 1);

// The service does not know the number at first. Said once, that is not the end of the model.
let asked = 0;
atWait = async () => (++asked < 3 ? Response.json({ code: 2001, message: 'task not found' }, { status: 404 }) : null);
task = { status: 'success', output: { model_url: 'https://cdn.service/model.glb' } };
assert.equal((await slow23.call('make_solid', { card: c23.card })).solid, true);
assert.equal(asked, 3);
assert.equal(made.length, count + 1);
// Said all the time, it is.
const c24 = await compose('twentyfour');
atWait = async () => Response.json({ code: 2001, message: 'task not found' }, { status: 404 });
const gone24 = await call('make_solid', { card: c24.card, passphrase });
assert.deepEqual([gone24.solidFailed, gone24.askBeforeAgain], [true, undefined]);
atWait = null;
assert.equal((await call('make_solid', { card: c24.card, passphrase })).solid, true);
assert.equal(made.length, count + 3);

// Another character took its place while it was being made: that one is left as it is.
ahead += 86_400_000;
const c25 = await compose('twentyfive');
count = made.length;
let new25;
atWait = async () => {
  atWait = null; ahead += 180_000;
  const s = await other.call('start_create', { nickname: 'twentyfive', card: c25.card, theme: 'a brass bell', agreed: true });
  new25 = await other.call('compose_ar', { nickname: 'twentyfive', card: s.card });
};
const r25 = await call('make_solid', { card: c25.card, passphrase });
assert.deepEqual([r25.solid, r25.characterChanged], [false, true]);
await call('publish_ar', { card: r25.card });
assert.equal(pages.publish.at(-1).modelGlbUrl, new25.glb);
assert.equal(made.length, count + 1);

// An old long card while the session has gone on to another character: nothing is ordered for the old
// one, and the card that comes back is for the new one.
ahead += 86_400_000;
count = made.length;
const r26 = await (await client('../api/mcp.js?old26')).call('make_solid', { card: (await (async () => {
  const s = await maker21.call('start_create', { nickname: 'twentysix', theme: 'a small lantern', agreed: true });
  let through = 1;
  atSave = async (name) => (name && --through < 0 ? turnedAway() : null);
  const long = (await maker21.call('compose_ar', { nickname: 'twentysix', card: s.card })).card;
  atSave = null; ahead += 1000;
  const t = await maker21.call('start_create', { nickname: 'twentysix', card: long, theme: 'a brass bell', agreed: true });
  await maker21.call('compose_ar', { nickname: 'twentysix', card: t.card });
  ahead += 1000;
  assert.match(long, /^HC1/);
  return long;
})()), passphrase });
assert.deepEqual([r26.solid, r26.characterChanged], [false, true]);
assert.equal(made.length, count);
assert.equal((await call('make_solid', { card: r26.card, passphrase })).solid, true);
assert.equal(made.length, count + 1);

// The store takes nothing for a while, right after the order: its number is written before the answer.
const says = (b64, start) => Buffer.from(b64, 'base64').toString().startsWith(start);
const c27 = await compose('twentyseven');
let turned = 0;
task = { status: 'running' };
atSave = async (name, b64) => (name && says(b64, '{"task":') && ++turned <= 4 ? turnedAway() : null);
assert.equal((await call('make_solid', { card: c27.card, passphrase })).stillMaking, true);
atSave = null;
task = { status: 'success', output: { model_url: 'https://cdn.service/model.glb' } };
assert.equal((await call('make_solid', { card: c27.card })).solid, true);
assert.equal(made.length, count + 2);
// When that does not work either, it says so.
ahead += 86_400_000;
const c28 = await compose('twentyeight');
count = made.length;
task = { status: 'running' };
atSave = async (name, b64) => (name && says(b64, '{"task":') ? turnedAway() : null);
const r28 = await call('make_solid', { card: c28.card, passphrase });
assert.deepEqual([r28.stillMaking, r28.noteFailed], [undefined, true]);
atSave = null;
assert.equal((await call('make_solid', { card: c28.card, passphrase })).askBeforeAgain, true);
// Turned away by the service while the store takes nothing: that is written as well, so nobody is asked.
const c29 = await compose('twentynine');
refuse = { status: 403, body: { code: 2010, message: 'not enough credit' } }; turned = 0;
atSave = async (name, b64) => (name && says(b64, '{"over":') && ++turned <= 4 ? turnedAway() : null);
assert.equal((await call('make_solid', { card: c29.card, passphrase })).solidFailed, true);
atSave = null; refuse = null;
assert.equal((await call('make_solid', { card: c29.card, passphrase })).stillMaking, true);
assert.equal(made.length, count + 2);

// "again" said once more than needed, while the model is being made and its number is overlooked once.
const c30 = await compose('thirty');
lost = true;
await call('make_solid', { card: c30.card, passphrase });
lost = false;
assert.equal((await call('make_solid', { card: c30.card, passphrase, again: true })).stillMaking, true);
let numbers = 0;
atRead = async (now) => (now?.startsWith('{"task":') && ++numbers === 2 ? new Response('{}', { status: 400 }) : null);
assert.equal((await call('make_solid', { card: c30.card, passphrase, again: true })).retryLater, true);
atRead = null;
assert.equal(numbers, 3);
assert.equal((await call('make_solid', { card: c30.card, passphrase, again: true })).stillMaking, true);
assert.equal(made.length, count + 4);
// The book cannot be read once the turn is there: "in a moment", not "cannot be made".
let books = 0;
atRead = async (now) => (now?.startsWith('{"at":') && ++books > 2 ? turnedAway() : null);
assert.equal((await call('make_solid', { card: c30.card, passphrase })).retryLater, true);
atRead = null;

// Too late to hear the answer before this call is cut off: no order, no ticket used, nobody asked later.
ahead += 86_400_000;
const c31 = await compose('thirtyone');
count = made.length;
atSave = firstSave(async () => { ahead += 85_000; });
assert.equal((await call('make_solid', { card: c31.card, passphrase })).retryLater, true);
for (let k = 0; k < 5; k++) {
  atSave = async (name, b64) => { if (name && says(b64, '{"at":')) { atSave = null; ahead += 101_000; } };
  assert.equal((await call('make_solid', { card: c31.card, passphrase })).retryLater, true);
}
// The same when the order cannot be written down: the ticket waits for the next try.
const c32 = await compose('thirtytwo');
atSave = async (name, b64) => (name && says(b64, '{"at":') ? turnedAway() : null);
for (let k = 0; k < 5; k++) assert.equal((await call('make_solid', { card: c32.card, passphrase })).retryLater, true);
atSave = null;
assert.equal(made.length, count);
assert.equal((await call('make_solid', { card: c32.card, passphrase })).stillMaking, true);
count = made.length;
// Finished, but with nothing in it yet.
asked = 0;
task = { status: 'success', output: { model_url: 'https://cdn.service/model.glb' } };
atWait = async () => (++asked < 3 ? Response.json({ code: 0, data: { status: 'success', output: {} } }) : null);
assert.equal((await call('make_solid', { card: c31.card, passphrase })).solid, true);
atWait = null;
assert.equal(made.length, count + 1);

// The ticket of an order that was turned away is used once, also when the line after it is overlooked.
ahead += 86_400_000;
const four33 = [];
for (let k = 0; k < 5; k++) four33.push(await compose(`day33-${k}`));
count = made.length;
task = { status: 'running' };
refuse = { status: 429, body: { code: 2000, message: 'too many at once' } };
assert.equal((await call('make_solid', { card: four33[0].card, passphrase })).solidFailed, true);
refuse = null;
assert.equal((await call('make_solid', { card: four33[0].card, passphrase })).stillMaking, true);
for (let k = 0; k < 3; k++) {
  let second = 0;   // the line of the second order is there, and is read as "no such line" once the turn is there
  atRead = async (now) => (now?.startsWith('{"at":') && ++second === 4 ? new Response('{}', { status: 400 }) : null);
  assert.equal((await call('make_solid', { card: four33[0].card, passphrase })).retryLater, true);
}
atRead = null;
for (const k of [1, 2, 3]) assert.equal((await call('make_solid', { card: four33[k].card, passphrase })).stillMaking, true);
assert.equal((await call('make_solid', { card: four33[4].card, passphrase })).dayIsFull, true);
assert.equal(made.length, count + 4);
ahead += 86_400_000;

// An order the service gave up on, asked about by two calls without the passphrase: no new order.
const nine = await compose('nine');
task = { status: 'running' };
const open9 = await call('make_solid', { card: nine.card, passphrase });
task = { status: 'failed' };
const before = made.length;
let over, held = false;
const ended = new Promise((r) => { over = r; });
atSave = async (name) => { if (name && !held) { held = true; await ended; } };   // this one read "being made", and gets its turn when that is no longer so
const behind = other.call('make_solid', { card: open9.card });
while (!held) await nap(5);
assert.equal((await call('make_solid', { card: open9.card })).solidFailed, true);
over();
assert.equal((await behind).needsPassphrase, true);
atSave = null;
assert.equal(made.length, before);

// Strangers without the passphrase cannot use up the turns of those who have it.
task = { status: 'success', output: { model_url: 'https://cdn.service/model.glb' } };
const stranger = await client('../api/mcp.js?on', '203.0.113.9');
ahead += 86_400_000;
const ten = await compose('ten');
let stopped = 0;
for (let k = 0; k < 60; k++) await stranger.call('make_solid', { passphrase: `guess ${k}` }).catch(() => { stopped++; });
assert.ok(stopped > 30, 'guessing is cut off');
assert.equal((await stranger.call('make_solid', { card: ten.card, passphrase })).solid, true);

assert.ok(!log.some((l) => /open sesame|tsk_test/.test(l)), 'neither the passphrase nor the key is logged');

print('solid checks passed');
process.exit(0);   // the call on the stopped server never ends
