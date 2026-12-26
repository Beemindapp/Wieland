#!/usr/bin/env node
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

export const CHECKED_WITH = '0.2.1';

const READ_BY_THE_ENGINE = new Set([
  'EXT_mesh_gpu_instancing',
  'EXT_meshopt_compression',
  'EXT_texture_avif',
  'EXT_texture_webp',
  'KHR_draco_mesh_compression',
  'KHR_lights_punctual',
  'KHR_materials_anisotropy',
  'KHR_materials_clearcoat',
  'KHR_materials_emissive_strength',
  'KHR_materials_ior',
  'KHR_materials_iridescence',
  'KHR_materials_sheen',
  'KHR_materials_specular',
  'KHR_materials_transmission',
  'KHR_materials_unlit',
  'KHR_materials_volume',
  'KHR_mesh_quantization',
  'KHR_meshopt_compression',
  'KHR_node_visibility',
  'KHR_texture_basisu',
  'KHR_texture_transform',
]);

const FLOAT = 5126;
const TRIANGLES = 4;
const TRIANGLE_FAN = 6;
const HEADER_BYTES = 20;
const JSON_CHUNK = 0x4e4f534a;
const NAMED_AT_MOST = 6;
const KINDS = { nodes: 'node', bones: 'bone', meshes: 'mesh', materials: 'material', pictures: 'picture', clips: 'clip' };

const USAGE = `node check-models.mjs <folder or model>... [--list models.json] [--forbid-names <patterns>]

  --list <file>         the list of what each model contains; default: models.json beside this script
  --accept-new          put models that are not on the list yet on it
  --accept-loss <what>  name what may go, as printed: --accept-loss "bone tail, picture dots"
  --forbid-names <what> node names no finished model may contain, * is any text and # a digit: --forbid-names "col-*, *.###"

With WIELAND_FILES set, only the models named there are checked.`;

export function readModel(path) {
  if (path.toLowerCase().endsWith('.gltf')) return parseGltf(readFileSync(path, 'utf8'));
  const file = openSync(path, 'r');
  try {
    const head = readBytes(file, 0, HEADER_BYTES);
    if (head.length < HEADER_BYTES || head.toString('latin1', 0, 4) !== 'glTF') throw new Error('not a GLB file');
    if (head.readUInt32LE(4) !== 2) throw new Error(`GLB version ${head.readUInt32LE(4)}, the engine reads 2`);
    const jsonBytes = head.readUInt32LE(12);
    if (Math.max(head.readUInt32LE(8), HEADER_BYTES + jsonBytes) > fstatSync(file).size) throw new Error('cut off, the file is shorter than it says');
    if (head.readUInt32LE(16) !== JSON_CHUNK) throw new Error('the first chunk is not JSON');
    return parseGltf(readBytes(file, HEADER_BYTES, jsonBytes).toString('utf8'));
  } finally {
    closeSync(file);
  }
}

function parseGltf(text) {
  const gltf = JSON.parse(text);
  const version = gltf?.asset?.version;
  if (typeof version !== 'string') throw new Error('not a glTF file');
  if (!version.startsWith('2.')) throw new Error(`glTF version ${version}, the engine reads 2`);
  return gltf;
}

function readBytes(file, from, length) {
  const bytes = Buffer.alloc(length);
  let filled = 0;
  for (let read = -1; filled < length && read !== 0; filled += read) read = readSync(file, bytes, filled, length - filled, from + filled);
  return bytes.subarray(0, filled);
}

export function findingsOf(gltf) {
  const found = new Map();
  const add = (level, text, where) => {
    const entry = found.get(text) ?? { level, text, where: new Set() };
    if (where) entry.where.add(where);
    found.set(text, entry);
  };
  (gltf.meshes ?? []).forEach((mesh, index) => {
    const name = `mesh ${mesh.name || `#${index}`}`;
    for (const part of mesh.primitives) checkPart(gltf, part, (level, text) => add(level, text, name));
    if (mesh.primitives.some((part) => (part.targets?.length ?? 0) !== shapeCount(mesh))) {
      add('fault', 'its parts have different numbers of shape keys: a shape then moves only some of them', name);
    }
    if (shapeCount(mesh) > 0 && !shapeNames(mesh)) add('advice', 'shape keys without names, so a changed order cannot be noticed', name);
  });
  (gltf.materials ?? []).forEach((material, index) => {
    checkMaterial(gltf, material, (level, text) => add(level, text, `material ${material.name || `#${index}`}`));
  });
  (gltf.animations ?? []).forEach((clip, index) => {
    if (clip.channels.some(({ target }) => target.node === undefined)) {
      add('fault', 'a channel without a node, as KHR_animation_pointer writes them: loading the model throws', `clip ${clip.name || `anim_${index}`}`);
    }
  });
  const throws = [...found.values()].some(({ text }) => text.startsWith('a channel without a node'));
  const required = new Set(gltf.extensionsRequired ?? []);
  for (const name of new Set([...required, ...(gltf.extensionsUsed ?? [])])) {
    if (READ_BY_THE_ENGINE.has(name) || (throws && name === 'KHR_animation_pointer')) continue;
    if (required.has(name)) add('fault', `the model requires ${name}, which the engine ignores without a word`);
    else add('advice', `the engine ignores ${name}`);
  }
  return [...found.values()].map(({ level, text, where }) => ({ level, text, where: [...where] }));
}

function checkPart(gltf, part, add) {
  const shapes = part.targets ?? [];
  const isFloat = (accessor) => gltf.accessors?.[accessor]?.componentType === FLOAT;
  const packed = part.extensions?.KHR_draco_mesh_compression;
  if (packed && shapes.length > 0) add('fault', 'Draco together with shape keys: the engine drops the shape keys without a word');
  if (shapes.some(({ POSITION }) => POSITION === undefined)) {
    add('fault', 'a shape key without positions: the engine then drops all shape keys of the part');
  }
  if (shapes.some(({ POSITION }) => POSITION !== undefined && !isFloat(POSITION))) {
    add('fault', 'shape keys stored as whole numbers: the engine drops all shape keys of the part');
  }
  const withNormals = shapes.filter(({ NORMAL }) => NORMAL !== undefined);
  if (withNormals.some(({ NORMAL }) => !isFloat(NORMAL))) {
    add('advice', 'normals of shape keys stored as whole numbers: the engine ignores them, the light on the shape stays as it was');
  } else if (withNormals.length > 0 && withNormals.length < shapes.length) {
    add('advice', 'only some shape keys have normals: the engine then uses none');
  }
  const attributes = { ...packed?.attributes, ...part.attributes };
  if (Object.keys(attributes).some((name) => /^JOINTS_[1-9]/.test(name))) {
    add('advice', 'more than 4 bones per point: the engine reads the first 4 and does not even out the rest');
  }
  const mode = part.mode ?? TRIANGLES;
  const material = gltf.materials?.[part.material];
  if (mode === TRIANGLE_FAN) add('advice', 'a triangle fan: the engine draws it wrong');
  if (mode >= TRIANGLES && !material?.extensions?.KHR_materials_unlit) {
    if (attributes.NORMAL === undefined) add('advice', 'no normals: the engine lights every face as if it looked the same way');
    if (material?.normalTexture && attributes.TANGENT === undefined) {
      add('advice', 'a normal map without tangents: the engine estimates them, and that differs from the bake');
    }
  }
}

function checkMaterial(gltf, material, add) {
  if (material.emissiveTexture && !(material.emissiveFactor ?? []).some((value) => value > 0)) {
    add('advice', 'a glow picture without emissiveFactor: it stays black');
  }
  const picture = gltf.textures?.[material.pbrMetallicRoughness?.baseColorTexture?.index];
  if (picture?.extensions?.KHR_texture_basisu && (material.alphaMode ?? 'OPAQUE') !== 'OPAQUE') {
    add('advice', 'a KTX2 colour picture with transparency: soft edges come out too bright (pixijs/3d issue 67)');
  }
}

const shapeCount = (mesh) => Math.max(0, ...mesh.primitives.map((part) => part.targets?.length ?? 0));

function shapeNames(mesh) {
  const names = mesh.extras?.targetNames;
  return Array.isArray(names) && names.length === shapeCount(mesh) ? names : undefined;
}

export function contentsOf(gltf) {
  const nodes = gltf.nodes ?? [];
  const joints = new Set((gltf.skins ?? []).flatMap((skin) => skin.joints));
  const named = (things) => {
    const names = new Set();
    for (const { name } of things) names.add(unusedName(name || 'without a name', names));
    return [...names].sort();
  };
  const meshes = gltf.meshes ?? [];
  return {
    nodes: named(nodes.filter((_, index) => !joints.has(index))),
    bones: named(nodes.filter((_, index) => joints.has(index))),
    meshes: named(meshes),
    shapes: shapesOf(meshes),
    materials: named(gltf.materials ?? []),
    pictures: named(gltf.textures ?? []),
    clips: named((gltf.animations ?? []).map((clip, index) => ({ name: clip.name || `anim_${index}` }))),
  };
}

function shapesOf(meshes) {
  const shapes = new Map();
  for (const mesh of meshes) {
    if (shapeCount(mesh) > 0) shapes.set(unusedName(mesh.name || 'without a name', shapes), shapeNames(mesh) ?? shapeCount(mesh));
  }
  return Object.fromEntries(shapes);
}

function unusedName(name, taken) {
  let free = name;
  for (let copy = 2; taken.has(free); copy += 1) free = `${name} (${copy})`;
  return free;
}

const countShapes = (shapes) => Object.values(shapes).reduce((sum, entry) => sum + (Array.isArray(entry) ? entry.length : entry), 0);

export function summaryOf(contents) {
  const count = (number, word) => `${number} ${word}${number === 1 ? '' : word === 'mesh' ? 'es' : 's'}`;
  const kinds = Object.entries(KINDS).map(([kind, word]) => count(contents[kind].length, word));
  return [...kinds.slice(0, 3), count(countShapes(contents.shapes), 'shape key'), ...kinds.slice(3)].join(', ');
}

export function compare(before, now) {
  const lost = [];
  const added = [];
  for (const [kind, word] of Object.entries(KINDS)) {
    const known = before[kind] ?? [];
    for (const name of known) if (!now[kind].includes(name)) lost.push({ what: `${word} ${name}`, text: 'is gone' });
    for (const name of now[kind]) if (!known.includes(name)) added.push(`${word} ${name}`);
  }
  const known = before.shapes ?? {};
  for (const [mesh, shapes] of Object.entries(known)) {
    compareShapes(mesh, shapes, Object.hasOwn(now.shapes, mesh) ? now.shapes[mesh] : 0, lost, added);
  }
  for (const [mesh, shapes] of Object.entries(now.shapes)) {
    if (!Object.hasOwn(known, mesh)) added.push(`${Array.isArray(shapes) ? shapes.length : shapes} shape keys of ${mesh}`);
  }
  return { lost, added };
}

function compareShapes(mesh, before, now, lost, added) {
  const size = (shapes) => (Array.isArray(shapes) ? shapes.length : shapes);
  if (!Array.isArray(before) || !Array.isArray(now)) {
    if (size(now) < size(before)) lost.push({ what: `shapes ${mesh}`, text: `had ${size(before)} shape keys, now ${size(now)}` });
    else if (Array.isArray(before)) lost.push({ what: `shape names ${mesh}`, text: 'are gone' });
    else if (size(now) > size(before)) added.push(`${size(now) - size(before)} shape keys of ${mesh}`);
    return;
  }
  for (const name of before) if (!now.includes(name)) lost.push({ what: `shape ${mesh}/${name}`, text: 'is gone' });
  for (const name of now) if (!before.includes(name)) added.push(`shape ${mesh}/${name}`);
  const moved = before.filter((name, index) => now.includes(name) && now[index] !== name);
  if (moved.length > 0) {
    const [first] = moved;
    lost.push({
      what: `order ${mesh}`,
      text: `changed for ${moved.length} shape keys, first ${first}: ${before.indexOf(first)} -> ${now.indexOf(first)}. The engine sets them by number`,
    });
  }
}

export const findModels = (path) => search(path, []);

function search(path, above) {
  if (!statSync(path).isDirectory()) return [path];
  const folder = realpathSync(path);
  if (above.includes(folder)) return [];
  return readdirSync(path)
    .filter((name) => name !== 'node_modules' && !name.startsWith('.'))
    .map((name) => join(path, name))
    .flatMap((inside) => {
      if (isModel(inside)) return [inside];
      return statSync(inside, { throwIfNoEntry: false })?.isDirectory() ? search(inside, [...above, folder]) : [];
    })
    .sort();
}

const isModel = (path) => /\.(glb|gltf)$/i.test(path);

function existingModels(joinedBySpaces) {
  const words = joinedBySpaces.split(' ');
  const found = [];
  for (let from = 0; from < words.length; from += 1) {
    for (let to = words.length; to > from; to -= 1) {
      const path = words.slice(from, to).join(' ');
      if (!isModel(path) || !existsSync(path)) continue;
      found.push(path);
      from = to - 1;
      break;
    }
  }
  return found;
}

function installedEngine(from) {
  for (let folder = resolve(from); ; folder = dirname(folder)) {
    const manifest = join(folder, 'node_modules/@pixi/3d/package.json');
    if (existsSync(manifest)) return JSON.parse(readFileSync(manifest, 'utf8')).version;
    if (folder === dirname(folder)) return undefined;
  }
}

function writeList(path, list) {
  const models = Object.keys(list)
    .sort()
    .map((model) => {
      const kinds = Object.entries(list[model]).map(([kind, value]) => `    ${JSON.stringify(kind)}: ${JSON.stringify(value)}`);
      return `  ${JSON.stringify(model)}: {\n${kinds.join(',\n')}\n  }`;
    });
  const unfinished = `${path}.${process.pid}`;
  writeFileSync(unfinished, `{\n${models.join(',\n')}\n}\n`);
  renameSync(unfinished, path);
}

export function forbiddenNames(gltf, patterns) {
  const names = (gltf.nodes ?? []).map(({ name }) => name).filter(Boolean);
  return patterns.flatMap((pattern) => {
    const wanted = new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('#', '\\d')}$`, 's');
    const where = [...new Set(names.filter((name) => wanted.test(name)))];
    return where.length === 0 ? [] : [{ level: 'fault', text: `forbidden by "${pattern}"`, where }];
  });
}

function inspect(model, before, { acceptNew, mayGo, forbidden }) {
  const lines = { advice: [], failures: [] };
  let gltf;
  let contents;
  try {
    gltf = readModel(model);
    contents = contentsOf(gltf);
    for (const { level, text, where } of [...findingsOf(gltf), ...forbiddenNames(gltf, forbidden)]) {
      const rest = where.length - NAMED_AT_MOST;
      const names = where.length === 0 ? '' : `${where.slice(0, NAMED_AT_MOST).join(', ')}${rest > 0 ? ` and ${rest} more` : ''}: `;
      if (level === 'fault') lines.failures.push(`FAULT ${names}${text}`);
      else lines.advice.push(`advice ${names}${text}`);
    }
  } catch (error) {
    lines.failures.push(`FAULT cannot be read: ${error.message}`);
    return lines;
  }
  if (!before) {
    const line = `NEW ${summaryOf(contents)}`;
    if (acceptNew) lines.advice.push(line);
    else lines.failures.push(`${line}. If these numbers are right: --accept-new`);
  } else {
    const { lost, added } = compare(before, contents);
    for (const name of added) lines.advice.push(`added ${name}`);
    for (const { what, text } of lost) {
      if (mayGo(what)) lines.advice.push(`may go: ${what} ${text}`);
      else lines.failures.push(`LOST ${what} ${text}`);
    }
  }
  return { ...lines, contents };
}

function lossNames(values) {
  const requests = values.map((value) => ({ whole: value, parts: value.split(',').map((part) => part.trim()).filter(Boolean) }));
  const used = new Set();
  return {
    mayGo(what) {
      const named = requests.some(({ whole, parts }) => whole === what || parts.includes(what));
      if (named) used.add(what);
      return named;
    },
    unused: () => requests.flatMap(({ whole, parts }) => (used.has(whole) ? [] : parts.filter((part) => !used.has(part)))),
  };
}

export function run(argv, { env = process.env, print = console.log } = {}) {
  let options;
  try {
    options = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        list: { type: 'string', default: join(dirname(fileURLToPath(import.meta.url)), 'models.json') },
        'accept-new': { type: 'boolean', default: false },
        'accept-loss': { type: 'string', multiple: true, default: [] },
        'forbid-names': { type: 'string', multiple: true, default: [] },
        help: { type: 'boolean', default: false },
      },
    });
  } catch (error) {
    print(`${error.message}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = options;
  const edited = Boolean(env.WIELAND_FILES);
  if (values.help || (positionals.length === 0 && !edited)) {
    print(USAGE);
    return values.help ? 0 : 2;
  }
  const places = (edited ? existingModels(env.WIELAND_FILES) : positionals).map((path) => resolve(path));
  const missing = places.filter((path) => !existsSync(path));
  if (missing.length > 0) {
    print(`not there: ${missing.join(', ')}`);
    return 2;
  }
  const listPath = resolve(values.list);
  const keyOf = (path) => relative(dirname(listPath), path).split(sep).join('/');
  let list = {};
  try {
    if (existsSync(listPath)) list = JSON.parse(readFileSync(listPath, 'utf8'));
    if (Object.prototype.toString.call(list) !== '[object Object]') throw new Error('expected an object');
  } catch (error) {
    print(`${listPath} is damaged, nothing was checked: ${error.message}`);
    return 2;
  }
  const models = [...new Set(places.flatMap(findModels))];
  const { mayGo, unused } = lossNames(values['accept-loss']);
  const forbidden = values['forbid-names'].flatMap((patterns) => patterns.split(',')).map((pattern) => pattern.trim()).filter(Boolean);
  const advice = [];
  const failures = [];
  let changed = false;

  for (const model of models) {
    const key = keyOf(model);
    const result = inspect(model, list[key], { acceptNew: values['accept-new'], mayGo, forbidden });
    advice.push(...result.advice.map((line) => `${key}: ${line}`));
    failures.push(...result.failures.map((line) => `${key}: ${line}`));
    if (JSON.stringify(list[key]) !== JSON.stringify(result.contents)) {
      list[key] = result.contents;
      changed = true;
    }
  }
  const here = new Set(models.map(keyOf));
  const searched = places.filter((path) => statSync(path).isDirectory()).map((path) => path + sep);
  for (const key of Object.keys(list)) {
    const path = resolve(dirname(listPath), key);
    if (here.has(key) || existsSync(path) || !searched.some((folder) => path.startsWith(folder))) continue;
    if (mayGo(`file ${key}`)) {
      delete list[key];
      changed = true;
      advice.push(`${key}: may go: the file is gone`);
    } else failures.push(`${key}: LOST file ${key} is gone`);
  }
  if (models.length === 0 && !edited) failures.push(`no models in ${positionals.join(', ')}`);
  for (const name of unused()) failures.push(`--accept-loss: nothing called "${name}" is missing`);
  try {
    if (changed && failures.length === 0) writeList(listPath, list);
  } catch (error) {
    print(`the list cannot be written: ${error.message}`);
    return 2;
  }

  const engine = installedEngine(places[0] ?? '.');
  if (engine && isNewer(engine, CHECKED_WITH)) {
    advice.push(`advice @pixi/3d ${engine} is installed, this script was checked with ${CHECKED_WITH}: compare what its loader reads now`);
  }
  for (const line of [...advice, ...failures]) print(line);
  if (failures.some((line) => line.includes(': LOST '))) {
    print('Something the code may look up by name or number is gone. Bring it back, or name exactly what may go with --accept-loss.');
  }
  const outcome = failures.length === 0 ? `fine${changed ? ', list updated' : ''}` : `${failures.length} to fix, the list stays as it was`;
  print(`${models.length} models: ${outcome}`);
  return failures.length === 0 ? 0 : 1;
}

function isNewer(version, than) {
  const numbers = (text) => text.split('-')[0].split('.').map(Number);
  const [a, b] = [numbers(version), numbers(than)];
  const index = a.findIndex((value, place) => value !== b[place]);
  return index !== -1 && a[index] > b[index];
}

const startedAs = process.argv[1];
if (startedAs && existsSync(startedAs) && realpathSync(startedAs) === realpathSync(fileURLToPath(import.meta.url))) process.exitCode = run(process.argv.slice(2));
