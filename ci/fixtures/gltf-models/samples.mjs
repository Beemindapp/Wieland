import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

const BYTE = 5120;
const UNSIGNED_BYTE = 5121;
const SHORT = 5122;
const UNSIGNED_SHORT = 5123;
const FLOAT = 5126;
const TRIANGLE_FAN = 6;
const ARRAYS = { [BYTE]: Int8Array, [UNSIGNED_BYTE]: Uint8Array, [SHORT]: Int16Array, [UNSIGNED_SHORT]: Uint16Array, [FLOAT]: Float32Array };
const NUMBERS_IN = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const VARIANTS = { KHR_materials_variants: { variants: [{ name: 'red' }] } };

const SIDES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
const CORNERS = SIDES.flatMap((normal) => {
  const u = normal[0] ? [0, 1, 0] : normal[1] ? [0, 0, 1] : [1, 0, 0];
  const v = [normal[1] * u[2] - normal[2] * u[1], normal[2] * u[0] - normal[0] * u[2], normal[0] * u[1] - normal[1] * u[0]];
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({
    at: normal.map((value, axis) => (value + a * u[axis] + b * v[axis]) / 2),
    normal,
    uv: [(a + 1) / 2, (b + 1) / 2],
  }));
});
const TRIANGLES_OF_THE_BOX = SIDES.flatMap((_, side) => [0, 1, 2, 0, 2, 3].map((corner) => side * 4 + corner));
const WIDER = { name: 'wider', moves: CORNERS.map(({ at }) => [at[0] / 2, 0, 0]) };
const TALLER = { name: 'taller', moves: CORNERS.map(({ at }) => [0, Math.max(at[1], 0), 0]) };

export function writeSamples(folder) {
  mkdirSync(folder, { recursive: true });
  const write = (name, model) => {
    writeFileSync(join(folder, name), model.toBytes());
    return name;
  };
  const single = SINGLE.map(([name, level, finding, make]) => ({ file: write(`${name}.glb`, make()), level, finding }));
  const pairs = PAIRS.map(([name, level, finding, before, after]) => ({
    before: write(`${name}-before.glb`, before()),
    file: write(`${name}-after.glb`, after()),
    level,
    finding,
  }));
  return [...single, ...pairs];
}

const SINGLE = [
  ['good', 'nothing', '', () => box()],
  ['good-without-shapes', 'nothing', '', () => box({ shapes: [], spare: false })],

  ['shapes-as-integers', 'fault', 'shape keys stored as whole numbers', () => packed(box({ shapes: [{ ...WIDER, type: SHORT }, { ...TALLER, type: SHORT }] }))],
  ['shape-without-positions', 'fault', 'a shape key without positions', () => box({ shapes: [WIDER, { ...TALLER, positions: false }] })],
  ['draco-with-shapes-header-only', 'fault', 'Draco together with shape keys', () => dracoInTheHeader(box())],
  ['clip-without-node', 'fault', 'a channel without a node', () => clipWithoutTarget(box())],
  ['required-extension-not-read', 'fault', 'the model requires KHR_materials_variants', () => withVariants(box(), true)],

  ['extension-not-read', 'advice', 'the engine ignores KHR_materials_variants', () => withVariants(box(), false)],
  ['five-bones', 'advice', 'more than 4 bones per point', () => fiveBones(box({ bones: ['base', 'a', 'b', 'c', 'lid'] }))],
  ['normal-map-without-tangents', 'advice', 'a normal map without tangents', () => withPicture(box(), 'normalTexture', 'bumps', [128, 128, 255, 255])],
  ['lit-without-normals', 'advice', 'no normals', () => box({ normals: false, shapes: [] })],
  ['shape-normals-as-integers', 'advice', 'normals of shape keys stored as whole numbers', () => packed(box({ shapes: [{ ...WIDER, normals: BYTE }, { ...TALLER, normals: BYTE }] }))],
  ['shape-normals-only-on-some', 'advice', 'only some shape keys have normals', () => box({ shapes: [WIDER, { ...TALLER, normals: null }] })],
  ['shapes-without-names', 'advice', 'shape keys without names', () => withoutShapeNames(box())],
  ['triangle-fan', 'advice', 'a triangle fan', () => asFan(box({ shapes: [] }))],
  ['glow-stays-black', 'advice', 'a glow picture without emissiveFactor', () => withPicture(box(), 'emissiveTexture', 'glow', [255, 220, 120, 255])],
  ['ktx2-with-transparency-header-only', 'advice', 'a KTX2 colour picture with transparency', () => seeThroughKtx2(box())],
];

const PAIRS = [
  ['picture-lost', 'lost', 'picture fetched-by-name', () => box(), () => box({ spare: false })],
  ['bone-lost', 'lost', 'bone handle', () => box({ bones: ['base', 'lid', 'handle'] }), () => box()],
  ['bone-renamed', 'lost', 'bone lid', () => box(), () => box({ bones: ['base', 'cover'] })],
  ['clip-lost', 'lost', 'clip open', () => box(), () => withoutClips(box())],
  ['shape-lost', 'lost', 'shape box/taller', () => box(), () => box({ shapes: [WIDER] })],
  ['shapes-swapped', 'lost', 'order box', () => box(), () => box({ shapes: [TALLER, WIDER] })],
  ['bone-added', 'nothing', '', () => box(), () => box({ bones: ['base', 'lid', 'handle'] })],
];

function box({ shapes = [WIDER, TALLER], bones = ['base', 'lid'], spare = true, normals = true } = {}) {
  const model = emptyModel();
  const { json, addNumbers, addPicture } = model;
  const part = {
    attributes: { POSITION: addNumbers(CORNERS.map(({ at }) => at), 'VEC3', FLOAT, limitsOf(CORNERS.map(({ at }) => at))) },
    indices: addNumbers(TRIANGLES_OF_THE_BOX, 'SCALAR', UNSIGNED_SHORT),
    material: 0,
  };
  if (normals) part.attributes.NORMAL = addNumbers(CORNERS.map(({ normal }) => normal), 'VEC3');
  part.attributes.TEXCOORD_0 = addNumbers(CORNERS.map(({ uv }) => uv), 'VEC2');
  json.materials.push({ name: 'paint', pbrMetallicRoughness: { baseColorTexture: { index: addPicture('colour', [200, 120, 60, 255]) }, metallicFactor: 0 } });
  if (spare) addPicture('fetched-by-name', [60, 120, 200, 255]);
  const mesh = { name: 'box', primitives: [part] };
  if (shapes.length > 0) {
    part.targets = shapes.map((shape) => addShape(addNumbers, shape));
    mesh.weights = shapes.map(() => 0);
    mesh.extras = { targetNames: shapes.map(({ name }) => name) };
  }
  json.meshes.push(mesh);
  json.nodes.push({ name: 'box', mesh: 0, skin: 0 });
  json.scenes[0].nodes.push(0);
  addSkeleton(model, part, bones);
  return model;
}

function addShape(addNumbers, { moves, type = FLOAT, normals = FLOAT, positions = true }) {
  const target = {};
  if (positions) {
    const rows = type === FLOAT ? moves : moves.map((row) => row.map((value) => Math.round(value * 32767)));
    target.POSITION = addNumbers(rows, 'VEC3', type, { ...limitsOf(rows), ...(type === FLOAT ? {} : { normalized: true }) });
  }
  if (normals !== null) {
    target.NORMAL = addNumbers(moves.map(() => [0, 0, 0]), 'VEC3', normals, normals === FLOAT ? {} : { normalized: true });
  }
  return target;
}

function addSkeleton({ json, addNumbers }, part, bones) {
  const first = json.nodes.length;
  bones.forEach((name, index) => {
    const bone = { name };
    if (index > 0) bone.translation = [0, 0.5, 0];
    if (index < bones.length - 1) bone.children = [first + index + 1];
    json.nodes.push(bone);
  });
  json.scenes[0].nodes.push(first);
  part.attributes.JOINTS_0 = addNumbers(CORNERS.map(() => [0, 1, 0, 0]), 'VEC4', UNSIGNED_BYTE);
  part.attributes.WEIGHTS_0 = addNumbers(CORNERS.map(({ at }) => (at[1] > 0 ? [0.25, 0.75, 0, 0] : [1, 0, 0, 0])), 'VEC4');
  const inverse = bones.map((_, index) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, -0.5 * index, 0, 1]);
  json.skins = [{ joints: bones.map((_, index) => first + index), inverseBindMatrices: addNumbers(inverse, 'MAT4') }];
  const times = addNumbers([0, 1], 'SCALAR', FLOAT, { min: [0], max: [1] });
  const turns = addNumbers([[0, 0, 0, 1], [Math.SQRT1_2, 0, 0, Math.SQRT1_2]], 'VEC4');
  json.animations = [{ name: 'open', samplers: [{ input: times, output: turns }], channels: [{ sampler: 0, target: { node: first + 1, path: 'rotation' } }] }];
}

function packed(model) {
  return uses(model, 'KHR_mesh_quantization', true);
}

function withVariants(model, required) {
  model.json.extensions = VARIANTS;
  return uses(model, 'KHR_materials_variants', required);
}

function dracoInTheHeader(model) {
  model.json.meshes[0].primitives[0].extensions = { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 } } };
  return uses(model, 'KHR_draco_mesh_compression', true);
}

function clipWithoutTarget(model) {
  model.json.animations[0].channels[0].target = { path: 'rotation' };
  return model;
}

function fiveBones(model) {
  const { attributes } = model.json.meshes[0].primitives[0];
  attributes.JOINTS_0 = model.addNumbers(CORNERS.map(() => [0, 1, 2, 3]), 'VEC4', UNSIGNED_BYTE);
  attributes.WEIGHTS_0 = model.addNumbers(CORNERS.map(() => [0.2, 0.2, 0.2, 0.2]), 'VEC4');
  attributes.JOINTS_1 = model.addNumbers(CORNERS.map(() => [4, 0, 0, 0]), 'VEC4', UNSIGNED_BYTE);
  attributes.WEIGHTS_1 = model.addNumbers(CORNERS.map(() => [0.2, 0, 0, 0]), 'VEC4');
  return model;
}

function withPicture(model, slot, name, colour) {
  model.json.materials[0][slot] = { index: model.addPicture(name, colour) };
  return model;
}

function withoutShapeNames(model) {
  delete model.json.meshes[0].extras;
  return model;
}

function withoutClips(model) {
  delete model.json.animations;
  return model;
}

function asFan(model) {
  model.json.meshes[0].primitives[0].mode = TRIANGLE_FAN;
  return model;
}

function seeThroughKtx2(model) {
  const { json } = model;
  json.images[0].mimeType = 'image/ktx2';
  json.textures[0].extensions = { KHR_texture_basisu: { source: 0 } };
  delete json.textures[0].source;
  json.materials[0].alphaMode = 'BLEND';
  return uses(model, 'KHR_texture_basisu', true);
}

function uses(model, extension, required) {
  model.json.extensionsUsed = [extension];
  if (required) model.json.extensionsRequired = [extension];
  return model;
}

function emptyModel() {
  const json = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [] }],
    nodes: [],
    meshes: [],
    materials: [],
    images: [],
    textures: [],
    samplers: [{ magFilter: 9729, minFilter: 9987 }],
    accessors: [],
    bufferViews: [],
    buffers: [{ byteLength: 0 }],
  };
  const chunks = [];
  const addBytes = (bytes) => {
    const byteOffset = json.buffers[0].byteLength;
    chunks.push(padded(bytes));
    json.buffers[0].byteLength += chunks.at(-1).length;
    json.bufferViews.push({ buffer: 0, byteOffset, byteLength: bytes.length });
    return json.bufferViews.length - 1;
  };
  const addNumbers = (rows, type, componentType = FLOAT, more = {}) => {
    const size = ARRAYS[componentType].BYTES_PER_ELEMENT;
    const tight = size * NUMBERS_IN[type];
    const stride = type === 'SCALAR' ? tight : Math.ceil(tight / 4) * 4;
    const bytes = Buffer.alloc(rows.length * stride);
    rows.forEach((row, index) => Buffer.from(ARRAYS[componentType].from([row].flat()).buffer).copy(bytes, index * stride));
    const bufferView = addBytes(bytes);
    if (stride !== tight) json.bufferViews[bufferView].byteStride = stride;
    json.accessors.push({ bufferView, componentType, count: rows.length, type, ...more });
    return json.accessors.length - 1;
  };
  const addPicture = (name, colour) => {
    json.images.push({ mimeType: 'image/png', bufferView: addBytes(png(colour)) });
    json.textures.push({ name, source: json.images.length - 1, sampler: 0 });
    return json.textures.length - 1;
  };
  const toBytes = () => {
    const head = padded(Buffer.from(JSON.stringify(json)), ' ');
    const body = Buffer.concat(chunks);
    const all = 28 + head.length + body.length;
    return Buffer.concat([words(0x46546c67, 2, all), words(head.length, 0x4e4f534a), head, words(body.length, 0x004e4942), body]);
  };
  return { json, addNumbers, addPicture, toBytes };
}

const padded = (bytes, filler = 0) => Buffer.concat([bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4, filler)]);

function words(...values) {
  const bytes = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => bytes.writeUInt32LE(value, index * 4));
  return bytes;
}

function limitsOf(rows) {
  const each = (pick) => [0, 1, 2].map((axis) => pick(...rows.map((row) => Math.fround(row[axis]))));
  return { min: each(Math.min), max: each(Math.max) };
}

function png(colour) {
  const part = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.from([0, 0, 0, 4, 0, 0, 0, 4, 8, 6, 0, 0, 0]);
  const row = Buffer.from([0, ...Array(4).fill(colour).flat()]);
  const pixels = deflateSync(Buffer.concat(Array(4).fill(row)));
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), part('IHDR', header), part('IDAT', pixels), part('IEND', Buffer.alloc(0))]);
}
