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
function serviceModel({ noise = 64, scale = 1 } = {}) {
  const pos = [-0.2, -0.5, -0.3, 0.2, -0.5, 0.3, -0.2, 0.5, 0.3, 0.2, 0.5, -0.3, 0.35, 0.1, 0];
  const f = (a) => { const b = Buffer.alloc(a.length * 4); a.forEach((v, i) => b.writeFloatLE(v, i * 4)); return b; };
  const idx = Buffer.alloc(20); [0, 1, 2, 1, 3, 2, 1, 3, 4].forEach((v, i) => idx.writeUInt16LE(v, i * 2));
  const px = Buffer.alloc(noise * noise * 4, 255); for (let i = 0; i < px.length; i++) if (i % 4 < 3) px[i] = (i * 7919) % 256;
  const tex = jpeg.encode({ width: noise, height: noise, data: px }, 95).data;
  const parts = [f(pos), f([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]), f([0, 0, 1, 0, 0, 1, 1, 1, 0.5, 0.5]), idx, tex], views = [];
  let at = 0; const body = [];
  for (const p of parts) { views.push({ buffer: 0, byteOffset: at, byteLength: p.length }); const pad = Buffer.alloc((4 - p.length % 4) % 4); body.push(p, pad); at += p.length + pad.length; }
  const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ children: [1], scale: [scale, scale, scale] }, { mesh: 0, translation: [3, 4, 5] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }], materials: [{ name: 'skin', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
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
  const w = read(prim.attributes.WEIGHTS_0); for (let i = 0; i < w.length; i += 4) assert.equal(w[i] + w[i + 1] + w[i + 2] + w[i + 3], 255);
  assert.equal(j.images[j.textures[j.materials[prim.material].pbrMetallicRoughness.baseColorTexture.index].source].mimeType, 'image/jpeg');
  const big = serviceModel({ noise: 1024 }), small = dressSolid(big, { encodePng, limit: 400_000 });
  assert.ok(big.length > 400_000 && small.glb.length <= 400_000, 'a large texture is made smaller');
  assert.throws(() => dressSolid(Buffer.from('<html>not a model at all</html>'), { encodePng }));
}

// ---- the tool ----
const store = new Map(), made = [], pages = { art: [], publish: [] };
let task = { status: 'success', output: { model_url: 'https://cdn.service/model.glb' }, credits_consumed: 7310001 }, refuse = null, storeDown = false, glbs = 0;
const chat = (o) => Response.json({ choices: [{ message: { content: JSON.stringify(o) } }], usage: {} });
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.startsWith('https://openapi.tripo3d.ai/v3/')) {
    assert.equal(init.headers.authorization, 'Bearer tsk_test');
    if (init.method === 'POST') { if (refuse) return Response.json(refuse.body, { status: refuse.status }); const b = JSON.parse(init.body); made.push(b); return Response.json({ code: 0, data: { task_id: `task-${made.length}` } }); }
    const n = u.split('/').pop();
    // By the time anybody waits for a model its number is saved, so a call cut off here does not pay twice.
    assert.ok([...store.values()].some((v) => (v.match(/eyJ[\w-]+/g) || []).some((b) => Buffer.from(b, 'base64url').toString().includes(`"so":"${n}"`))), 'the number is not saved yet');
    return Response.json({ code: 0, data: { task_id: n, ...task } });
  }
  if (u === 'https://cdn.service/model.glb') return new Response(serviceModel());
  if (u.includes('/api/asset-store')) {
    const { name, base64, kind } = JSON.parse(init.body);
    if (storeDown && kind === 'glb') return new Response('{}', { status: 500 });
    const key = name || `11111111-1111-4111-8111-${String(store.size).padStart(12, '0')}`;
    if (store.has(key)) return new Response('{}', { status: 409 });
    store.set(key, Buffer.from(base64, 'base64').toString(kind === 'json' ? 'utf8' : 'latin1'));
    if (kind === 'glb') glbs++;
    return Response.json({ url: `http://store/ar-creator/${key}.${kind}` });
  }
  if (u.includes('/api/project-create')) { pages.publish.push(JSON.parse(init.body)); return Response.json({ url: `http://hackars/${pages.publish.length}`, projectId: `p${pages.publish.length}` }); }
  if (u.endsWith('/images/generations') || u.endsWith('/images/edits')) return Response.json({ data: [{ b64_json: drawing }], usage: {} });
  if (u.endsWith('/chat/completions')) return init.body.includes('image_url') ? chat({ ok: true, score: 9, issues: [], fix: '' }) : chat({ title: 'Lantern', text: 'A light', color: '#ffaa00', effect: 'fire', name: 'Lumi', persona: 'Warm.', ip: '', action: 'hops' });
  const m = /(?:code\/|ar-creator\/)([A-Z0-9]+-\d{4}|[0-9a-f-]{36})\.json/.exec(u);
  if (m) return store.has(m[1]) ? new Response(store.get(m[1])) : new Response('{}', { status: 400 });
  return new Response('{}', { status: 404 });
};
let id = 0;
const client = async (path) => {
  const { POST } = await import(path);
  const rpc = async (method, params) => {
    const res = await POST(new Request('http://localhost/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'x-forwarded-for': `10.0.0.${++id % 250}` }, body: JSON.stringify({ jsonrpc: '2.0', id, method, params }) }));
    const text = await res.text(), line = text.split('\n').find((l) => l.startsWith('data:'));
    return JSON.parse(line ? line.slice(5) : text).result;
  };
  return { tools: async () => (await rpc('tools/list', {})).tools.map((t) => t.name),
    call: async (name, args) => { const r = await rpc('tools/call', { name, arguments: args }); assert.ok(!r.isError, `${name}: ${r.content?.[0]?.text}`); const all = JSON.stringify(r); assert.doesNotMatch(all, /7310001|credit|クレジット|tripo3d|tsk_test|open sesame/i); return { ...r.structuredContent, said: r.content[0].text }; } };
};

// Without a key and a passphrase nothing is different from before.
assert.ok(!(await (await client('../api/mcp.js?none')).tools()).includes('make_solid'));
process.env.TRIPO_API_KEY = 'tsk_test';
assert.ok(!(await (await client('../api/mcp.js?keyonly')).tools()).includes('make_solid'), 'a key alone does not open it to everybody');
process.env.SOLID_CODE = 'short';
assert.ok(!(await (await client('../api/mcp.js?short')).tools()).includes('make_solid'));
Object.assign(process.env, { SOLID_CODE: 'open sesame', SOLID_DAILY: '4' });
const { tools, call } = await client('../api/mcp.js?on');
assert.ok((await tools()).includes('make_solid'));

const passphrase = 'open sesame';
const compose = async (nickname) => call('compose_ar', { nickname, card: (await call('start_create', { nickname, theme: 'a small lantern', agreed: true })).card });

// Only with the passphrase, and the semi-3D character is untouched without it.
const one = await compose('one');
for (const wrong of [undefined, '', 'open sesam', 'OPEN SESAME']) assert.equal((await call('make_solid', { card: one.card, passphrase: wrong })).needsPassphrase, true);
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

// Failed: the semi-3D character can still be published.
const three = await compose('three');
task = { status: 'failed', error_code: 1 };
const failed = await call('make_solid', { card: three.card, passphrase });
assert.equal(failed.solidFailed, true);
assert.equal(made.length, 3);
await call('publish_ar', { card: failed.card });
assert.equal(pages.publish.at(-1).modelGlbUrl, three.glb);
refuse = { status: 403, body: { code: 2010, message: 'not enough credit' } };
assert.match((await call('make_solid', { card: failed.card, passphrase })).said, /did not work out/);
refuse = null;

// Four a day were asked for, so the fifth waits for tomorrow.
task = { status: 'success', output: { model_url: 'https://cdn.service/model.glb' } };
const full = await call('make_solid', { card: failed.card, passphrase });
assert.equal(full.dayIsFull, true);
assert.equal(made.length, 3);
ahead += 86_400_000;
const four = await compose('four');
assert.equal((await call('make_solid', { card: four.card, passphrase })).solid, true);
assert.ok(!log.some((l) => /open sesame|tsk_test/.test(l)), 'neither the passphrase nor the key is logged');

print('solid checks passed');
