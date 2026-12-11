// solid.mjs - a solid 3D version of a character: the picture goes to an image-to-3D service (Tripo
// API v3) and the model that comes back is dressed like the semi-3D ones in glb.mjs - standing on
// the floor, facing the viewer, the same height, the same nine clips and the same floor shadow - so
// the player treats both alike.
import { createHmac, randomUUID } from 'node:crypto';
import jpeg from 'jpeg-js';
import { FIG_H, MAX_GLB_BYTES, rigWeights, rigNodes, rigBinds, clipAnimations, blobShadowPng, glbWriter } from './glb.mjs';

const API = 'https://openapi.tripo3d.ai/v3';
const MAX_WIDTH = 1.2;   // metres. A long low thing keeps its shape but does not fill the room

async function api(path, key, body, wait = 20_000) {
  const r = await fetch(API + path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${key}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(wait),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.code !== 0) throw Object.assign(new Error(`solid api ${r.status}/${j.code ?? '-'}: ${String(j.message || '').slice(0, 160)}`), { status: r.status, code: j.code });
  return j.data || {};
}
// Never repeat this call for the same picture: each one that gets through is paid for. An error with
// `refused` means nothing was started. After any other error it may have been, and only the tag, which
// the service's usage history shows, can tell.
export async function startSolid(imageUrl, key, tag) {
  const d = await api('/generation/image-to-model', key, {
    input: imageUrl, external_task_id: tag, model: 'v3.1-20260211', face_limit: 20000, texture: true, pbr: true, texture_quality: 'standard',
    orientation: 'align_image', export_orientation: '+x',   // the side seen in the picture faces +X; dressSolid turns it to the viewer
  }, 60_000).catch((e) => { throw Object.assign(e, { refused: e.status >= 400 && e.status < 500 }); });
  if (!d.task_id) throw new Error('solid api: no task id');
  return String(d.task_id);
}
// The model's address when it is ready, null when it needs more time. An error with `over` means there
// will never be one; any other error (a wrong key, say) leaves the task to be read again later.
export async function waitSolid(taskId, key, until) {
  let since = 0;
  for (;;) {
    let d = null, none = null;   // none: no such task, or finished with nothing in it. Said once, it may only be too early to ask
    try { d = await api(`/tasks/${encodeURIComponent(taskId)}`, key); }
    catch (e) {
      if (e.status === 401 || e.status === 403) throw e;
      if (e.status === 400 || e.status === 404) none = e;
    }   // a network slip or a busy service: ask again
    if (d?.status === 'success' && d.output?.model_url) return d.output.model_url;
    if (d && (['failed', 'cancelled', 'banned', 'expired'].includes(d.status))) throw Object.assign(new Error(`solid task ${d.status} ${d.error_code ?? ''}`), { over: true });
    if (d?.status === 'success') none = new Error('solid task success, no model');
    if (!none) since = 0;
    else if (Date.now() - (since ||= Date.now()) > 30_000) throw Object.assign(none, { over: true });
    if (Date.now() + 4000 > until) return null;
    await new Promise((r) => setTimeout(r, 4000));
  }
}

const codeName = (secret, what, n) => `${createHmac('sha256', secret).update(what).digest('hex').slice(0, 12).toUpperCase()}-${String(n).padStart(4, '0')}`;

// What was ordered for a drawing is written down in the asset store, each line once and for good, and
// apart from the session: however calls overlap, and whatever becomes of a session, the line is still
// there. Order n has up to three: it is about to go out, its number at the service, and how it ended
// ({ over } when nothing came of it, { glb, asp } when the model is there). `seen` reads a name, `take`
// saves one: 'saved', 'taken' or 'failed'.
export function orderBook({ seen, take }, secret, drawing) {
  const name = (line, n) => codeName(secret, `solid ${line}:${drawing}`, n);
  // True when the line is there and says this. It can be taken by this very call: saved, and the answer lost.
  const write = async (line, n, what, same) => {
    const json = JSON.stringify(what);
    for (let k = 0; k < 4; k++) {
      if (await take(name(line, n), json) === 'saved') return true;
      const there = await seen(name(line, n)).catch(() => null);
      if (there) return same(there);
      await new Promise((r) => setTimeout(r, 400 * (k + 1)));
    }
    return false;
  };
  return {
    // The last order: n is 0 when there was none. With no task and no end, nobody knows what became of
    // it; `open` says that of one before it.
    async last() {
      let n = 0, order = null;
      for (let next; (next = await seen(name('order', n + 1))); n++) order = next;
      if (!n) return { n };
      const [task, end] = await Promise.all([seen(name('task', n)), seen(name('end', n))]);
      return { n, open: order.open, task: task?.task, over: end?.over, day: end?.day, glb: end?.glb, asp: end?.asp };
    },
    // Only one call can begin order n. The tag is what the service's usage history shows it under.
    begin: (n, open, tag) => { const me = randomUUID(); return write('order', n, { at: Date.now(), open, tag, me }, (l) => l.me === me); },
    started: (n, task) => write('task', n, { task }, (l) => l.task === task),
    ended: (n, how) => write('end', n, how, () => true),
    // Before another order goes out beside one that has no number: false when it has one after all.
    noNumber: (n) => write('task', n, { none: 1 }, (l) => !l.task),
  };
}

// A day's number of solid models is counted with write-once names in the asset store, so every
// server instance sees the same count. `take` saves a name: 'saved', 'taken' or 'failed'. `seen` looks
// first, because the store takes only so many writes a minute and other people's characters need them.
export const today = () => new Date(Date.now()).toLocaleDateString('sv-SE', { timeZone: 'Asia/Tokyo' });
export async function takeTicket({ seen, take }, secret, max, day = today()) {
  for (let n = 1; n <= max; n++) {
    const one = codeName(secret, `solid:${day}`, n);
    if (await seen(one)) continue;
    const r = await take(one);
    if (r !== 'taken') return r;   // 'failed' does not start one: a count that cannot be kept is not a limit
  }
  return 'full';
}

// ---------- dressing the model ----------
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const times = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k]; o[c * 4 + r] = s; } return o; };
const nodeMatrix = (n) => {
  if (n.matrix) return n.matrix;
  const [x, y, z, w] = n.rotation || [0, 0, 0, 1], [sx, sy, sz] = n.scale || [1, 1, 1], [tx, ty, tz] = n.translation || [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
          2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
          2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
};
// how normals turn: the cofactors of the 3x3 part, right for uneven scales as well
const normalMatrix = (m) => [m[5] * m[10] - m[6] * m[9], m[6] * m[8] - m[4] * m[10], m[4] * m[9] - m[5] * m[8],
  m[2] * m[9] - m[1] * m[10], m[0] * m[10] - m[2] * m[8], m[1] * m[8] - m[0] * m[9],
  m[1] * m[6] - m[2] * m[5], m[2] * m[4] - m[0] * m[6], m[0] * m[5] - m[1] * m[4]];

export function dressSolid(glb, { encodePng, name = 'character', limit = MAX_GLB_BYTES }) {
  if (glb.length < 20 || glb.toString('latin1', 0, 4) !== 'glTF') throw new Error('not a glb');
  const jsonLen = glb.readUInt32LE(12), src = JSON.parse(glb.toString('utf-8', 20, 20 + jsonLen));
  const bin = glb.subarray(20 + jsonLen + 8);
  const unknown = (src.extensionsRequired || []).filter((e) => !/^(KHR_(materials_|texture_transform)|EXT_texture_webp)/.test(e));
  if (unknown.length) throw new Error('cannot read ' + unknown.join(', '));
  const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
  const READ = { 5126: [4, 'readFloatLE', 1], 5125: [4, 'readUInt32LE', 1], 5123: [2, 'readUInt16LE', 65535], 5121: [1, 'readUInt8', 255] };
  const values = (i) => {
    const a = src.accessors[i], v = src.bufferViews[a.bufferView], n = SIZE[a.type], [bytes, read, full] = READ[a.componentType] || [];
    if (!v || !n || !bytes || a.sparse) throw new Error('cannot read an accessor');
    const at = (v.byteOffset || 0) + (a.byteOffset || 0), step = v.byteStride || n * bytes, div = a.normalized ? full : 1;
    const out = new Array(a.count * n);
    for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = bin[read](at + k * step + c * bytes) / div;
    return out;
  };

  // every mesh in the scene, in world space, turned so that the picture's side (+X) faces the viewer (+Z)
  const parts = [], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const walk = (i, parent) => {
    const node = src.nodes[i], m = times(parent, nodeMatrix(node)), q = normalMatrix(m), mirrored = m[0] * q[0] + m[1] * q[1] + m[2] * q[2] < 0;
    for (const prim of node.mesh === undefined ? [] : src.meshes[node.mesh].primitives) {
      if ((prim.mode ?? 4) !== 4 || prim.attributes.POSITION === undefined) continue;
      const pos = values(prim.attributes.POSITION), nor = prim.attributes.NORMAL === undefined ? null : values(prim.attributes.NORMAL);
      for (let k = 0; k < pos.length; k += 3) {
        const [x, y, z] = [pos[k], pos[k + 1], pos[k + 2]];
        const w = [-(m[2] * x + m[6] * y + m[10] * z + m[14]), m[1] * x + m[5] * y + m[9] * z + m[13], m[0] * x + m[4] * y + m[8] * z + m[12]];
        for (let c = 0; c < 3; c++) { pos[k + c] = w[c]; if (w[c] < lo[c]) lo[c] = w[c]; if (w[c] > hi[c]) hi[c] = w[c]; }
        if (!nor) continue;
        const [a, b, d] = [nor[k], nor[k + 1], nor[k + 2]];
        const t = [-(q[2] * a + q[5] * b + q[8] * d), q[1] * a + q[4] * b + q[7] * d, q[0] * a + q[3] * b + q[6] * d], l = (Math.hypot(...t) || 1) * (mirrored ? -1 : 1);
        for (let c = 0; c < 3; c++) nor[k + c] = t[c] / l;
      }
      const idx = prim.indices === undefined ? Array.from({ length: pos.length / 3 }, (_, k) => k) : values(prim.indices);
      if (mirrored) for (let k = 0; k + 2 < idx.length; k += 3) [idx[k + 1], idx[k + 2]] = [idx[k + 2], idx[k + 1]];   // or its inside would show
      const skin = ['TEXCOORD_0', 'TEXCOORD_1', 'COLOR_0'].filter((a) => prim.attributes[a] !== undefined).map((a) => [a, src.accessors[prim.attributes[a]].type, values(prim.attributes[a])]);
      parts.push({ pos, nor, skin, idx, material: prim.material });
    }
    for (const c of node.children || []) walk(c, m);
  };
  for (const i of src.scenes?.[src.scene || 0]?.nodes || []) walk(i, IDENTITY);
  const tall = hi[1] - lo[1];
  if (!parts.length || !(tall > 0)) throw new Error('the model is empty');

  // stands on the floor, centred, as tall as a semi-3D character
  const wide = Math.max(hi[0] - lo[0], hi[2] - lo[2]);
  const s = Math.min(FIG_H / tall, MAX_WIDTH / wide), H = tall * s, cx = (lo[0] + hi[0]) / 2, cz = (lo[2] + hi[2]) / 2;
  for (const { pos } of parts) for (let k = 0; k < pos.length; k += 3) {
    pos[k] = (pos[k] - cx) * s; pos[k + 1] = (pos[k + 1] - lo[1]) * s; pos[k + 2] = (pos[k + 2] - cz) * s;
  }

  // leaning forward, the lowest point stays on the floor; the longer the model, the smaller the lean,
  // or its tail would go up in the air
  const bow = Math.min(1, 0.45 / ((hi[2] - lo[2]) * s));
  const lift = (lean, feet) => {
    const ahead = Math.sin(lean) / Math.sqrt(feet), up = Math.cos(lean) * feet;
    let most = -Infinity;
    for (const { pos } of parts) for (let k = 0; k < pos.length; k += 3) most = Math.max(most, pos[k + 2] * ahead - pos[k + 1] * up);
    return most;
  };

  const images = (src.images || []).map((im) => {
    const v = src.bufferViews[im.bufferView];
    if (!v) throw new Error('a texture is not inside the model');
    return { mimeType: im.mimeType, data: bin.subarray(v.byteOffset || 0, (v.byteOffset || 0) + v.byteLength) };
  });
  let built = write(images);
  // The asset store takes about 3.2 MB. Only the textures shrink, the largest first.
  for (let k = 0; built.length > limit && k < 8; k++) {
    const big = images.filter((im) => im.mimeType === 'image/jpeg').sort((a, b) => b.data.length - a.data.length)[0];
    if (!big) break;
    big.data = halfJpeg(big.data);
    built = write(images);
  }
  if (built.length > limit) throw new Error('the model is too large: ' + built.length);
  return { glb: built, aspect: (hi[0] - lo[0]) / tall };

  function write(pics) {
    const w = glbWriter(), { acc, f32, u32, addBuf, bufferViews, accessors } = w;
    const primitives = parts.map((p) => {
      const count = p.pos.length / 3, box = [0, 1, 2].map((c) => { let a = Infinity, b = -Infinity; for (let k = c; k < p.pos.length; k += 3) { const v = Math.fround(p.pos[k]); if (v < a) a = v; if (v > b) b = v; } return [a, b]; });
      const joints = Buffer.alloc(count * 4), weights = Buffer.alloc(count * 4);
      for (let k = 0; k < count; k++) {
        const g = rigWeights(p.pos[k * 3 + 1], H).slice(0, 3).map((v) => Math.round(v * 255));
        g[g.indexOf(Math.max(...g))] += 255 - g[0] - g[1] - g[2];   // the bytes have to add up
        joints.set([0, 1, 2, 0], k * 4); weights.set([...g, 0], k * 4);
      }
      const attributes = { POSITION: acc(f32(p.pos), 'VEC3', 5126, count, box.map((b) => b[0]), box.map((b) => b[1])) };
      if (p.nor) attributes.NORMAL = acc(f32(p.nor), 'VEC3', 5126, count);
      for (const [a, type, v] of p.skin) attributes[a] = acc(f32(v), type, 5126, count);
      attributes.JOINTS_0 = acc(joints, 'VEC4', 5121, count);
      attributes.WEIGHTS_0 = acc(weights, 'VEC4', 5121, count);
      accessors[attributes.WEIGHTS_0].normalized = true;
      return { attributes, indices: acc(u32(p.idx), 'SCALAR', 5125, p.idx.length), ...(p.material === undefined ? {} : { material: p.material }) };
    });
    // the floor shadow follows the footprint, with room around it because it fades outward
    const sx = ((hi[0] - lo[0]) * s + 0.9 * H) / 2, sz = ((hi[2] - lo[2]) * s + 0.9 * H) / 2;
    const floor = acc(f32([-sx, 0.003, -sz, sx, 0.003, -sz, sx, 0.003, sz, -sx, 0.003, sz]), 'VEC3', 5126, 4, [-sx, 0.003, -sz], [sx, 0.003, sz]);
    const up = acc(f32([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]), 'VEC3', 5126, 4), corners = acc(f32([0, 0, 1, 0, 1, 1, 0, 1]), 'VEC2', 5126, 4);
    const square = acc(u32([0, 2, 1, 0, 3, 2]), 'SCALAR', 5125, 6);
    const inverseBindMatrices = rigBinds(w, H), animations = clipAnimations(w, H, lift, bow);
    const outImages = [...pics, { mimeType: 'image/png', data: blobShadowPng(encodePng) }].map((im) => { bufferViews.push(addBuf(im.data)); return { mimeType: im.mimeType, bufferView: bufferViews.length - 1 }; });
    const textures = [...(src.textures || []), { source: pics.length }], materials = [...(src.materials || []).map((m, i) => ({ ...m, name: `solid_${i}` })), {
      name: 'BlobShadow', pbrMetallicRoughness: { baseColorTexture: { index: textures.length - 1 }, baseColorFactor: [0, 0, 0, 1], roughnessFactor: 1, metallicFactor: 0 }, alphaMode: 'BLEND', doubleSided: true }];
    return w.finish({
      asset: { version: '2.0', generator: 'MOSHI MOSHI solid.mjs' }, scene: 0, scenes: [{ nodes: [0] }], nodes: rigNodes(name, H),
      meshes: [{ name: 'solid', primitives }, { name: 'blob', primitives: [{ attributes: { POSITION: floor, NORMAL: up, TEXCOORD_0: corners }, indices: square, material: materials.length - 1 }] }],
      skins: [{ inverseBindMatrices, joints: [2, 3, 4], skeleton: 2 }], materials, textures, images: outImages, ...(src.samplers ? { samplers: src.samplers } : {}),
      ...(src.extensionsUsed ? { extensionsUsed: src.extensionsUsed } : {}), ...(src.extensionsRequired ? { extensionsRequired: src.extensionsRequired } : {}), bufferViews, accessors, animations,
    });
  }
}

function halfJpeg(data) {
  const { width, height, data: px } = jpeg.decode(data, { useTArray: true, maxMemoryUsageInMB: 600 });
  const w = width >> 1, h = height >> 1, out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let k = 0; k < 4; k++) {
    const p = (y * 2 * width + x * 2) * 4 + k;
    out[(y * w + x) * 4 + k] = (px[p] + px[p + 4] + px[p + width * 4] + px[p + width * 4 + 4] + 2) >> 2;
  }
  return jpeg.encode({ width: w, height: h, data: out }, 88).data;
}
