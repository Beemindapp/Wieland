const PIXI = 'pixi.js';
const PIXI_3D = ['@pixi/3d', '@pixi/3d/extras'];
const PIXI_SOURCES = [PIXI, ...PIXI_3D, '@pixi/sound', 'pixi.js/html-source'];

const LEGACY_PACKAGES = new Set([
  'pixi3d',
  'pixi-sound',
  ...[
    'accessibility',
    'app',
    'assets',
    'compressed-textures',
    'core',
    'display',
    'events',
    'extensions',
    'extract',
    'filter-alpha',
    'filter-blur',
    'filter-color-matrix',
    'filter-displacement',
    'filter-fxaa',
    'filter-noise',
    'graphics',
    'graphics-extras',
    'mesh',
    'mesh-extras',
    'mixin-cache-as-bitmap',
    'mixin-get-child-by-name',
    'mixin-get-global-position',
    'particle-container',
    'prepare',
    'sprite',
    'sprite-animated',
    'sprite-tiling',
    'spritesheet',
    'text',
    'text-bitmap',
    'text-html',
  ].map((name) => `@pixi/${name}`),
]);

const V7_GRAPHICS = new Set([
  'beginFill',
  'endFill',
  'lineStyle',
  'beginTextureFill',
  'lineTextureStyle',
  'beginHole',
  'endHole',
  'drawCircle',
  'drawEllipse',
  'drawPolygon',
  'drawRect',
  'drawRoundedRect',
  'drawStar',
]);

const LEAVES = new Set([
  'AnimatedSprite',
  'BitmapText',
  'Graphics',
  'HTMLText',
  'Mesh',
  'MeshPlane',
  'MeshRope',
  'MeshSimple',
  'NineSliceSprite',
  'ParticleContainer',
  'PerspectiveMesh',
  'Sprite',
  'Text',
  'TilingSprite',
]);

const SOFT_MASKS = new Set(['Sprite', 'AnimatedSprite']);
const HARD_MASKS = new Set(['Text', 'BitmapText', 'HTMLText', 'TilingSprite', 'NineSliceSprite']);
const PICTURE_SOURCES = new Set([
  'TextureSource',
  'BufferImageSource',
  'CanvasSource',
  'CompressedSource',
  'CubeTextureSource',
  'ElementImageSource',
  'ExternalSource',
  'HTMLSource',
  'ImageSource',
  'VideoSource',
]);
const NODES = new Set([...LEAVES, 'Container', 'Container3D', 'Mesh3D', 'Model3D', 'Sprite3D']);
const TEXTS = new Set(['Text', 'HTMLText']);
const MATERIALS = new Set(['Material3D', 'FlatMaterial', 'PhongMaterial', 'ToonMaterial']);
const POINTER_EVENT = /^(?:global)?(?:pointer|mouse|touch|click|tap|rightclick|rightdown|rightup|wheel)/;
const ADDERS = new Set(['addChild', 'addChildAt', 'attach']);
const LIGHTS = new Set(['PointLight', 'SpotLight', 'DirectionalLight']);
const TRANSPARENT = new Set([
  'TSAsExpression',
  'TSNonNullExpression',
  'TSSatisfiesExpression',
  'ParenthesizedExpression',
  'ChainExpression',
]);

const isFunction = (node) =>
  node.type === 'FunctionDeclaration' ||
  node.type === 'FunctionExpression' ||
  node.type === 'ArrowFunctionExpression';

const unwrap = (node) => {
  let current = node;
  while (current && TRANSPARENT.has(current.type)) current = current.expression;
  return current;
};

const propertyName = (node) => {
  if (!node) return undefined;
  if (node.type === 'MemberExpression') {
    if (!node.computed) return node.property.name;
    return node.property.type === 'Literal' ? String(node.property.value) : undefined;
  }
  if (node.computed) return undefined;
  if (node.key?.type === 'Identifier') return node.key.name;
  return node.key?.type === 'Literal' ? String(node.key.value) : undefined;
};

const calledMethod = (node) => {
  const callee = unwrap(node?.callee);
  return node?.type === 'CallExpression' && callee?.type === 'MemberExpression'
    ? { object: unwrap(callee.object), name: propertyName(callee) }
    : undefined;
};

const isMathMin = (node) => {
  const call = calledMethod(node);
  return call?.object.type === 'Identifier' && call.object.name === 'Math' && call.name === 'min';
};

const literalOptions = (node) => {
  const options = unwrap(node.arguments[0]);
  if (options?.type !== 'ObjectExpression') return undefined;
  const entries = new Map();
  for (const property of options.properties) {
    const name = property.type === 'Property' ? propertyName(property) : undefined;
    if (name === undefined) return undefined;
    entries.set(name, property.value);
  }
  return entries;
};

const walk = (node, visit) => {
  if (!node || typeof node.type !== 'string') return;
  if (visit(node) === false) return;
  for (const key of Object.keys(node)) {
    if (key === 'parent') continue;
    const value = node[key];
    if (Array.isArray(value)) for (const child of value) walk(child, visit);
    else if (value && typeof value === 'object') walk(value, visit);
  }
};

const numberOf = (node) => {
  const value = unwrap(node);
  if (value?.type === 'Literal' && typeof value.value === 'number') return value.value;
  if (value?.type !== 'UnaryExpression' || value.operator !== '-') return undefined;
  const positive = numberOf(value.argument);
  return positive === undefined ? undefined : -positive;
};

const helpers = (context) => {
  const source = context.sourceCode;

  const variableOf = (identifier) => {
    for (let scope = source.getScope(identifier); scope; scope = scope.upper) {
      const found = scope.set.get(identifier.name);
      if (found) return found;
    }
    return undefined;
  };

  const importedName = (identifier, sources) => {
    if (identifier?.type !== 'Identifier') return undefined;
    const definition = variableOf(identifier)?.defs[0];
    if (definition?.type !== 'ImportBinding') return undefined;
    if (!sources.includes(definition.parent.source.value)) return undefined;
    const specifier = definition.node;
    return specifier.type === 'ImportSpecifier'
      ? (specifier.imported.name ?? specifier.imported.value)
      : undefined;
  };

  const constructed = (node, sources = PIXI_SOURCES) =>
    node?.type === 'NewExpression' ? importedName(unwrap(node.callee), sources) : undefined;

  const annotated = (annotation) => {
    const type = annotation?.typeAnnotation;
    return type?.type === 'TSTypeReference'
      ? importedName(type.typeName, PIXI_SOURCES)
      : undefined;
  };

  const chainRoot = (node) => {
    let current = unwrap(node);
    for (let call = calledMethod(current); call; call = calledMethod(current)) current = call.object;
    return current;
  };

  const classFromValue = (value) => {
    const direct = constructed(unwrap(value));
    if (direct) return direct;
    const root = constructed(chainRoot(value));
    return root === 'Graphics' ? root : undefined;
  };

  const classOfField = (node) => {
    const name = propertyName(node);
    let owner = node.parent;
    while (owner && owner.type !== 'ClassBody') owner = owner.parent;
    const field = owner?.body.find(
      (member) => member.type === 'PropertyDefinition' && !member.static && propertyName(member) === name,
    );
    return field ? (annotated(field.typeAnnotation) ?? classFromValue(field.value)) : undefined;
  };

  const soleDefinition = (identifier) => {
    const variable = variableOf(identifier);
    return variable?.defs.length === 1 ? { variable, definition: variable.defs[0] } : undefined;
  };

  const initialValue = (identifier) => {
    const found = soleDefinition(identifier);
    if (found?.definition.type !== 'Variable' || found.definition.node.id.type !== 'Identifier') return undefined;
    return found.variable.references.filter((reference) => reference.isWrite()).length === 1
      ? found.definition.node.init
      : undefined;
  };

  const classOf = (node) => {
    const target = chainRoot(node);
    if (!target) return undefined;
    if (target.type === 'NewExpression') return constructed(target);
    if (target.type === 'MemberExpression' && target.object.type === 'ThisExpression') return classOfField(target);
    if (target.type !== 'Identifier') return undefined;
    const found = soleDefinition(target);
    if (!found) return undefined;
    if (found.definition.type === 'Parameter') return annotated(found.definition.name?.typeAnnotation);
    if (found.definition.type !== 'Variable') return undefined;
    return annotated(found.definition.node.id.typeAnnotation) ?? classFromValue(initialValue(target));
  };

  const functionOf = (node) => {
    const target = unwrap(node);
    if (!target) return undefined;
    if (isFunction(target)) return target;
    if (target.type !== 'Identifier') return undefined;
    const definition = soleDefinition(target)?.definition;
    if (definition?.type === 'FunctionName') return definition.node;
    const value = unwrap(initialValue(target));
    return value && isFunction(value) ? value : undefined;
  };

  return { source, variableOf, importedName, constructed, chainRoot, classOf, functionOf, initialValue };
};

const isTicker = (node, tools) => {
  const target = unwrap(node);
  if (target?.type === 'Identifier') return target.name === 'ticker';
  if (target?.type !== 'MemberExpression') return false;
  const name = propertyName(target);
  if (name === 'ticker') return true;
  return (name === 'shared' || name === 'system') && tools.importedName(unwrap(target.object), [PIXI]) === 'Ticker';
};

const frameFunctions = (program, tools) => {
  const found = new Map();
  walk(program, (node) => {
    const call = calledMethod(node);
    if (call?.name === 'add' && isTicker(call.object, tools)) {
      const callback = tools.functionOf(node.arguments[0]);
      if (callback) found.set(callback, call.object);
    }
    if (node.type === 'AssignmentExpression' && propertyName(unwrap(node.left)) === 'onRender') {
      const callback = tools.functionOf(node.right);
      if (callback) found.set(callback, undefined);
    }
    if (node.type === 'Property' && propertyName(node) === 'onRender') {
      const callback = tools.functionOf(node.value);
      if (callback) found.set(callback, undefined);
    }
  });
  return found;
};

const everyFrame = (callback, visit) => {
  walk(callback.body, (node) => {
    if (isFunction(node)) return false;
    if (
      node.type === 'IfStatement' ||
      node.type === 'ConditionalExpression' ||
      node.type === 'SwitchStatement' ||
      node.type === 'LogicalExpression' ||
      node.type === 'CatchClause'
    ) {
      return false;
    }
    visit(node);
    return true;
  });
};

const usesPixi = (program) =>
  program.body.some(
    (statement) => statement.type === 'ImportDeclaration' && PIXI_SOURCES.includes(statement.source.value),
  );

const rule = (description, start) => ({
  meta: { type: 'problem', docs: { description } },
  create(context) {
    if (/[\\/]node_modules[\\/]/.test(context.filename)) return {};
    return start(context, (node, message) => context.report({ node, message }));
  },
});

const forPixi = (description, check) =>
  rule(description, (context, report) => ({
    Program(program) {
      if (usesPixi(program)) check(program, helpers(context), report);
    },
  }));

const noLegacyPackages = rule('Import pixi.js, never a v7 package', (_context, report) => {
  const check = (node) => {
    const name = node?.type === 'Literal' ? node.value : undefined;
    if (LEGACY_PACKAGES.has(name)) report(node, `${name} belongs to an older PixiJS`);
  };
  return {
    ImportDeclaration: (node) => check(node.source),
    ExportNamedDeclaration: (node) => check(node.source),
    ExportAllDeclaration: (node) => check(node.source),
    ImportExpression: (node) => check(node.source),
  };
});

const initOptions = forPixi('Options belong in app.init()', (program, tools, report) => {
  walk(program, (node) => {
    if (node.type === 'NewExpression' && node.arguments.length > 0 && tools.constructed(node, [PIXI]) === 'Application') {
      report(node, 'The Application constructor ignores its options');
    }
  });
});

const noV7Graphics = forPixi('Shape first, then fill or stroke', (program, tools, report) => {
  walk(program, (node) => {
    const call = calledMethod(node);
    if (call && V7_GRAPHICS.has(call.name) && tools.classOf(call.object) === 'Graphics') {
      report(unwrap(node.callee).property, `${call.name} is the v7 drawing API`);
    }
  });
});

const leafChildren = forPixi('Only containers hold children', (program, tools, report) => {
  walk(program, (node) => {
    const call = calledMethod(node);
    if (call?.name !== 'addChild' && call?.name !== 'addChildAt') return;
    const name = tools.classOf(call.object);
    if (LEAVES.has(name)) report(node, `${name} cannot hold children`);
  });
});

const POINTER_HANDLER = /^on(?:global)?(?:pointer|mouse|touch|click|tap|rightclick|rightdown|rightup|wheel)/;

const listensForPointer = (node) => {
  const call = calledMethod(node);
  if (call && ['on', 'once', 'addEventListener'].includes(call.name)) {
    const event = unwrap(node.arguments[0]);
    return event?.type === 'Literal' && POINTER_EVENT.test(String(event.value)) ? call.object : undefined;
  }
  if (node.type !== 'AssignmentExpression') return undefined;
  const left = unwrap(node.left);
  return POINTER_HANDLER.test(propertyName(left) ?? '') ? unwrap(left.object) : undefined;
};

const staysLocal = (variable, tools) =>
  variable.references.every((reference) => {
    if (reference.isWrite()) return reference.init === true;
    const node = reference.identifier;
    const parent = node.parent;
    if (parent.type === 'MemberExpression' && parent.object === node) {
      const name = propertyName(parent);
      return name !== undefined && name !== 'eventMode' && name !== 'interactive';
    }
    const call = calledMethod(parent);
    if (!call || !parent.arguments.includes(node)) return false;
    return ADDERS.has(call.name) || isTicker(call.object, tools);
  });

const isTexture = (node, tools) => {
  const value = unwrap(node);
  if (value?.type === 'AwaitExpression') return isTexture(value.argument, tools);
  if (value?.type === 'Identifier') {
    return tools.classOf(value) === 'Texture' || isTexture(tools.initialValue(value), tools);
  }
  const owner = calledMethod(value)?.object ?? (value?.type === 'MemberExpression' ? unwrap(value.object) : undefined);
  return ['Assets', 'Texture'].includes(tools.importedName(owner, [PIXI]));
};

const setsEventMode = (created, tools) => {
  if (created.arguments.length === 0) return false;
  const options = literalOptions(created);
  if (options) return options.has('eventMode') || options.has('interactive');
  return !isTexture(created.arguments[0], tools);
};

const stageIsLeftAlone = (program, tools) => {
  let alone = true;
  walk(program, (node) => {
    if (node.type === 'MemberExpression' && propertyName(node) === 'stage') {
      const parent = node.parent;
      const name = parent.type === 'MemberExpression' ? propertyName(parent) : undefined;
      if (name === undefined || name === 'eventMode' || name === 'interactive') alone = false;
    }
    const call = calledMethod(node);
    if (call?.name === 'init' && tools.classOf(call.object) === 'Application' && node.arguments.length > 0) {
      const options = literalOptions(node);
      if (!options || options.has('eventMode')) alone = false;
    }
    return alone;
  });
  return alone;
};

const setsEventModeOnOthers = (program, tools) => {
  let found = false;
  walk(program, (node) => {
    if (node.type === 'Identifier' && node.name === 'EventSystem') found = true;
    const left = node.type === 'AssignmentExpression' ? unwrap(node.left) : undefined;
    if (['eventMode', 'interactive'].includes(propertyName(left))) {
      const owner = unwrap(left.object);
      const value = owner.type === 'Identifier' ? unwrap(tools.initialValue(owner)) : owner;
      const known =
        owner.type === 'ThisExpression' ||
        value?.type === 'NewExpression' ||
        (value !== undefined && (propertyName(value) === 'stage' || tools.classOf(value) !== undefined));
      if (!known) found = true;
    }
    return !found;
  });
  return found;
};

const eventMode = forPixi('A listening object needs eventMode', (program, tools, report) => {
  if (setsEventModeOnOthers(program, tools)) return;
  const isNeverExported = (variable) => variable.defs[0].parent?.parent?.type !== 'ExportNamedDeclaration';
  walk(program, (node) => {
    const target = listensForPointer(node);
    const root = target && tools.chainRoot(target);
    if (root?.type === 'MemberExpression' && propertyName(root) === 'stage') {
      const app = unwrap(root.object);
      if (app.type !== 'Identifier' || tools.constructed(unwrap(tools.initialValue(app))) !== 'Application') return;
      const variable = tools.variableOf(app);
      if (isNeverExported(variable) && staysLocal(variable, tools) && stageIsLeftAlone(program, tools)) {
        report(node, 'The stage never receives pointer events');
      }
      return;
    }
    if (root?.type !== 'Identifier') return;
    const value = unwrap(tools.initialValue(root));
    const created = value && tools.chainRoot(value);
    const name = tools.constructed(created);
    if (!NODES.has(name) || (created !== value && name !== 'Graphics') || setsEventMode(created, tools)) return;
    const variable = tools.variableOf(root);
    if (isNeverExported(variable) && staysLocal(variable, tools)) {
      report(node, `${root.name} never receives pointer events`);
    }
  });
});

const assigns = (program, name) => {
  let found = false;
  walk(program, (node) => {
    if (node.type === 'AssignmentExpression' && propertyName(unwrap(node.left)) === name) found = true;
    return !found;
  });
  return found;
};

const animatesAlpha = (created, tools) => {
  const holder = created.parent;
  if (holder.type !== 'VariableDeclarator' || holder.id.type !== 'Identifier') return false;
  return tools.variableOf(holder.id).references.some((reference) => {
    const member = reference.identifier.parent;
    return (
      propertyName(member) === 'alpha' &&
      member.object === reference.identifier &&
      member.parent.type === 'AssignmentExpression' &&
      member.parent.left === member
    );
  });
};

const alphaMode = forPixi('alpha needs an alphaMode', (program, tools, report) => {
  walk(program, (node) => {
    if (!MATERIALS.has(tools.constructed(node, PIXI_3D))) return;
    const options = literalOptions(node);
    if (!options?.has('alpha') || options.has('alphaMode') || options.has('extraBits')) return;
    const alpha = unwrap(options.get('alpha'));
    if (alpha.type === 'Literal' && alpha.value === 1) return;
    if (!assigns(program, 'alphaMode') && !animatesAlpha(node, tools)) report(options.get('alpha'), 'alpha is ignored while alphaMode is opaque');
  });
});

const isBeingDestroyed = (node, view, tools) => {
  let owner = node.parent;
  while (owner && !isFunction(owner) && owner.type !== 'Program') owner = owner.parent;
  const name = tools.source.getText(view);
  let destroyed = false;
  walk(owner.type === 'Program' ? owner : owner.body, (inner) => {
    const call = calledMethod(inner);
    if (call?.name === 'destroy' && tools.source.getText(call.object) === name) destroyed = true;
    return !destroyed;
  });
  return destroyed;
};

const viewRoot = forPixi('view.root holds the camera', (program, tools, report) => {
  const isRoot = (node) => {
    const target = unwrap(node);
    return (
      target?.type === 'MemberExpression' &&
      propertyName(target) === 'root' &&
      tools.classOf(target.object) === 'View3D'
    );
  };
  const problems = [];
  let cameraReturns = false;
  walk(program, (node) => {
    const call = calledMethod(node);
    if (call?.name === 'removeChildren' && node.arguments.length === 0 && isRoot(call.object)) {
      if (!isBeingDestroyed(node, unwrap(call.object).object, tools)) problems.push(node);
    }
    if (call?.name === 'addChild' && isRoot(call.object)) {
      cameraReturns ||= node.arguments.some((argument) => propertyName(unwrap(argument)) === 'camera');
    }
    if (node.type === 'AssignmentExpression') {
      const left = unwrap(node.left);
      if (propertyName(left) === 'camera') cameraReturns = true;
      if (propertyName(left) === 'visible' && isRoot(left.object) && unwrap(node.right).value === false) {
        problems.push(node);
      }
    }
  });
  if (!cameraReturns) for (const node of problems) report(node, 'This takes the camera out of the scene');
});

const oneRender = forPixi('The application already renders every frame', (program, tools, report) => {
  const text = (node) => tools.source.getText(node);
  const removed = new Set();
  walk(program, (node) => {
    const call = calledMethod(node);
    const first = unwrap(node.arguments?.[0]);
    if (call?.name === 'remove' && isTicker(call.object, tools) && propertyName(first) === 'render') {
      removed.add(text(unwrap(first.object)));
    }
  });
  const flag = (body, owner) => {
    if (owner === undefined || removed.has(owner)) return;
    walk(body, (node) => {
      const call = calledMethod(node);
      if (call?.name === 'render' && node.arguments.length === 0 && text(call.object) === owner) {
        report(node, 'This draws the frame a second time');
      }
    });
  };
  const ownerOf = (ticker) => {
    const target = unwrap(ticker);
    return target?.type === 'MemberExpression' && propertyName(target) === 'ticker' ? text(unwrap(target.object)) : undefined;
  };
  for (const [callback, ticker] of frameFunctions(program, tools)) flag(callback.body, ownerOf(ticker));
  walk(program, (node) => {
    if (!isFunction(node)) return;
    let owner;
    walk(node.body, (inner) => {
      if (isFunction(inner)) return false;
      const call = calledMethod(inner);
      if (call?.name === 'update' && isTicker(call.object, tools)) owner = ownerOf(call.object);
      return true;
    });
    flag(node.body, owner);
  });
});

const frameAllocation = forPixi('Reuse objects in the frame loop', (program, tools, report) => {
  for (const callback of frameFunctions(program, tools).keys()) {
    everyFrame(callback, (node) => {
      const name = tools.constructed(node);
      if (name) report(node, `A new ${name} every frame`);
    });
  }
});

const frameRedraw = forPixi('Do not rebuild a drawing or a text every frame', (program, tools, report) => {
  for (const callback of frameFunctions(program, tools).keys()) {
    everyFrame(callback, (node) => {
      const call = calledMethod(node);
      if (call?.name === 'clear' && tools.classOf(call.object) === 'Graphics') {
        report(node, 'This rebuilds the drawing every frame');
      }
      const left = node.type === 'AssignmentExpression' ? unwrap(node.left) : undefined;
      if (propertyName(left) === 'text' && TEXTS.has(tools.classOf(left.object))) {
        report(node, 'This draws and uploads the text every frame');
      }
    });
  }
});

const isPixelRatio = (node) =>
  node.type === 'Identifier' &&
  node.name === 'devicePixelRatio' &&
  !(node.parent.type === 'Property' && node.parent.key === node);

const capResolution = forPixi('Give devicePixelRatio an upper limit', (program, tools, report) => {
  const uncapped = (value, depth = 0) => {
    let found = false;
    walk(value, (node) => {
      if (isMathMin(node) || isFunction(node)) return false;
      if (isPixelRatio(node)) found = true;
      else if (node.type === 'Identifier' && depth === 0 && node.parent.type !== 'MemberExpression') {
        const initial = tools.initialValue(node);
        if (initial && uncapped(initial, 1)) found = true;
      }
      return !found;
    });
    return found;
  };
  walk(program, (node) => {
    let value;
    if (node.type === 'Property' && propertyName(node) === 'resolution') value = node.value;
    if (node.type === 'AssignmentExpression' && propertyName(unwrap(node.left)) === 'resolution') value = node.right;
    const call = calledMethod(node);
    if (call?.name === 'resize' && propertyName(call.object) === 'renderer') value = node.arguments[2];
    if (value && uncapped(value)) report(value, 'devicePixelRatio has no upper limit here');
  });
});

const capTimeStep = forPixi('elapsedMS has no upper limit', (program, tools, report) => {
  const outermost = (node) => {
    let outer = node;
    while (outer.parent.type === 'BinaryExpression' || TRANSPARENT.has(outer.parent.type)) {
      if (outer.parent.operator === '/' && outer.parent.right === outer) return outer;
      outer = outer.parent;
    }
    return outer;
  };
  const accumulates = (node) => {
    const outer = outermost(node);
    return (
      outer.parent.type === 'AssignmentExpression' &&
      outer.parent.right === outer &&
      ['+=', '-='].includes(outer.parent.operator)
    );
  };
  walk(program, (node) => {
    if (node.type !== 'MemberExpression' || propertyName(node) !== 'elapsedMS') return;
    const object = unwrap(node.object);
    if (!isTicker(object, tools) && tools.classOf(object) !== 'Ticker') return;
    const holder = outermost(node).parent;
    const variable =
      holder.type === 'VariableDeclarator' && holder.id.type === 'Identifier' ? tools.variableOf(holder.id) : undefined;
    if (accumulates(node) || variable?.references.some((reference) => accumulates(reference.identifier))) {
      report(node, 'After a pause this is as long as the pause');
    }
  });
});

const globalMipmaps = forPixi('Mipmaps for everything leave a 3D view empty', (program, tools, report) => {
  const isDefaults = (node) => {
    const target = unwrap(node);
    return (
      target?.type === 'MemberExpression' &&
      propertyName(target) === 'defaultOptions' &&
      tools.importedName(unwrap(target.object), [PIXI]) === 'TextureSource'
    );
  };
  const isTrue = (node) => unwrap(node)?.type === 'Literal' && unwrap(node).value === true;
  walk(program, (node) => {
    if (node.type === 'AssignmentExpression' && node.operator === '=' && isTrue(node.right)) {
      const target = unwrap(node.left);
      if (propertyName(target) === 'autoGenerateMipmaps' && isDefaults(target.object)) report(node, 'This also reaches the data textures of the 3D view');
    }
    const call = calledMethod(node);
    if (call?.name === 'assign' && call.object.name === 'Object' && isDefaults(node.arguments[0])) {
      for (const source of node.arguments.slice(1).map(unwrap)) {
        const entry = source.type === 'ObjectExpression' && source.properties.find((property) => propertyName(property) === 'autoGenerateMipmaps');
        if (entry && isTrue(entry.value)) report(entry, 'This also reaches the data textures of the 3D view');
      }
    }
  });
});

const toonHighlight = forPixi('specularSize 0 still draws a highlight', (program, tools, report) => {
  const isZero = (node) => unwrap(node)?.type === 'Literal' && unwrap(node).value === 0;
  walk(program, (node) => {
    if (tools.constructed(node, PIXI_3D) === 'ToonMaterial') {
      const options = unwrap(node.arguments[0]);
      if (options?.type !== 'ObjectExpression') return;
      const last = options.properties.findLast((property) => property.type !== 'Property' || property.computed || propertyName(property) === 'specularSize');
      if (last?.type === 'Property' && !last.computed && isZero(last.value)) report(last, 'A small bright dot stays');
    }
    if (node.type === 'AssignmentExpression' && node.operator === '=' && isZero(node.right)) {
      const target = unwrap(node.left);
      if (propertyName(target) === 'specularSize' && tools.classOf(target.object) === 'ToonMaterial') report(node, 'A small bright dot stays');
    }
  });
});

const spriteFromSource = forPixi('A sprite shows a texture, not a source', (program, tools, report) => {
  walk(program, (node) => {
    if (tools.constructed(node, [PIXI]) !== 'Sprite') return;
    const name = tools.classOf(node.arguments[0]);
    if (PICTURE_SOURCES.has(name)) report(node, `${name} is not a texture, the sprite stays empty`);
  });
});

const softMask = forPixi('Only a Sprite makes a soft mask', (program, tools, report) => {
  const check = (mask, channel) => {
    const name = tools.classOf(mask);
    if (HARD_MASKS.has(name)) report(mask, `${name} as a mask is a hard rectangle`);
    else if (channel && channel !== 'red' && (name === 'Container' || LEAVES.has(name)) && !SOFT_MASKS.has(name)) {
      report(mask, `channel does nothing when the mask is ${name}`);
    }
  };
  walk(program, (node) => {
    if (node.type === 'AssignmentExpression' && node.operator === '=' && propertyName(unwrap(node.left)) === 'mask') check(node.right);
    const isSetMask = calledMethod(node)?.name === 'setMask';
    if (!isSetMask && !NODES.has(tools.constructed(node, [PIXI]))) return;
    const options = literalOptions(node);
    if (!options?.has('mask')) return;
    const channel = unwrap(options.get('channel'));
    check(options.get('mask'), isSetMask && channel?.type === 'Literal' ? channel.value : undefined);
  });
});

const gradientDirection = forPixi('A gradient that runs backwards is drawn wrong', (program, tools, report) => {
  const point = (node, missing) => {
    if (!node) return missing;
    const place = unwrap(node);
    if (place.type !== 'ObjectExpression' || place.properties.length !== 2) return undefined;
    const [x, y] = ['x', 'y'].map((axis) => numberOf(place.properties.find((property) => propertyName(property) === axis)?.value));
    return x === undefined || y === undefined ? undefined : [x, y];
  };
  const word = (node, missing) => (node ? unwrap(node).value : missing);
  walk(program, (node) => {
    if (tools.constructed(node, [PIXI]) !== 'FillGradient') return;
    const options = literalOptions(node);
    const numbers = node.arguments.slice(0, 4).map(numberOf);
    const [start, end] = options
      ? [point(options.get('start'), [0, 0]), point(options.get('end'), [0, 1])]
      : numbers.length === 4 && !numbers.includes(undefined)
        ? [numbers.slice(0, 2), numbers.slice(2)]
        : [];
    if (!start || !end || word(options?.get('type'), 'linear') !== 'linear') return;
    const wrap = word(options?.get('wrapMode'), 'clamp-to-edge');
    const [dx, dy] = [end[0] - start[0], end[1] - start[1]];
    if (wrap === 'clamp-to-edge' && dx * dy < 0) report(node, 'It is drawn along the other diagonal');
    if (['repeat', 'mirror-repeat'].includes(wrap) && (dx < 0 || dy < 0)) report(node, `With wrapMode ${wrap} it is drawn from end to start`);
  });
});

const enclosing = (node, isWanted) => {
  let current = node.parent;
  while (current && !isWanted(current)) current = current.parent;
  return current;
};

const BRANCHES = new Set(['IfStatement', 'ConditionalExpression', 'LogicalExpression', 'SwitchCase', 'CatchClause']);

const darkLight = forPixi('A light at strength 0 costs as much as a bright one', (program, tools, report) => {
  const viewsAskedForTheirLights = new Set();
  const dark = [];
  const text = (node) => tools.source.getText(unwrap(node));
  walk(program, (node) => {
    if (node.type === 'MemberExpression' && propertyName(node) === 'lights') viewsAskedForTheirLights.add(text(node.object));
    if (node.type !== 'VariableDeclarator') return;
    if (node.id.type === 'ObjectPattern' && node.init && node.id.properties.some((property) => propertyName(property) === 'lights')) {
      viewsAskedForTheirLights.add(text(node.init));
    }
    const created = unwrap(node.init);
    if (node.id.type !== 'Identifier' || !LIGHTS.has(tools.constructed(created, PIXI_3D))) return;
    const options = unwrap(created.arguments[0]);
    if (options?.type !== 'ObjectExpression' || options.properties.some((property) => property.type !== 'Property' || property.computed)) return;
    if (options.properties.some((property) => propertyName(property) === 'visible')) return;
    const strength = options.properties.find((property) => propertyName(property) === 'intensity');
    if (strength && numberOf(strength.value) === 0) dark.push({ created, strength, variable: tools.variableOf(node.id) });
  });
  const staysDarkInTheView = (reference, bornIn, views) => {
    if (reference.isWrite()) return reference.init === true;
    const node = reference.identifier;
    const parent = node.parent;
    if (parent.type === 'MemberExpression' && parent.object === node) {
      const name = propertyName(parent);
      if (name === undefined || name === 'visible' || name === 'parent') return false;
      if (parent.parent.type === 'CallExpression' && parent.parent.callee === parent) return name === 'lookAt';
      const isLitAtOnce = name === 'intensity' && parent.parent.type === 'AssignmentExpression' && enclosing(parent, isFunction) === bornIn;
      return !isLitAtOnce;
    }
    const call = calledMethod(parent);
    if (call?.name !== 'addChild' || !parent.arguments.includes(node) || propertyName(call.object) !== 'root') return false;
    if (BRANCHES.has(enclosing(parent, (outer) => isFunction(outer) || BRANCHES.has(outer.type))?.type)) return false;
    views.add(text(call.object.object));
    return true;
  };
  for (const { created, strength, variable } of dark) {
    const views = new Set();
    const bornIn = enclosing(created, isFunction);
    if (!variable.references.every((reference) => staysDarkInTheView(reference, bornIn, views))) continue;
    if (views.size === 0 || [...views].some((view) => viewsAskedForTheirLights.has(view))) continue;
    report(strength, 'It takes one of 32 places and is still calculated for every pixel it reaches');
  }
});

const pinRenderer = forPixi('A shader for WebGL only needs a pinned renderer', (program, tools, report) => {
  const shaders = [];
  let unpinned = false;
  walk(program, (node) => {
    const call = calledMethod(node);
    const isFrom = call?.name === 'from' && ['Shader', 'Filter'].includes(tools.importedName(call.object, [PIXI]));
    const isNew = ['Shader', 'Filter'].includes(tools.constructed(node, [PIXI]));
    if (isFrom || isNew) {
      const options = literalOptions(node);
      const [webgl, webgpu] = isFrom ? ['gl', 'gpu'] : ['glProgram', 'gpuProgram'];
      if (options?.has(webgl) && !options.has(webgpu)) shaders.push(node);
    }
    if (call?.name === 'init' && tools.classOf(call.object) === 'Application') {
      const options = node.arguments.length > 0 ? literalOptions(node) : new Map();
      const preference = unwrap(options?.get('preference'));
      if (options && (!preference || preference.type === 'Literal')) unpinned = true;
    }
  });
  if (unpinned) for (const node of shaders) report(node, 'WebGPU stays a fallback and cannot run this shader');
});

export default {
  meta: { name: 'wieland-pixi' },
  rules: {
    'alpha-mode': alphaMode,
    'cap-resolution': capResolution,
    'cap-time-step': capTimeStep,
    'dark-light': darkLight,
    'event-mode': eventMode,
    'frame-allocation': frameAllocation,
    'frame-redraw': frameRedraw,
    'global-mipmaps': globalMipmaps,
    'gradient-direction': gradientDirection,
    'init-options': initOptions,
    'leaf-children': leafChildren,
    'no-legacy-packages': noLegacyPackages,
    'no-v7-graphics': noV7Graphics,
    'one-render': oneRender,
    'pin-renderer': pinRenderer,
    'soft-mask': softMask,
    'sprite-from-source': spriteFromSource,
    'toon-highlight': toonHighlight,
    'view-root': viewRoot,
  },
};
