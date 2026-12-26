import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compare, contentsOf, findingsOf, readModel, run } from '../../../templates/gltf-models/check-models.mjs';
import { writeSamples } from './samples.mjs';

const FLOAT = 5126;
const SHORT = 5122;
const folders = [];
after(() => folders.forEach((folder) => rmSync(folder, { recursive: true, force: true })));

const box = (change = () => {}) => {
  const gltf = {
    asset: { version: '2.0' },
    accessors: [{ componentType: FLOAT }, { componentType: SHORT, normalized: true }],
    nodes: [{ name: 'box', mesh: 0, skin: 0 }, { name: 'lid' }, { name: 'handle' }],
    skins: [{ joints: [1, 2] }],
    meshes: [
      {
        name: 'face',
        extras: { targetNames: ['smile', 'blink', 'frown'] },
        primitives: [
          {
            material: 0,
            attributes: { POSITION: 0, NORMAL: 0, TANGENT: 0, JOINTS_0: 0, WEIGHTS_0: 0 },
            targets: [{ POSITION: 0, NORMAL: 0 }, { POSITION: 0, NORMAL: 0 }, { POSITION: 0, NORMAL: 0 }],
          },
        ],
      },
    ],
    materials: [{ name: 'paint', normalTexture: { index: 0 }, emissiveTexture: { index: 0 }, emissiveFactor: [1, 1, 1] }],
    textures: [{ name: 'dots', source: 0 }],
    animations: [{ name: 'open', channels: [{ target: { node: 1, path: 'rotation' } }] }],
    extensionsUsed: ['KHR_texture_transform'],
    extensionsRequired: ['KHR_mesh_quantization'],
  };
  change(gltf, gltf.meshes[0].primitives[0]);
  return gltf;
};

function glb(gltf) {
  const text = Buffer.from(JSON.stringify(gltf));
  const json = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')]);
  const head = Buffer.alloc(20);
  head.write('glTF', 'latin1');
  [2, 20 + json.length, json.length, 0x4e4f534a].forEach((value, index) => head.writeUInt32LE(value, 4 + index * 4));
  return Buffer.concat([head, json]);
}

function shelf(models) {
  const folder = mkdtempSync(join(tmpdir(), 'gltf-models-'));
  folders.push(folder);
  mkdirSync(join(folder, 'art'));
  const put = (name, gltf) => writeFileSync(join(folder, 'art', name), glb(gltf));
  Object.entries(models).forEach(([name, gltf]) => put(name, gltf));
  const check = (args = [], env = {}, place = join(folder, 'art')) => {
    const lines = [];
    const code = run([place, '--list', join(folder, 'models.json'), ...args], { env, print: (line) => lines.push(line) });
    return { code, text: lines.join('\n') };
  };
  return { folder, put, check, list: () => JSON.parse(readFileSync(join(folder, 'models.json'), 'utf8')) };
}

const levels = (change) => findingsOf(box(change)).map(({ level, text }) => `${level}: ${text}`);

test('a good model is silent', () => assert.deepEqual(levels(), []));

const FAULTS = {
  'Draco together with shape keys': (_, part) => (part.extensions = { KHR_draco_mesh_compression: { attributes: { POSITION: 0 } } }),
  'a shape key without positions': (_, part) => delete part.targets[1].POSITION,
  'shape keys stored as whole numbers': (_, part) => (part.targets[2].POSITION = 1),
  'a channel without a node': (gltf) => delete gltf.animations[0].channels[0].target.node,
  'its parts have different numbers of shape keys': (gltf, part) => {
    const smaller = structuredClone(part);
    smaller.targets.pop();
    gltf.meshes[0].primitives.push(smaller);
  },
  'the model requires KHR_not_known': (gltf) => gltf.extensionsRequired.push('KHR_not_known'),
};
for (const [text, change] of Object.entries(FAULTS)) {
  test(`fault: ${text}`, () => {
    const found = levels(change);
    assert.equal(found.length, 1);
    assert.ok(found[0].startsWith(`fault: ${text}`), found[0]);
  });
}

const ADVICE = {
  'normals of shape keys stored as whole numbers': (_, part) => (part.targets[0].NORMAL = 1),
  'only some shape keys have normals': (_, part) => delete part.targets[0].NORMAL,
  'more than 4 bones per point': (_, part) => (part.attributes.JOINTS_1 = 0),
  'no normals': (_, part) => delete part.attributes.NORMAL,
  'a normal map without tangents': (_, part) => delete part.attributes.TANGENT,
  'a triangle fan': (_, part) => (part.mode = 6),
  'a glow picture without emissiveFactor': (gltf) => delete gltf.materials[0].emissiveFactor,
  'the engine ignores KHR_materials_variants': (gltf) => gltf.extensionsUsed.push('KHR_materials_variants'),
  'shape keys without names': (gltf) => delete gltf.meshes[0].extras,
  'a KTX2 colour picture with transparency': (gltf) => {
    gltf.textures[0] = { name: 'dots', extensions: { KHR_texture_basisu: { source: 0 } } };
    Object.assign(gltf.materials[0], { alphaMode: 'BLEND', pbrMetallicRoughness: { baseColorTexture: { index: 0 } } });
  },
};
for (const [text, change] of Object.entries(ADVICE)) {
  test(`advice: ${text}`, () => {
    const found = levels(change);
    assert.equal(found.length, 1);
    assert.ok(found[0].startsWith(`advice: ${text}`), found[0]);
  });
}

test('what is fine stays silent', () => {
  const fine = [
    (_, part) => (part.targets = []),
    (gltf, part) => {
      part.targets = [];
      delete gltf.meshes[0].extras;
      part.extensions = { KHR_draco_mesh_compression: { attributes: { POSITION: 0 } } };
    },
    (gltf, part) => {
      gltf.materials[0].extensions = { KHR_materials_unlit: {} };
      delete part.attributes.NORMAL;
      delete part.attributes.TANGENT;
    },
    (_, part) => {
      part.mode = 1;
      delete part.attributes.NORMAL;
    },
    (gltf) => (gltf.accessors[0] = { componentType: FLOAT, sparse: { count: 1, indices: { componentType: 5123 } } }),
  ];
  for (const change of fine) assert.deepEqual(levels(change), []);
});

const lossesAfter = (change) => compare(contentsOf(box()), contentsOf(box(change))).lost.map(({ what }) => what);

test('everything code looks up by name or number is remembered', () => {
  assert.deepEqual(lossesAfter((gltf) => (gltf.nodes[0].name = 'crate')), ['node box']);
  assert.deepEqual(lossesAfter((gltf) => delete gltf.nodes[2].name), ['bone handle']);
  assert.deepEqual(lossesAfter((gltf) => (gltf.textures = [])), ['picture dots']);
  assert.deepEqual(lossesAfter((gltf) => (gltf.animations[0].name = 'close')), ['clip open']);
  assert.deepEqual(lossesAfter((gltf) => (gltf.materials[0].name = 'lacquer')), ['material paint']);
  assert.deepEqual(lossesAfter((gltf) => gltf.meshes[0].extras.targetNames.splice(0, 2, 'blink', 'smile')), ['order face']);
  assert.deepEqual(lossesAfter((gltf) => delete gltf.meshes[0].extras), ['shape names face']);
  assert.deepEqual(lossesAfter((_, part) => delete part.targets), ['shapes face']);
});

test('one of two equal names and things without a name are remembered too', () => {
  const twice = (change = () => {}) => box((gltf) => {
    gltf.nodes.push({ name: 'lamp' }, { name: 'lamp' });
    gltf.textures.push({ source: 0 }, { source: 0 });
    change(gltf);
  });
  const lost = (change) => compare(contentsOf(twice()), contentsOf(twice(change))).lost.map(({ what }) => what);
  assert.deepEqual(contentsOf(twice()).pictures, ['dots', 'without a name', 'without a name (2)']);
  assert.deepEqual(lost((gltf) => gltf.nodes.pop()), ['node lamp (2)']);
  assert.deepEqual(lost((gltf) => gltf.textures.pop()), ['picture without a name (2)']);
});

test('a shape key added at the end is fine, in the middle it moves the others', () => {
  const insert = (place) => (gltf, part) => {
    gltf.meshes[0].extras.targetNames.splice(place, 0, 'wink');
    part.targets.push({ POSITION: 0, NORMAL: 0 });
  };
  assert.deepEqual(lossesAfter(insert(3)), []);
  assert.deepEqual(lossesAfter(insert(1)), ['order face']);
});

test('losing a shape key in the middle also reports the ones that moved', () => {
  const drop = (gltf, part) => {
    gltf.meshes[0].extras.targetNames.splice(1, 1);
    part.targets.pop();
  };
  assert.deepEqual(lossesAfter(drop), ['shape face/blink', 'order face']);
});

test('two meshes with the same name are remembered separately', () => {
  const twins = (change = () => {}) => box((gltf) => {
    gltf.meshes.push(structuredClone(gltf.meshes[0]));
    change(gltf.meshes);
  });
  const lost = (change) => compare(contentsOf(twins()), contentsOf(twins(change))).lost.map(({ what }) => what);
  assert.deepEqual(lost(([first]) => first.extras.targetNames.reverse()), ['order face']);
  assert.deepEqual(lost(([, second]) => second.extras.targetNames.reverse()), ['order face (2)']);
});

test('a damaged list stops everything and stays as it is', () => {
  const { folder, check } = shelf({ 'box.glb': box() });
  writeFileSync(join(folder, 'models.json'), '{ <<<<<<< mine');
  const { code, text } = check(['--accept-new']);
  assert.equal(code, 2);
  assert.match(text, /is damaged, nothing was checked/);
  assert.equal(readFileSync(join(folder, 'models.json'), 'utf8'), '{ <<<<<<< mine');
});

test('a list that is no object or cannot be written ends without a stack trace', () => {
  const { folder, check } = shelf({ 'box.glb': box() });
  for (const text of ['null', '42', '[]']) {
    writeFileSync(join(folder, 'models.json'), text);
    assert.equal(check(['--accept-new']).code, 2, text);
  }
  const nowhere = check(['--accept-new', '--list', join(folder, 'nowhere/models.json')]);
  assert.equal(nowhere.code, 2);
  assert.match(nowhere.text, /the list cannot be written/);
});

test('JSON that is no glTF 2 is never put on the list', () => {
  const { folder, check, list } = shelf({});
  const path = join(folder, 'art/thing.gltf');
  for (const text of ['{}', '[]', 'null', '42', '"text"', '{"asset":{"version":"1.0"},"meshes":{}}']) {
    writeFileSync(path, text);
    const { code, text: printed } = check(['--accept-new']);
    assert.equal(code, 1, text);
    assert.match(printed, /FAULT cannot be read: (not a glTF file|glTF version 1\.0)/);
  }
  assert.throws(list);
});

test('names that JavaScript objects already know are remembered like any other', () => {
  for (const name of ['constructor', '__proto__', 'toString']) {
    const { check, put } = shelf({ 'box.glb': box((gltf) => (gltf.meshes[0].name = name)) });
    check(['--accept-new']);
    put('box.glb', box((gltf, part) => {
      gltf.meshes[0].name = name;
      delete part.targets;
    }));
    assert.match(check().text, new RegExp(`LOST shapes ${name} had 3 shape keys, now 0`));
  }
});

test('a name that ends in a space can be accepted as printed', () => {
  const { check, put } = shelf({ 'box.glb': box((gltf) => gltf.nodes.push({ name: 'tail ' })) });
  check(['--accept-new']);
  put('box.glb', box());
  assert.equal(check(['--accept-loss', 'node tail ']).code, 0);
});

test('a new model has to be accepted once, with its numbers in view', () => {
  const { check, list } = shelf({ 'box.glb': box() });
  const first = check();
  assert.equal(first.code, 1);
  assert.match(first.text, /NEW 1 node, 2 bones, 1 mesh, 3 shape keys, 1 material, 1 picture, 1 clip\. If/);
  assert.throws(list);
  assert.equal(check(['--accept-new']).code, 0);
  assert.deepEqual(Object.keys(list()), ['art/box.glb']);
  assert.deepEqual(check(), { code: 0, text: '1 models: fine' });
});

test('a broken new model does not get on the list', () => {
  const { check, list } = shelf({ 'box.glb': box(FAULTS['shape keys stored as whole numbers']) });
  assert.equal(check(['--accept-new']).code, 1);
  assert.throws(list);
});

test('added things are mentioned once and remembered from then on', () => {
  const { check, put } = shelf({ 'box.glb': box() });
  check(['--accept-new']);
  put('box.glb', box((gltf) => gltf.textures.push({ name: 'stripes', source: 0 })));
  const added = check();
  assert.equal(added.code, 0);
  assert.match(added.text, /added picture stripes/);
  assert.equal(check().text, '1 models: fine');
  put('box.glb', box());
  assert.match(check().text, /LOST picture stripes is gone/);
});

test('a loss passes only when every lost thing is named', () => {
  const { check, put } = shelf({ 'box.glb': box() });
  check(['--accept-new']);
  put('box.glb', box((gltf) => {
    gltf.textures = [];
    delete gltf.nodes[2].name;
  }));
  assert.equal(check().code, 1);
  assert.equal(check(['--accept-new']).code, 1);
  const half = check(['--accept-loss', 'picture dots']);
  assert.equal(half.code, 1);
  assert.match(half.text, /the list stays as it was/);
  assert.match(half.text, /LOST bone handle/);
  const wrong = check(['--accept-loss', 'picture dots, bone handle, bone lid']);
  assert.equal(wrong.code, 1);
  assert.match(wrong.text, /nothing called "bone lid" is missing/);
});

test('one model with a fault keeps the whole list as it was', () => {
  const { check, put, list } = shelf({ 'box.glb': box(), 'chest.glb': box() });
  check(['--accept-new']);
  const before = list();
  put('box.glb', box((gltf) => (gltf.textures = [])));
  put('chest.glb', box(FAULTS['Draco together with shape keys']));
  assert.equal(check(['--accept-loss', 'picture dots']).code, 1);
  assert.deepEqual(list(), before);
  put('chest.glb', box());
  assert.match(check(['--accept-loss', 'picture dots']).text, /2 models: fine, list updated/);
});

test('linked folders are searched, circles end, and skipped folders are not called lost', () => {
  const { folder, put, check, list } = shelf({ 'box.glb': box() });
  mkdirSync(join(folder, 'shared'));
  put('../shared/lamp.glb', box());
  symlinkSync(join(folder, 'shared'), join(folder, 'art/shared'));
  symlinkSync(join(folder, 'art'), join(folder, 'art/again'));
  check(['--accept-new']);
  assert.deepEqual(Object.keys(list()), ['art/box.glb', 'art/shared/lamp.glb']);
  mkdirSync(join(folder, 'art/.drafts'));
  put('.drafts/box.glb', box());
  check(['--accept-new'], {}, join(folder, 'art/.drafts'));
  assert.deepEqual(check(), { code: 0, text: '2 models: fine' });
});

test('losses named exactly are accepted, names with commas too', () => {
  const named = (name) => (gltf) => gltf.textures.push({ name, source: 0 });
  const { check, put } = shelf({ 'box.glb': box(named('red, blue')) });
  check(['--accept-new']);
  put('box.glb', box((gltf) => (gltf.textures = [])));
  assert.equal(check(['--accept-loss', 'picture red, blue', '--accept-loss', 'picture dots']).code, 0);
  assert.equal(check().code, 0);
});

test('a model that disappears is reported, but not when only one file is checked', () => {
  const { folder, check } = shelf({ 'box.glb': box(), 'chest.glb': box() });
  check(['--accept-new']);
  unlinkSync(join(folder, 'art/chest.glb'));
  assert.equal(check([], { WIELAND_FILES: `${join(folder, 'art/box.glb')} notes.md` }).code, 0);
  assert.match(check().text, /LOST file art\/chest\.glb/);
  assert.equal(check(['--accept-loss', 'file art/chest.glb']).code, 0);
  assert.equal(check().text, '1 models: fine');
});

test('edited files with spaces in their names are found among others', () => {
  const { folder, check } = shelf({ 'box.glb': box(), 'old box.glb': box(FAULTS['Draco together with shape keys']) });
  const edited = ['a b.md', 'gone box.glb', 'old box.glb', 'box.glb'].map((name) => join(folder, 'art', name)).join(' ');
  const { text } = check([], { WIELAND_FILES: edited });
  assert.match(text, /art\/old box\.glb: FAULT mesh face: Draco/);
  assert.match(text, /art\/box\.glb: NEW/);
  assert.match(text, /^2 models/m);
});

test('files that are no models, cut off or missing are never passed as fine', () => {
  const { folder, check } = shelf({ 'box.glb': box() });
  check(['--accept-new']);
  const path = join(folder, 'art/box.glb');
  const whole = readFileSync(path);
  writeFileSync(path, whole.subarray(0, whole.length - 8));
  assert.match(check().text, /FAULT cannot be read: cut off/);
  const endless = Buffer.from(whole);
  endless.writeUInt32LE(0xfffffff0, 12);
  writeFileSync(path, endless);
  assert.match(check().text, /FAULT cannot be read: cut off/);
  writeFileSync(path, 'version https://example.com/pointer\nsize 12345\n');
  assert.match(check().text, /FAULT cannot be read: not a GLB file/);
  assert.equal(check([], {}, join(folder, 'nowhere')).code, 2);
  mkdirSync(join(folder, 'empty'));
  assert.match(check([], {}, join(folder, 'empty')).text, /no models in/);
});

test('the command really runs, through a link and from another folder too', () => {
  const { folder } = shelf({ 'box.glb': box(FAULTS['Draco together with shape keys']) });
  const script = fileURLToPath(new URL('../../../templates/gltf-models/check-models.mjs', import.meta.url));
  symlinkSync(script, join(folder, 'check.mjs'));
  for (const start of [script, './check.mjs', 'check.mjs']) {
    const { status, stdout } = spawnSync(process.execPath, [start, 'art', '--list', 'models.json'], { cwd: folder, encoding: 'utf8' });
    assert.equal(status, 1, start);
    assert.match(stdout, /art\/box\.glb: FAULT mesh face: Draco/);
  }
});

test('names nobody may leave in a finished model', () => {
  const names = ['wheel', 'col-wheel', 'plank.001', 'plank.0010', 'proto-col-wheel', 'a+b'];
  const { check } = shelf({ 'box.glb': { ...box(), nodes: names.map((name) => ({ name })), meshes: [{ ...box().meshes[0], name: 'face.001' }] } });
  assert.equal(check(['--accept-new']).code, 0);
  const strict = check(['--forbid-names', 'col-*, *.###', '--forbid-names', 'a+b,slot-*']);
  assert.equal(strict.code, 1);
  assert.match(strict.text, /FAULT col-wheel: forbidden by "col-\*"/);
  assert.match(strict.text, /FAULT plank\.001: forbidden by "\*\.###"/);
  assert.match(strict.text, /FAULT a\+b: forbidden by "a\+b"/);
  assert.equal(strict.text.match(/FAULT/g).length, 3, strict.text);
  assert.equal(check(['--forbid-names', 'slot-*']).code, 0);
});

test('a newer engine is mentioned', () => {
  const { folder, check } = shelf({ 'box.glb': box() });
  const engine = join(folder, 'node_modules/@pixi/3d');
  mkdirSync(engine, { recursive: true });
  writeFileSync(join(engine, 'package.json'), '{"version":"0.2.1"}');
  assert.doesNotMatch(check(['--accept-new']).text, /installed/);
  writeFileSync(join(engine, 'package.json'), '{"version":"0.10.0"}');
  const newer = check();
  assert.equal(newer.code, 0);
  assert.match(newer.text, /0\.10\.0 is installed, this script was checked with 0\.2\.1/);
});

const samples = mkdtempSync(join(tmpdir(), 'gltf-samples-'));
folders.push(samples);
for (const { file, before, level, finding } of writeSamples(samples)) {
  test(`sample ${file}: ${level} ${finding}`, () => {
    const model = readModel(join(samples, file));
    const found = findingsOf(model).map((entry) => `${entry.level}: ${entry.text}`);
    const lost = before ? compare(contentsOf(readModel(join(samples, before))), contentsOf(model)).lost.map(({ what }) => what) : [];
    if (level === 'lost') assert.deepEqual({ found, lost }, { found: [], lost: [finding] });
    else if (level === 'nothing') assert.deepEqual({ found, lost }, { found: [], lost: [] });
    else {
      assert.equal(found.length, 1, found.join('\n'));
      assert.ok(found[0].startsWith(`${level}: ${finding}`), found[0]);
    }
  });
}
