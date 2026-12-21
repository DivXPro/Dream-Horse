// DreamBird Workbench · Apache-2.0 · generated from src/scene/collaboration/protocol.ts
var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => {
  __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
  return value;
};

// src/scene/modeling/expressions.ts
var BindingError = class extends Error {
  constructor(id, field, reason) {
    super(`${id}.${field}: ${reason}`);
    this.id = id;
    this.field = field;
  }
};
var openingFields = ["width", "height", "centerX", "bottom"];
function parse({ id, field, expression }) {
  if (typeof expression !== "string" || expression.length > 128)
    throw new BindingError(id, field, "expected up to 128 characters");
  const program = [];
  let pos = 0;
  function peek() {
    while (/\s/.test(expression.charAt(pos)))
      pos++;
    return expression.charAt(pos);
  }
  function atom() {
    const token = peek();
    if (token === "(") {
      pos++;
      sum();
      if (peek() !== ")")
        throw new BindingError(id, field, `missing ) at ${pos}`);
      pos++;
    } else if (token === "+" || token === "-") {
      pos++;
      atom();
      if (token === "-")
        program.push("negative");
    } else {
      const match = /^(?:[a-zA-Z]\w*\.[a-zA-Z]\w*|\d+(?:\.\d+)?|\.\d+)/.exec(
        expression.slice(pos)
      );
      if (!match)
        throw new BindingError(id, field, `expected value at ${pos}`);
      pos += match[0].length;
      program.push(/^[a-zA-Z]/.test(match[0]) ? match[0] : Number(match[0]));
    }
  }
  function product() {
    atom();
    while (peek() === "*" || peek() === "/") {
      const op = expression[pos++];
      atom();
      program.push(op);
    }
  }
  function sum() {
    product();
    while (peek() === "+" || peek() === "-") {
      const op = expression[pos++];
      product();
      program.push(op);
    }
  }
  sum();
  if (peek())
    throw new BindingError(id, field, `unexpected token at ${pos}`);
  return program;
}
function evaluateBindings(shape, size) {
  const bindings = shape.bindings;
  if (bindings === void 0)
    return shape;
  if (shape.kind !== "box")
    throw new BindingError(shape.kind, "bindings", "expected a box");
  if (!Array.isArray(bindings) || !bindings.length || bindings.length > 64)
    throw new BindingError("box", "bindings", "expected 1 to 64 bindings");
  const values = /* @__PURE__ */ new Map();
  for (const cut of shape.openings ?? [])
    for (const field of openingFields)
      values.set(`${cut.id}.${field}`, cut[field]);
  if (shape.bevel !== void 0)
    values.set("bevel.width", shape.bevel);
  const programs = /* @__PURE__ */ new Map();
  for (const binding of bindings) {
    if (!binding || typeof binding.id !== "string" || typeof binding.field !== "string" || Object.keys(binding).length !== 3)
      throw new BindingError("box", "bindings", "invalid binding");
    const { id, field } = binding;
    const name = `${id}.${field}`;
    if (!values.has(name))
      throw new BindingError(id, field, "unknown target");
    if (programs.has(name))
      throw new BindingError(id, field, "duplicate target");
    programs.set(name, { binding, code: parse(binding) });
  }
  for (const field of ["width", "height", "depth"])
    values.set(`box.${field}`, size?.[field] ?? NaN);
  const path = [];
  function resolve(name) {
    const program = programs.get(name);
    if (!program)
      return values.get(name);
    const {
      binding: { id, field },
      code
    } = program;
    if (path.includes(name))
      throw new BindingError(
        id,
        field,
        `cyclic reference: ${[...path, name].join(" -> ")}`
      );
    path.push(name);
    const stack = [];
    for (const token of code) {
      if (typeof token === "number")
        stack.push(token);
      else if (token === "negative")
        stack.push(-stack.pop());
      else if (token.length === 1) {
        const b = stack.pop(), a = stack.pop();
        if (token === "/" && b === 0)
          throw new BindingError(id, field, "division by zero");
        stack.push(
          token === "+" ? a + b : token === "-" ? a - b : token === "*" ? a * b : a / b
        );
      } else {
        if (!values.has(token))
          throw new BindingError(id, field, `unknown parameter ${token}`);
        stack.push(resolve(token));
      }
      if (size && !Number.isFinite(stack.at(-1)))
        throw new BindingError(id, field, "non-finite result");
    }
    path.pop();
    const result = stack[0];
    if ((size || !Number.isNaN(result)) && (Math.abs(result) > 1e4 || field !== "centerX" && result < 1e-3 && !(field === "bottom" && result === 0)))
      throw new BindingError(id, field, "result out of range");
    values.set(name, result);
    programs.delete(name);
    return result;
  }
  for (const name of programs.keys())
    resolve(name);
  if (!size)
    return shape;
  const next = { ...shape };
  if (shape.bevel !== void 0)
    next.bevel = values.get("bevel.width");
  if (shape.openings)
    next.openings = shape.openings.map((cut) => {
      const updated = { ...cut };
      for (const field of openingFields)
        updated[field] = values.get(`${cut.id}.${field}`);
      return updated;
    });
  return next;
}

// src/scene/modeling/editableRecord.ts
function validTopology(value) {
  const m = value;
  const known = (item, keys) => Object.keys(item).every((k) => keys.includes(k));
  if (!m || !known(m, [
    "version",
    "generation",
    "nextId",
    "vertices",
    "edges",
    "faces"
  ]) || m.version !== 1 || !Number.isSafeInteger(m.generation) || m.generation < 0 || !Number.isInteger(m.nextId) || m.nextId < 1 || m.nextId > 4294967295 || !Array.isArray(m.vertices) || !Array.isArray(m.edges) || !Array.isArray(m.faces) || m.vertices.length > 49152 || m.edges.length > 49152 || m.faces.length > 16384)
    return false;
  const ids = /* @__PURE__ */ new Set(), vertices = /* @__PURE__ */ new Set(), pairs = /* @__PURE__ */ new Set();
  const take = (id) => Number.isInteger(id) && id > 0 && id < m.nextId && !ids.has(id) && !!ids.add(id);
  const vector3 = (a, n) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
  for (const v of m.vertices) {
    if (!v || !known(v, ["id", "position", "color", "weights"]) || v.color !== void 0 && !vector3(v.color, 4) || v.weights !== void 0 && (!Array.isArray(v.weights) || !v.weights.every(Number.isFinite)) || !take(v.id) || !vector3(v.position, 3) || v.position.some((x) => Math.abs(x) > 1e5))
      return false;
    vertices.add(v.id);
  }
  const pair = (a, b) => a < b ? a + ":" + b : b + ":" + a;
  for (const e of m.edges) {
    if (!e || !known(e, ["id", "vertices", "sharp", "seam", "crease"]) || e.sharp !== void 0 && typeof e.sharp !== "boolean" || e.seam !== void 0 && typeof e.seam !== "boolean" || e.crease !== void 0 && !Number.isFinite(e.crease) || !take(e.id) || !vector3(e.vertices, 2))
      return false;
    const [a, b] = e.vertices;
    if (a === b || !vertices.has(a) || !vertices.has(b) || pairs.has(pair(a, b)))
      return false;
    pairs.add(pair(a, b));
  }
  let triangles = 0;
  for (const face of m.faces) {
    if (!face || !known(face, [
      "id",
      "vertices",
      "material",
      "smooth",
      "tags",
      "source",
      "uv",
      "normals",
      "colors"
    ]) || face.material !== void 0 && (!Number.isInteger(face.material) || face.material < 0 || face.material > 4294967295) || face.smooth !== void 0 && typeof face.smooth !== "boolean" || face.source !== void 0 && typeof face.source !== "string" || face.tags !== void 0 && (!Array.isArray(face.tags) || !face.tags.every((t) => typeof t === "string")) || !take(face.id) || !Array.isArray(face.vertices))
      return false;
    const ring = face.vertices;
    if (ring.length < 3 || new Set(ring).size !== ring.length || (triangles += ring.length - 2) > 16384)
      return false;
    if (!ring.every(
      (a, i) => vertices.has(a) && pairs.has(pair(a, ring[(i + 1) % ring.length]))
    ))
      return false;
    for (const [attr, width] of [
      [face.uv, 2],
      [face.normals, 3],
      [face.colors, 4]
    ]) {
      if (attr !== void 0 && (!Array.isArray(attr) || attr.length !== ring.length || !attr.every((c) => vector3(c, width))))
        return false;
    }
  }
  return true;
}

// src/scene/modeling/recipes.ts
var recipe = (group, name, template, fields2 = {}) => ({ group, name, template, fields: fields2 });
var recipes = [
  recipe("primitive", "cyl", "cyl({radius}, {height})", {
    radius: "0.5",
    height: "1"
  }),
  recipe("primitive", "cone", "cone({radius}, {top}, {height})", {
    radius: "0.5",
    top: "0",
    height: "1"
  }),
  recipe("primitive", "sphere", "sphere({radius})", { radius: "0.5" }),
  recipe("primitive", "icosphere", "icosphere({radius}, subdiv={levels})", {
    radius: "0.5",
    levels: "1"
  }),
  recipe("primitive", "torus", "torus({radius}, {tube})", {
    radius: "0.5",
    tube: "0.1"
  }),
  recipe("primitive", "pipe", "pipe({outer}, {inner}, {height})", {
    outer: "0.5",
    inner: "0.4",
    height: "1"
  }),
  recipe(
    "primitive",
    "gear",
    "gear({teeth}, module={module}, h={height}, bore={bore})",
    { teeth: "16", module: "0.05", height: "0.1", bore: "0.1" }
  ),
  recipe("primitive", "thread", "thread({inner}, {outer}, {pitch}, {turns})", {
    inner: "0.4",
    outer: "0.5",
    pitch: "0.2",
    turns: "3"
  }),
  recipe(
    "primitive",
    "text3d",
    "text3d({text}, height={height}, depth={depth})",
    { text: '"TEXT"', height: "0.5", depth: "0.1" }
  ),
  recipe(
    "profile",
    "extrude2d",
    "extrude2d({profile}, 0, {height}, holes={holes})",
    {
      profile: "[(-1,-1),(1,-1),(1,1),(-1,1)]",
      height: "0.5",
      holes: "[[(-0.3,-0.3),(-0.3,0.3),(0.3,0.3),(0.3,-0.3)]]"
    }
  ),
  recipe("profile", "loft", "loft({sections}, segs={segments})", {
    sections: "[(0,[(-1,-1),(1,-1),(1,1),(-1,1)]),(1,[(0,-0.5),(0.5,0.5),(-0.5,0.5)])]",
    segments: "24"
  }),
  recipe(
    "profile",
    "sweep",
    "sweep({profile}, {path}, twist={angle}, scale_end={scaleEnd}, closed={closed})",
    {
      profile: "[(-0.1,-0.1),(0.1,-0.1),(0.1,0.1),(-0.1,0.1)]",
      path: "[(0,0,0),(0,0,1),(0.5,0,2)]",
      angle: "45",
      scaleEnd: "1",
      closed: "false"
    }
  ),
  recipe(
    "modify",
    "bisect",
    "base | bisect(normal={normal}, offset={offset}, clear_inner={clear})",
    { normal: "(0,0,1)", offset: "0.5", clear: "false" }
  ),
  recipe(
    "modify",
    "subsurf",
    "base | subsurf(levels={levels}, crease={crease})",
    { levels: "1", crease: "false" }
  ),
  recipe("modify", "solidify", "base | solidify({thickness})", {
    thickness: "0.1"
  }),
  ...["bend", "twist", "taper"].map(
    (name) => recipe(
      "deform",
      name,
      `base | deform("${name}", axis={axis}, ${name === "taper" ? "factor" : "angle"}={amount}, subdivs={segments})`,
      { amount: name === "taper" ? "0.5" : "45", segments: "8", axis: '"z"' }
    )
  ),
  recipe(
    "deform",
    "curve",
    'base | deform("curve", axis={axis}, path={path})',
    {
      path: "[(0,0,0),(0,0,1),(1,0,2)]",
      axis: '"z"'
    }
  ),
  recipe("deform", "lattice", 'base | deform("lattice", corners={corners})', {
    corners: "[(-1,-1,-1),(1,-1,-1),(-1,1,-1),(1,1,-1),(-1,-1,1),(1,-1,1),(-1,1,1),(1,1,1)]"
  }),
  recipe("surface", "decimate", "base | decimate(ratio={ratio})", {
    ratio: "0.5"
  }),
  recipe("surface", "remesh", "base | remesh(voxel_size={size})", {
    size: "0.05"
  }),
  recipe("surface", "unwrap", "base | unwrap(angle={angle}, margin={margin})", {
    angle: "45",
    margin: "0.01"
  }),
  recipe("surface", "smooth", "base | smooth({angle}, weighted={weighted})", {
    angle: "35",
    weighted: "true"
  }),
  recipe("surface", "flat", "base | flat()"),
  recipe(
    "selection",
    "bevel",
    "base | bevel({edges}, {width}, segs={segments})",
    { edges: '"top_rim"', width: "0.05", segments: "1" }
  ),
  recipe("selection", "extrude", "base | extrude({faces}, {depth})", {
    faces: '"top"',
    depth: "0.1"
  }),
  recipe(
    "selection",
    "inset",
    "base | inset({faces}, {amount}, depth={depth})",
    { faces: '"top"', amount: "0.1", depth: "0" }
  ),
  recipe("surface", "mat", "base | mat({name}, color={color}, faces={faces})", {
    name: '"material"',
    color: "(0.5,0.5,0.5)",
    faces: '"all"'
  }),
  recipe("surface", "vcolor", "base | vcolor(color={color})", {
    color: "(0.5,0.5,0.5)"
  }),
  recipe(
    "modify",
    "cut",
    "base | cut(cyl({radius}, {height}), at={positions})",
    { radius: "0.1", height: "2", positions: "[(-0.25,0,0),(0.25,0,0)]" }
  )
];
var segmentedPrimitives = ["cyl", "cone", "sphere", "torus", "pipe"];
function hasFileAccess(code) {
  return /\b(?:load|load_scene|load_solid|import)\s*\(/i.test(
    code.replace(/#[^\n]*/g, "")
  );
}
function parseOperationValue(source) {
  let json = "", quoted = false, escaped = false;
  for (const c of source) {
    if (quoted) {
      json += c;
      if (escaped)
        escaped = false;
      else if (c === "\\")
        escaped = true;
      else if (c === '"')
        quoted = false;
    } else if (c === '"') {
      quoted = true;
      json += c;
    } else if (c === "(")
      json += "[";
    else if (c === ")")
      json += "]";
    else
      json += c;
  }
  return JSON.parse(json);
}
var number = (v) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 1e4;
var vector = (v, n) => Array.isArray(v) && v.length === n && v.every(number);
var points = (v, n, min = 2) => Array.isArray(v) && v.length >= min && v.length <= 128 && v.every((p) => vector(p, n));
var faceSelectors = [
  "top",
  "bottom",
  "front",
  "back",
  "left",
  "right",
  "sides",
  "all"
];
var edgeSelectors = [
  "vertical",
  "horizontal",
  "top_rim",
  "bottom_rim",
  "outer_rim",
  "sharp",
  "boundary",
  "all"
];
function validParameter(op, key, value, sample) {
  if (key === "axis")
    return typeof value === "string" && ["x", "y", "z"].includes(value);
  if (key === "crease" && op === "subsurf")
    return typeof value === "boolean" || number(value) && value >= 0 && value <= 180;
  if (key === "faces")
    return typeof value === "string" && faceSelectors.includes(value);
  if (key === "edges")
    return typeof value === "string" && (edgeSelectors.includes(value) || /^sharp:(?:\d{1,3})(?:\.\d+)?$/.test(value));
  if (key === "text" || key === "name")
    return typeof value === "string" && value.length <= 128 && !/[\x00-\x1f]/.test(value);
  if (key === "profile")
    return points(value, 2, 3);
  if (key === "holes")
    return Array.isArray(value) && value.length <= 32 && value.every((p) => points(p, 2, 3));
  if (key === "path")
    return points(value, 3);
  if (key === "positions")
    return points(value, 3, 1);
  if (key === "normal" || key === "color")
    return vector(value, 3) && (key !== "normal" || value.some((x) => x !== 0)) && (key !== "color" || value.every((x) => x >= 0 && x <= 1));
  if (key === "corners")
    return Array.isArray(value) && value.length === 8 && value.every((p) => vector(p, 3));
  if (key === "sections")
    return Array.isArray(value) && value.length >= 2 && value.length <= 64 && value.every(
      (p) => Array.isArray(p) && p.length === 2 && number(p[0]) && points(p[1], 2, 3)
    );
  if (typeof sample === "boolean")
    return typeof value === "boolean";
  if (typeof sample !== "number" || !number(value))
    return false;
  if (["segments", "levels", "teeth", "turns"].includes(key))
    return Number.isInteger(value) && value >= (key === "levels" ? 0 : 1) && value <= 128;
  if ([
    "radius",
    "height",
    "tube",
    "outer",
    "inner",
    "module",
    "pitch",
    "thickness",
    "width",
    "size",
    "scaleEnd"
  ].includes(key))
    return value > 0;
  if (["top", "bore", "margin"].includes(key))
    return value >= 0;
  if (key === "ratio")
    return value > 0 && value <= 1;
  return true;
}
function validOperation(value) {
  if (!value || value.kind !== "operation" || typeof value.op !== "string")
    return false;
  const item = recipes.find((r) => r.name === value.op);
  if (!item || !value.params || typeof value.params !== "object" || Array.isArray(value.params))
    return false;
  const keys = Object.keys(item.fields);
  if (segmentedPrimitives.includes(value.op) && value.params.segments !== void 0) {
    if (typeof value.params.segments !== "number" || !Number.isInteger(value.params.segments) || value.params.segments < 3 || value.params.segments > 128)
      return false;
    keys.push("segments");
  }
  if (Object.keys(value.params).length !== keys.length)
    return false;
  try {
    return keys.every(
      (key) => Object.prototype.hasOwnProperty.call(value.params, key) && validParameter(
        value.op,
        key,
        value.params[key],
        parseOperationValue(item.fields[key] ?? "32")
      )
    );
  } catch {
    return false;
  }
}

// src/scene/modeling/wires.ts
function isWires(value, surface) {
  if (!value || typeof value !== "object")
    return false;
  const { vertices, edges } = value;
  if (!Array.isArray(vertices) || !vertices.length || vertices.length > 49152 || !Array.isArray(edges) || edges.length > 49152)
    return false;
  const points2 = /* @__PURE__ */ new Set();
  for (const v of vertices) {
    if (!Array.isArray(v) || v.length !== 3)
      return false;
    for (const n of v)
      if (!Number.isFinite(n) || Math.abs(n) > 1e5)
        return false;
    const key = v.map(Math.fround).join();
    if (points2.has(key))
      return false;
    points2.add(key);
  }
  if (surface) {
    const xs = new Set(vertices.map(([x]) => Math.fround(x)));
    for (let i = 0; i < surface.length; i += 3)
      if (xs.has(surface[i]) && points2.has(surface.subarray(i, i + 3).join()))
        return false;
  }
  const pairs = /* @__PURE__ */ new Set();
  for (const edge of edges) {
    if (!Array.isArray(edge) || edge.length !== 2)
      return false;
    for (const i of edge)
      if (!Number.isInteger(i) || i < 0 || i >= vertices.length)
        return false;
    const [a, b] = edge;
    const key = Math.min(a, b) * vertices.length + Math.max(a, b);
    if (a === b || pairs.has(key))
      return false;
    pairs.add(key);
  }
  return true;
}

// src/scene/modeling/meshSources.ts
var maxSourceDepth = 16;
function independent(shape) {
  return !shape.effects?.some((e) => "source" in e && e.source);
}
function validSources(value, decode2, depth = 1) {
  const sources = value;
  const vector3 = (v) => !!v && Object.keys(v).length === 3 && [v.x, v.y, v.z].every(Number.isFinite);
  if (depth > maxSourceDepth || !sources || Object.keys(sources).length !== 2 || !Number.isInteger(sources.stamp) || !Array.isArray(sources.parts) || sources.parts.length < 2 || sources.parts.length > 64)
    return false;
  const joined = /* @__PURE__ */ new Set();
  return sources.parts.every((part) => {
    if (!part || Object.keys(part).length !== (part.color === void 0 ? 7 : 8) + Number(part.elements !== void 0) + Number(part.sourceId !== void 0) + Number(part.sources !== void 0) || part.sourceId !== void 0 && (typeof part.sourceId !== "string" || !part.sourceId) || part.sourceId === void 0 !== (sources.parts[0]?.sourceId === void 0) || part.elements === void 0 !== (sources.parts[0]?.elements === void 0) || typeof part.key !== "string" || !part.key || part.key in Object.prototype || part.color === void 0 !== (sources.parts[0].color === void 0) || typeof part.document !== "string" || !vector3(part.position) || !vector3(part.rotation) || !vector3(part.scale) || !part.scale.x || !part.scale.y || !part.scale.z || !part.size || Object.keys(part.size).length !== 3 || ![part.size.width, part.size.height, part.size.depth].every(
      (n) => Number.isFinite(n) && n >= 1e-3 && n <= 1e4
    ) || part.color !== void 0 && (typeof part.color !== "string" || !/^#[0-9a-f]{6}$/i.test(part.color)) || !Array.isArray(part.roles) || !part.roles.length || !part.roles.every((n) => Number.isSafeInteger(n) && n >= 0))
      return false;
    if (part.elements !== void 0) {
      if (!Array.isArray(part.elements) || part.elements.length !== part.roles.length || new Set(part.roles).size !== part.roles.length || part.roles.some((id) => id <= 0 || id >= 4294967295))
        return false;
      for (const id of part.elements) {
        if (!Number.isInteger(id) || id <= 0 || id >= 4294967295 || joined.has(id))
          return false;
        joined.add(id);
      }
    }
    try {
      if (JSON.parse(part.document).base.sources !== void 0)
        return false;
      const shape = decode2(part.document);
      return !!shape && (part.sources === void 0 || shape.kind === "mesh" && !!part.sourceId && validSources(part.sources, decode2, depth + 1)) && (!!part.elements || !shape.wires && !shape.editable) && independent(shape);
    } catch {
      return false;
    }
  });
}

// src/scene/modeling/referenceKey.ts
function validReference(key, maxDepth) {
  if (typeof key !== "string" || key.length > 1024)
    return false;
  const [base, ...path] = key.split("/");
  if (!/^(box|p[0-9]{1,12}|opening[0-9]{2,12}):[0-7](:bevel:[a-z0-9-]+(\+[a-z0-9-]+){2,})?$/.test(
    base
  ) || path.length > maxDepth)
    return false;
  const seen = /* @__PURE__ */ new Set();
  return path.every((part, i) => {
    const [id, kind, ...args] = part.split(":");
    if (!/^op[1-9][0-9]{0,8}$/.test(id) || seen.has(id))
      return false;
    seen.add(id);
    if (kind === "rotate" || kind === "scale" || kind === "move" || kind === "vertexSlide" || kind === "edgeSlide" || kind === "split" || kind === "mid")
      return !args.length;
    if (kind === "keep" || kind === "corner") {
      if (!/^(0|1|2|6|7|22)$/.test(args[0]))
        return false;
      if (kind === "keep")
        return args.length === 1;
      return args.length === 2 && args[1].split(";").every(
        (part2) => /^(f|t|e[0-9]+-[0-9]+)(,[a-zA-Z0-9%+;-]+)+$/.test(part2)
      );
    }
    if (!args.every((x) => /^(0|[1-9][0-9]{0,3})$/.test(x)))
      return false;
    const [index, levels, slot] = args.map(Number);
    if (kind === "sweep")
      return i === 0 && args.length === 3 && [14, 16, 17, 19, 20].includes(index) && slot >= 1 && slot <= 64 && levels <= slot;
    if (kind === "mesh")
      return args.length === 1 && index >= 30 && index <= 39;
    if (kind === "loft")
      return i === 0 && levels >= 1 && levels <= 64 && index <= levels && (args.length === 2 || args.length === 3 && index > 0 && slot < 4096);
    return args.length === 1 && (kind === "mirror" || kind === "duplicate" ? index <= 1 : (kind === "linearArray" || kind === "radialArray") && index < 128);
  });
}

// src/scene/modeling/document.ts
var dimensions = ["width", "height", "depth"];
var initialSize = { width: 1, height: 1, depth: 1 };
var booleanOps = ["union", "difference", "intersection"];
var generatorKinds = [
  "sweep",
  "bezierSweep",
  "arcSweep",
  "nurbsSweep",
  "compositeSweep",
  "loft",
  "revolve"
];
var patternKinds = [
  "mirror",
  "linearArray",
  "radialArray",
  ...generatorKinds
];
var scaleAxes = ["X", "Y", "Z", "XYZ", "YZ", "XZ", "XY"];
var meshEditOps = [
  "deleteVertices",
  "deleteEdges",
  "deleteFaces",
  "fill",
  "gridFill",
  "dissolveVertices",
  "dissolveEdges",
  "dissolveFaces",
  "mergeDistance",
  "subdivideEdges",
  "vertexSlide",
  "edgeSlide",
  "knife"
];
var faceEdit = (op) => op === "deleteFaces" || op === "dissolveFaces";
var edgeEdit = (op) => op === "deleteEdges" || op === "dissolveEdges" || op === "subdivideEdges" || op === "edgeSlide";
function validMesh(data) {
  if (!Array.isArray(data) || data.length !== 3)
    return false;
  const [vertices, triangles, tags] = data;
  const index = (n, count) => Number.isInteger(n) && n >= 0 && n < count;
  return Array.isArray(triangles) && triangles.length > 0 && triangles.length <= 16384 && Array.isArray(vertices) && vertices.length <= 3 * triangles.length && Array.isArray(tags) && tags.length <= triangles.length && vertices.every(
    (v) => Array.isArray(v) && v.length === 8 && v.every(
      (n, i) => Number.isFinite(n) && (i < 3 ? Math.abs(n) <= 1e5 : i < 5 ? Number.isFinite(Math.fround(n)) : n >= 0 && n <= 1)
    )
  ) && tags.every(
    (row) => Array.isArray(row) && row.every(
      (tag) => typeof tag === "string" && tag.length > 0 && tag.length <= 48
    )
  ) && triangles.every(
    (t) => Array.isArray(t) && t.length === 4 && t.every((n, i) => index(n, i === 3 ? tags.length : vertices.length)) && new Set(t.slice(0, 3)).size === 3
  );
}
var box = { kind: "box" };
var common = {
  schema: 1,
  semantics: "solid-v1",
  unit: "m",
  up: "Y",
  pivot: [0, 0, 0]
};
var slots = [{ id: "body", label: "Body" }];
function modifierStack(shape) {
  const openings = (shape.kind === "box" ? shape.openings ?? [] : []).map(
    (cut) => ({
      id: cut.id,
      kind: "rectOpening",
      enabled: cut.enabled,
      face: { owner: "box", role: "front", cardinality: "one" },
      centerX: cut.centerX,
      bottom: cut.bottom,
      width: cut.width,
      height: cut.height
    })
  );
  return [
    ...openings,
    ...shape.bevel ? [
      {
        id: "bevel",
        kind: "chamfer",
        width: shape.bevel,
        ...shape.bevelDisabled ? { enabled: false } : {}
      }
    ] : [],
    ...shape.effects ?? []
  ];
}
var maxEffects = 32;
function validPivot(pivot, count) {
  if (!pivot || Object.keys(pivot).length !== 2 || !Array.isArray(pivot.values))
    return false;
  const { kind, values } = pivot;
  if (kind === "cursor")
    return values.length === 3 && values.every((x) => Number.isFinite(x) && Math.abs(x) <= 1e5);
  if (values.length !== count || !values.every(Number.isInteger))
    return false;
  if (kind === "active")
    return values.includes(1) && values.every((x) => x === 1 || x === 0);
  const groups = new Set(values).size;
  return kind === "individual" && values.every((x) => x >= 0 && x < groups);
}
function validEffect(effect) {
  const coords = (v) => Array.isArray(v) && v.length % 3 === 0 && v.every((x) => Number.isFinite(x) && Math.abs(x) <= 1e5);
  if (!effect || typeof effect.id !== "string" || !/^op[1-9][0-9]{0,8}$/.test(effect.id) || typeof effect.enabled !== "boolean")
    return false;
  let keys = Object.keys(effect).length;
  if ("anchors" in effect && effect.refs !== void 0) {
    if (!Array.isArray(effect.refs) || effect.refs.length * 3 !== effect.anchors?.length || !effect.refs.every((k) => validReference(k, maxEffects)))
      return false;
    keys--;
  }
  if ((effect.kind === "shell" || effect.kind === "faceDetail") && effect.selector !== void 0) {
    if (typeof effect.selector !== "string" || !/^[a-z][a-z0-9_]{0,47}$/.test(effect.selector) || effect.refs !== void 0 || effect.kind === "faceDetail" && effect.parts !== void 0)
      return false;
    keys--;
  }
  if ((effect.kind === "mirror" || effect.kind === "linearArray" || effect.kind === "radialArray") && "tilt" in effect) {
    if (!Array.isArray(effect.tilt) || effect.tilt.length !== 2 || !effect.tilt.every((v) => Number.isFinite(v) && Math.abs(v) <= 360))
      return false;
    keys--;
  }
  const metric = (v) => Number.isFinite(v) && Math.abs(v) <= 1e4;
  const axis = (v) => ["X", "Y", "Z"].includes(v);
  const segments = (n, max) => Number.isInteger(n) && n >= 3 && n <= max;
  const count = (n) => Number.isInteger(n) && n >= 2 && n <= 128;
  if ((effect.kind === "move" || effect.kind === "rotate" || effect.kind === "scale") && effect.radius !== void 0) {
    if (!validLength(effect.radius))
      return false;
    keys--;
  }
  switch (effect.kind) {
    case "meshEdit": {
      const { op, anchors, amount, parts } = effect;
      if (!meshEditOps.includes(op) || !coords(anchors) || !anchors.length || anchors.length > 16384 * 9)
        return false;
      if (faceEdit(op))
        return keys === 6 && Array.isArray(parts) && parts.length >= (op === "deleteFaces" ? 1 : 2) && parts.length <= 64 && parts.every((n) => Number.isInteger(n) && n >= 3) && parts.reduce((a, b) => a + b, 0) * 3 === anchors.length;
      if (edgeEdit(op) && anchors.length % 6)
        return false;
      if (op === "knife")
        return keys === 5 && !effect.refs && anchors.length >= 6 && anchors.length <= 512 * 3;
      if (op === "mergeDistance")
        return keys === 6 && anchors.length >= 6 && amount !== void 0 && Number.isFinite(amount) && amount > 0 && amount <= 1e4;
      if (op === "subdivideEdges")
        return keys === 6 && amount !== void 0 && Number.isInteger(amount) && amount >= 1 && amount <= 8;
      if (op === "vertexSlide" || op === "edgeSlide")
        return keys === 6 && amount !== void 0 && Number.isFinite(amount) && amount !== 0 && Math.abs(amount) < 1;
      return keys === 5;
    }
    case "constraint":
      return keys === 8 && typeof effect.source === "string" && !!effect.source.trim() && effect.source.length <= 512 && axis(effect.axis) && ["above", "below", "center", "min", "max"].includes(effect.mode) && metric(effect.gap) && Array.isArray(effect.bounds) && effect.bounds.length === 6 && effect.bounds.every(metric) && effect.bounds.slice(0, 3).every((v, i) => v <= effect.bounds[i + 3]);
    case "operation":
      return keys === 5 && validOperation(effect);
    case "recipe": {
      const { code, asset } = effect;
      if (typeof code !== "string" || !code.trim() || code.length > 8192 || hasFileAccess(code) || code.includes("\0"))
        return false;
      if (asset === void 0)
        return keys === 4;
      return keys === 5 && !!asset && typeof asset === "object" && Object.keys(asset).length === 2 && ["glb", "obj", "stl"].includes(asset.format) && typeof asset.data === "string" && asset.data.length > 0 && asset.data.length <= 245760 && asset.data.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(asset.data);
    }
    case "mirror":
      return keys === 6 && axis(effect.axis) && metric(effect.offset) && typeof effect.keep === "boolean";
    case "linearArray":
      return keys === 6 && axis(effect.axis) && count(effect.count) && metric(effect.spacing) && Math.abs(effect.spacing) >= 1e-3;
    case "radialArray":
      return keys === 7 && axis(effect.axis) && count(effect.count) && validLength(effect.radius) && Number.isFinite(effect.step) && Math.abs(effect.step) >= 1e-3 && Math.abs(effect.step) * (effect.count - 1) < 360;
    case "nurbsSweep": {
      if (keys !== 8 || !segments(effect.segments, 64) || !coords(effect.path) || !effect.path.every(metric))
        return false;
      const count2 = 1 + effect.path.length / 3;
      const { degree, weights, knots } = effect;
      return count2 >= 3 && count2 <= 32 && Number.isInteger(degree) && degree >= 2 && degree <= 5 && degree < count2 && Array.isArray(weights) && weights.length === count2 && weights.every((w) => Number.isFinite(w) && w >= 1e-3 && w <= 1e3) && Array.isArray(knots) && knots.length === count2 + degree + 1 && knots.every(
        (u, i) => i <= degree ? u === 0 : i >= count2 ? u === 1 : Number.isFinite(u) && u > knots[i - 1] && u < 1
      );
    }
    case "compositeSweep":
      return keys === 5 && segments(effect.segments, 64) && coords(effect.path) && effect.path.length >= 18 && effect.path.length <= 72 && effect.path.length % 9 === 0 && effect.segments >= effect.path.length / 3 && effect.path.every(metric);
    case "bezierSweep":
    case "arcSweep":
      return keys === 5 && segments(effect.segments, 64) && Array.isArray(effect.path) && effect.path.length === (effect.kind === "bezierSweep" ? 9 : 6) && effect.path.every(metric);
    case "revolve":
      return keys === 6 && segments(effect.segments, 128) && metric(effect.radius) && effect.radius >= 0 && Number.isFinite(effect.angle) && effect.angle > 0 && effect.angle <= 360;
    case "sweep":
      return keys === 4 && coords(effect.path) && effect.path.length >= 3 && effect.path.length <= 192 && effect.path.every(metric);
    case "loft":
      return keys === 4 && Array.isArray(effect.levels) && effect.levels.length >= 1 && effect.levels.length <= 64 && effect.levels.every(
        (l, i) => !!l && typeof l === "object" && Object.keys(l).length === ("points" in l ? 6 : 5) && metric(l.x) && metric(l.z) && validLength(l.y) && l.y - (effect.levels[i - 1]?.y ?? 0) >= 9999e-7 && validLength(l.sx) && validLength(l.sz) && (l.points === void 0 || Array.isArray(l.points) && l.points.length >= 6 && l.points.length <= 8192 && l.points.length % 2 === 0 && l.points.every(metric))
      );
    case "shell":
      return keys === 5 && coords(effect.anchors) && (effect.anchors.length >= 9 || effect.anchors.length === 0 && effect.selector !== void 0) && effect.anchors.length <= 16384 * 9 && validLength(effect.thickness);
    case "fillet":
      return keys === 6 && coords(effect.anchors) && effect.anchors.length >= 6 && effect.anchors.length <= 384 && effect.anchors.length % 6 === 0 && validLength(effect.radius) && Number.isInteger(effect.segments) && effect.segments >= 1 && effect.segments <= 16;
    case "facePaint":
      return keys === 7 && coords(effect.anchors) && effect.anchors.length <= 16384 * 9 && Array.isArray(effect.parts) && effect.parts.length >= 1 && effect.parts.length <= 64 && effect.parts.every((n) => Number.isInteger(n) && n >= 3) && effect.parts.reduce((a, b) => a + b, 0) * 3 === effect.anchors.length && Array.isArray(effect.color) && effect.color.length === 3 && effect.color.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) && typeof effect.material === "boolean";
    case "duplicateFaces":
      return keys === 6 && coords(effect.anchors) && Array.isArray(effect.parts) && effect.parts.length >= 1 && effect.parts.length <= 64 && effect.parts.every((n) => Number.isInteger(n) && n >= 3) && effect.parts.reduce((sum, n) => sum + n, 0) * 3 === effect.anchors.length && Array.isArray(effect.delta) && effect.delta.length === 3 && effect.delta.every(metric) && effect.delta.some(Boolean);
    case "faceDetail":
      if (effect.parts !== void 0) {
        if (!Array.isArray(effect.parts) || effect.parts.length < 2 || effect.parts.length > 64 || !effect.parts.every((n) => Number.isInteger(n) && n >= 3) || effect.parts.reduce((sum, n) => sum + n, 0) * 3 !== effect.anchors?.length)
          return false;
        keys--;
      }
      return keys === 6 && coords(effect.anchors) && (effect.anchors.length >= 9 || effect.anchors.length === 0 && effect.selector !== void 0) && (effect.inset === 0 || validLength(effect.inset)) && (effect.depth === 0 || validLength(effect.depth)) && effect.inset + effect.depth > 0;
    case "edgeBevel":
      return keys === 5 && coords(effect.anchors) && effect.anchors.length === 6 && validLength(effect.width);
    case "boolean":
      if (effect.source !== void 0) {
        if (typeof effect.source !== "string" || !effect.source.trim() || effect.source.length > 512)
          return false;
        keys--;
      }
      return keys === 5 && booleanOps.includes(effect.operation) && coords(effect.triangles) && effect.triangles.length >= 36 && effect.triangles.length <= 16384 * 9 && effect.triangles.length % 9 === 0;
    case "bevelEdges":
      return keys === 5 && coords(effect.anchors) && effect.anchors.length >= 12 && effect.anchors.length <= 384 && effect.anchors.length % 6 === 0 && validLength(effect.width);
    case "loopCut":
      return keys === 5 && coords(effect.anchors) && effect.anchors.length === 6 && Number.isFinite(effect.ratio) && effect.ratio >= 0.01 && effect.ratio <= 0.99;
    case "bridge":
      return keys === 5 && coords(effect.anchors) && Number.isInteger(effect.firstSize) && effect.firstSize >= 3 && effect.firstSize <= 16384 && effect.anchors.length >= 3 * (effect.firstSize + 3);
    case "weld":
    case "split":
      return keys === 4 && coords(effect.anchors) && effect.anchors.length === 6;
    case "planeCut":
      return keys === 5 && axis(effect.axis) && metric(effect.offset);
    case "rotate":
    case "scale":
      if (effect.basis !== void 0) {
        if (!coords(effect.basis) || effect.basis.length !== 9)
          return false;
        const [a, b, c, d, e, f, g, h, i] = effect.basis;
        if (a * (e * i - f * h) - d * (b * i - c * h) + g * (b * f - c * e) === 0)
          return false;
        keys--;
      }
      if (effect.pivot !== void 0) {
        if (!validPivot(effect.pivot, effect.anchors?.length / 3))
          return false;
        keys--;
      }
      return keys === 6 && coords(effect.anchors) && effect.anchors.length >= (effect.pivot?.kind === "cursor" ? 3 : 6) && effect.anchors.length <= 16384 * 9 && (effect.kind === "rotate" ? axis(effect.axis) && metric(effect.angle) && Math.abs(effect.angle) < 360 && effect.angle !== 0 : scaleAxes.includes(effect.axis) && validLength(effect.factor) && effect.factor !== 1);
    case "move":
      return keys === 5 && coords(effect.anchors) && effect.anchors.length > 0 && effect.anchors.length <= 16384 * 9 && coords(effect.delta) && effect.delta.length === 3 && effect.delta.some((n) => n !== 0);
    default:
      return false;
  }
}
function encode(shape) {
  const base = shape.kind === "mesh" ? {
    kind: "mesh",
    id: "mesh",
    data: shape.editable ? void 0 : shape.data,
    sources: shape.sources,
    editable: shape.editable,
    editableSource: shape.editableSource
  } : shape.kind === "box" ? {
    id: "box",
    kind: "box",
    size: dimensions.map((bind) => ({ bind })),
    anchor: "bottomCenter"
  } : {
    id: "profile",
    kind: "profileExtrusion",
    plane: "XZ",
    height: { bind: "height" },
    points: shape.points.map(({ id, x, z }) => ({ id, x, z }))
  };
  return JSON.stringify({
    ...common,
    base: { ...base, offset: shape.offset, wires: shape.wires },
    modifiers: modifierStack(shape),
    bindings: shape.bindings,
    slots
  });
}
var boxDocument = encode(box);
var validLength = (n) => Number.isFinite(n) && n >= 1e-3 && n <= 1e4;
function validSize(size) {
  return !!size && dimensions.every((k) => validLength(size[k]));
}
function validOpening(cut) {
  return typeof cut.id === "string" && /^opening[0-9]{2,12}$/.test(cut.id) && typeof cut.enabled === "boolean" && validLength(cut.width) && validLength(cut.height) && Number.isFinite(cut.centerX) && Math.abs(cut.centerX) <= 1e4 && (cut.bottom === 0 || validLength(cut.bottom));
}
var maxOpenings = 64;
function matches(value, shape) {
  if (!shape || typeof shape !== "object")
    return value === shape;
  if (!value || typeof value !== "object" || Array.isArray(value) !== Array.isArray(shape))
    return false;
  return Object.keys(value).length === Object.keys(shape).length && Object.entries(shape).every(
    ([k, v]) => matches(value[k], v)
  );
}
function validPoints(points2) {
  return Array.isArray(points2) && points2.length >= 3 && points2.length <= 4096 && points2.every(
    (p) => p && typeof p.id === "string" && /^p[0-9]{1,12}$/.test(p.id) && Number.isFinite(p.x) && Number.isFinite(p.z) && Math.max(Math.abs(p.x), Math.abs(p.z)) <= 1e4
  ) && new Set(points2.map((p) => p.id)).size === points2.length;
}
var maxDocumentUnits = 262144;
function decode(document) {
  if (document === boxDocument)
    return box;
  if (typeof document !== "string" || document.length > maxDocumentUnits)
    return;
  try {
    const data = JSON.parse(document);
    if (!Array.isArray(data.modifiers))
      return;
    const first = data.modifiers.findIndex(
      (m) => [
        ...patternKinds,
        "recipe",
        "operation",
        "constraint",
        "boolean",
        "move",
        "rotate",
        "scale",
        "planeCut",
        "meshEdit",
        "split",
        "shell",
        "fillet",
        "duplicateFaces",
        "faceDetail",
        "facePaint",
        "edgeBevel",
        "bevelEdges",
        "loopCut",
        "weld",
        "bridge"
      ].includes(m.kind)
    );
    const effects = first < 0 ? [] : data.modifiers.slice(first);
    if (effects.length > maxEffects || !effects.every(validEffect) || new Set(effects.map((e) => e.id)).size !== effects.length)
      return;
    const base = first < 0 ? data.modifiers : data.modifiers.slice(0, first);
    const last = base.at(-1);
    const bevel = last?.kind === "chamfer" ? last.width : void 0;
    if (bevel !== void 0 && !validLength(bevel))
      return;
    const modifiers = bevel ? base.slice(0, -1) : base;
    const offset = data.base.offset;
    if (offset !== void 0 && (!offset || Object.keys(offset).length !== 3 || ![offset.x, offset.y, offset.z].every(
      (v) => Number.isFinite(v) && Math.abs(v) <= 1e4
    )))
      return;
    let shape;
    if (data.base.kind === "mesh") {
      if (base.length)
        return;
      if (data.base.editable !== void 0) {
        if (!validTopology(data.base.editable) || data.base.wires !== void 0)
          return;
        shape = { kind: "mesh", data: [[], [], []], editable: data.base.editable };
        const source = data.base.editableSource;
        if (source !== void 0) {
          if (typeof source !== "string" || JSON.parse(source)?.base?.editable !== void 0 || !decode(source))
            return;
          shape.editableSource = source;
        }
      } else {
        if (!validMesh(data.base.data))
          return;
        shape = { kind: "mesh", data: data.base.data };
      }
      if (data.base.sources !== void 0) {
        if (!validSources(data.base.sources, decode))
          return;
        shape.sources = data.base.sources;
      }
    } else if (data.base.kind === "profileExtrusion") {
      if (!validPoints(data.base.points))
        return;
      shape = { kind: "profile", points: data.base.points };
    } else {
      if (modifiers.length > maxOpenings)
        return;
      const openings = modifiers.map(
        ({ id, enabled, width, height, centerX, bottom }) => ({
          id,
          enabled,
          width,
          height,
          centerX,
          bottom
        })
      );
      if (!openings.every(validOpening) || new Set(openings.map((c) => c.id)).size !== openings.length)
        return;
      shape = openings.length ? { kind: "box", openings } : box;
    }
    if (data.base.wires !== void 0) {
      if (!isWires(data.base.wires))
        return;
      shape = { ...shape, wires: data.base.wires };
    }
    if (offset)
      shape = { ...shape, offset };
    if (bevel)
      shape = { ...shape, bevel };
    if (bevel && last.enabled === false)
      shape = { ...shape, bevelDisabled: true };
    if (effects.length)
      shape = { ...shape, effects };
    if (data.bindings !== void 0)
      shape = evaluateBindings({ ...shape, bindings: data.bindings });
    if (matches(data, JSON.parse(encode(shape))))
      return shape;
  } catch {
    return;
  }
}

// src/scene/collaboration/staticMove.ts
function fields(value) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function only(value, keys) {
  return fields(value) && Object.keys(value).every((key) => keys.includes(key));
}
function identifier(value) {
  return typeof value === "string" && !!value && value.trim() === value && !(value in Object.prototype) && value !== "prototype";
}
function vector2(value) {
  return only(value, ["x", "y", "z"]) && Object.values(value).every(Number.isFinite);
}
function collectBindings(value, blocked) {
  if (typeof value === "string") {
    if (value.startsWith("model:"))
      blocked.add(value.slice(6));
    if (value.startsWith("bone:"))
      blocked.add(value.slice(5).split("#")[0]);
  } else if (value && typeof value === "object") {
    for (const child of Object.values(value))
      collectBindings(child, blocked);
  }
}
function candidates(state) {
  if (!only(state, ["definitionVersion", "revisionHistory", "sheetsById"]) || !fields(state.sheetsById))
    return [];
  const scene = state.sheetsById.Scene;
  if (!only(scene, ["staticOverrides", "sequence"]) || !only(scene.staticOverrides, ["byObject"]))
    return [];
  const objects = scene.staticOverrides.byObject;
  if (!fields(objects) || !only(objects.Placements, ["list"]) || typeof objects.Placements.list !== "string")
    return [];
  const sequence = scene.sequence;
  if (sequence !== void 0 && (!only(sequence, ["type", "length", "subUnitsPerUnit", "tracksByObject"]) || sequence.type !== "PositionalSequence" || !fields(sequence.tracksByObject)))
    return [];
  const tracks = sequence?.tracksByObject;
  if (tracks && "Placements" in tracks)
    return [];
  let entries;
  try {
    entries = JSON.parse(objects.Placements.list);
  } catch {
    return [];
  }
  if (!Array.isArray(entries))
    return [];
  const keys = /* @__PURE__ */ new Set();
  const ids = /* @__PURE__ */ new Set();
  const blocked = /* @__PURE__ */ new Set();
  collectBindings(objects, blocked);
  collectBindings(tracks, blocked);
  const result = [];
  for (const entry of entries) {
    if (!fields(entry))
      return [];
    const { key, procedural } = entry;
    if (!identifier(key) || keys.has(key))
      return [];
    keys.add(key);
    if (procedural === void 0)
      continue;
    if (!fields(procedural))
      return [];
    const { uid, sourceId, resourceId } = procedural;
    if (identifier(uid)) {
      if (ids.has(uid))
        return [];
      ids.add(uid);
    }
    if (identifier(sourceId))
      blocked.add(sourceId);
    if (identifier(resourceId))
      blocked.add(resourceId);
    const props = objects[key];
    if (!fields(props) || typeof props.modelingDocument !== "string")
      return [];
    const shape = decode(props.modelingDocument);
    if (!shape)
      return [];
    for (const effect of shape.effects ?? []) {
      if ((effect.kind === "boolean" || effect.kind === "constraint") && effect.source) {
        blocked.add(effect.source);
      }
    }
    if (!identifier(uid) || tracks && key in tracks || !only(entry, ["key", "position", "procedural"]) || !only(procedural, ["schema", "uid"]) || procedural.schema !== 1 || shape.kind === "mesh" || shape.bindings || shape.wires || shape.effects?.length || !only(props, [
      "position",
      "rotation",
      "scale",
      "modelingDocument",
      "modelingParams",
      "materialOverrides"
    ]) || !vector2(entry.position) || Object.keys(entry.position).length !== 3 || props.position !== void 0 && !vector2(props.position) || [props.rotation, props.scale].some(
      (v) => v !== void 0 && !vector2(v)
    ) || props.modelingParams !== void 0 && !only(props.modelingParams, dimensions) || !validSize({ ...initialSize, ...props.modelingParams }))
      continue;
    const { x, y, z } = { ...entry.position, ...props.position };
    if (x !== void 0 && y !== void 0 && z !== void 0)
      result.push({ key, uid, position: [x, y, z] });
  }
  return result.filter(
    ({ key, uid }) => !blocked.has(key) && !blocked.has(uid) && !blocked.has("embedded:" + uid) && !blocked.has(JSON.stringify([key, uid]))
  );
}
function namedStaticTargets(state) {
  return candidates(state).map(({ uid, key, position }) => ({
    uid,
    name: key,
    position
  }));
}
function staticTargets(state) {
  return candidates(state).map(({ uid, position }) => ({ uid, position }));
}
function moveStaticTarget(state, uid, position) {
  if (!Array.isArray(position) || position.length !== 3 || ![position[0], position[1], position[2]].every(Number.isFinite))
    throw new Error("Invalid absolute position");
  const target = candidates(state).find((t) => t.uid === uid);
  if (!target)
    throw new Error("Invalid static placement");
  const { key } = target;
  const project = state;
  const { sheetsById } = project;
  const { Scene } = sheetsById;
  const { byObject } = Scene.staticOverrides;
  const [x, y, z] = position;
  const moved = { ...byObject[key], position: { x, y, z } };
  const staticOverrides = { byObject: { ...byObject, [key]: moved } };
  return {
    ...project,
    sheetsById: { ...sheetsById, Scene: { ...Scene, staticOverrides } }
  };
}

// src/scene/collaboration/remote.ts
function randomId() {
  return crypto.getRandomValues(new Uint32Array(4)).join("-");
}
function denied(status) {
  return status === 401 || status === 403 || status === 404;
}
function createRemoteScene(options) {
  const request = options.fetch ?? fetch;
  const sessionId = randomId();
  let visible = options.initial;
  let newestRevision = visible.revision;
  let current = {
    phase: "ready",
    revision: visible.revision,
    targets: namedStaticTargets(visible.state)
  };
  let operation;
  let active;
  let closed = false;
  function publish(phase, draft = operation?.draft) {
    if (closed)
      return;
    const changed = visible.revision !== current.revision;
    if (!changed && phase === current.phase && current.draft === draft)
      return;
    current = {
      phase,
      revision: visible.revision,
      targets: changed ? namedStaticTargets(visible.state) : current.targets,
      draft
    };
    options.onChange(current);
  }
  function receive(next) {
    newestRevision = next.revision;
    if (next.revision > visible.revision) {
      if (options.isBusy())
        return publish("pending");
      options.apply(next.state);
      visible = next;
    }
    publish("ready");
  }
  async function run(action) {
    active?.abort();
    const controller = new AbortController();
    active = controller;
    const timer = setTimeout(() => {
      if (active !== controller || closed)
        return;
      active = void 0;
      controller.abort();
      publish("offline");
    }, 15e3);
    controller.signal.addEventListener("abort", () => clearTimeout(timer), {
      once: true
    });
    try {
      await action(controller.signal);
    } catch {
      if (active === controller)
        publish("offline");
    } finally {
      clearTimeout(timer);
      if (active === controller)
        active = void 0;
    }
  }
  async function poll() {
    if (closed || active)
      return;
    if (current.phase === "pending" && options.isBusy())
      return;
    if (current.phase !== "ready")
      return refresh();
    let changed = false;
    await run(async (signal) => {
      const response = await request(options.url, {
        method: "HEAD",
        cache: "no-store",
        signal
      });
      if (signal.aborted)
        return;
      if (denied(response.status))
        return publish("denied");
      if (!response.ok)
        return publish("offline");
      changed = response.headers.get("ETag") !== '"' + visible.revision + '"';
    });
    if (changed)
      await refresh();
  }
  async function refresh() {
    if (closed || active)
      return;
    if (current.draft) {
      if (current.phase === "offline")
        await submit();
      return;
    }
    await run(async (signal) => {
      const response = await request(options.url, { cache: "no-store", signal });
      if (signal.aborted)
        return;
      if (denied(response.status))
        return publish("denied");
      if (!response.ok)
        return publish("offline");
      const { scene, collaboration } = await response.json();
      if (signal.aborted)
        return;
      if (!Number.isSafeInteger(scene?.revision) || !("state" in scene))
        return publish("offline");
      if (scene.revision < newestRevision)
        return;
      if (collaboration !== true)
        return publish("disabled");
      receive(scene);
    });
  }
  async function submit() {
    const move = operation;
    if (!move || closed || current.phase === "saving")
      return;
    const replay = current.phase === "offline";
    publish("saving");
    if (closed)
      return;
    await run(async (signal) => {
      const response = await request(options.url + "/moves", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "If-Match": '"' + visible.revision + '"',
          "Idempotency-Key": move.key
        },
        body: move.body,
        signal
      });
      if (signal.aborted)
        return;
      if (denied(response.status))
        return publish("denied");
      if (response.status === 409) {
        const body = await response.json().catch(() => null);
        if (signal.aborted)
          return;
        return publish(
          body?.error?.code === "COLLABORATION_DISABLED" ? "disabled" : "conflict"
        );
      }
      if (response.status === 412)
        return publish("conflict");
      if (!response.ok)
        return publish(response.status >= 500 ? "offline" : "rejected");
      const { revision } = await response.json();
      if (signal.aborted)
        return;
      if (revision !== visible.revision + 1)
        return publish("offline");
      operation = void 0;
      receive({ state: move.state, revision });
    });
    if (replay && !operation)
      await refresh();
  }
  const pollMs = options.pollMs ?? 5e3;
  const interval = pollMs > 0 ? setInterval(() => void poll(), pollMs) : void 0;
  return {
    status: () => current,
    refresh,
    retry: refresh,
    async move(uid, position, baseRevision) {
      if (closed || operation || !["ready", "pending"].includes(current.phase))
        return;
      active?.abort();
      active = void 0;
      const draft = { uid, position: [...position] };
      if (baseRevision !== void 0 && baseRevision !== visible.revision)
        return publish("conflict", draft);
      try {
        const state = moveStaticTarget(visible.state, uid, draft.position);
        operation = {
          draft,
          state,
          key: randomId(),
          body: JSON.stringify({ sessionId, ...draft })
        };
      } catch {
        publish("rejected", draft);
        return;
      }
      await submit();
    },
    async discard() {
      if (closed || current.phase === "saving")
        return;
      if (current.draft) {
        operation = void 0;
        publish("pending");
      }
      await refresh();
    },
    close() {
      closed = true;
      clearInterval(interval);
      active?.abort();
    }
  };
}

// src/scene/agent/errors.ts
var AgentApiError = class extends Error {
  constructor(code, message, { retryable = false, details } = {}) {
    super(message);
    __publicField(this, "code");
    __publicField(this, "retryable");
    __publicField(this, "details");
    this.name = "AgentApiError";
    this.code = code;
    this.retryable = retryable;
    this.details = details;
  }
};

// src/scene/agent/pipe/parser.ts
var maxScriptLength = 32768;
var maxSteps = 128;
function invalid(at, message) {
  throw new AgentApiError(
    "INVALID_ARGUMENT",
    "Pipe " + at.line + ":" + at.column + " " + message,
    {
      details: { line: at.line, column: at.column, token: at.text.slice(0, 60) }
    }
  );
}
var identifier2 = /^[_\p{ID_Start}][_\p{ID_Continue}]*$/u;
var numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
function tokenize(script) {
  if (script.length > maxScriptLength)
    throw new AgentApiError("PAYLOAD_TOO_LARGE", "Pipe \u811A\u672C\u8D85\u8FC7\u957F\u5EA6\u9650\u5236");
  const tokens = [];
  const pattern = /[ \t\r]+|#[^\n]*|"(?:[^"\\\n]|\\[^\n])*"|[_\p{ID_Start}][_\p{ID_Continue}]*|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|./gu;
  const lines = script.split("\n");
  lines.forEach((source, index) => {
    for (const match of source.matchAll(pattern)) {
      const text = match[0];
      if (/^[\s#]/.test(text))
        continue;
      tokens.push({ text, line: index + 1, column: match.index + 1 });
    }
  });
  tokens.push({
    text: "",
    line: lines.length,
    column: lines[lines.length - 1].length + 1
  });
  return tokens;
}
function parseScenePipe(script) {
  const tokens = tokenize(script);
  let i = 0;
  const peek = () => tokens[i];
  function take(text) {
    if (peek().text !== text)
      return false;
    i++;
    return true;
  }
  function expect(text) {
    if (!take(text))
      invalid(peek(), "\u9700\u8981 " + text);
  }
  function name() {
    const token = peek();
    if (!identifier2.test(token.text) || ["true", "false", "__proto__", "constructor", "prototype"].includes(
      token.text
    ))
      invalid(token, "\u9700\u8981\u6709\u6548\u6807\u8BC6\u7B26");
    i++;
    return token;
  }
  function value(depth = 0) {
    const token = peek();
    if (depth > 4)
      invalid(token, "\u53C2\u6570\u5D4C\u5957\u8FC7\u6DF1");
    if (take("[") || take("(")) {
      const close = token.text === "[" ? "]" : ")";
      const items = [];
      while (!take(close)) {
        items.push(value(depth + 1));
        if (!take(",")) {
          expect(close);
          break;
        }
      }
      return items;
    }
    if (take("true"))
      return true;
    if (take("false"))
      return false;
    if (token.text.startsWith('"')) {
      i++;
      try {
        return JSON.parse(token.text);
      } catch {
        invalid(token, "\u5B57\u7B26\u4E32\u683C\u5F0F\u9519\u8BEF");
      }
    }
    if (numeric.test(token.text)) {
      i++;
      const n = Number(token.text);
      if (!Number.isFinite(n))
        invalid(token, "\u9700\u8981\u6709\u9650\u6570\u503C");
      return n;
    }
    return { ref: name().text };
  }
  const calls = [];
  function call(token, target, binding) {
    if (calls.length >= maxSteps)
      invalid(token, "\u64CD\u4F5C\u6570\u91CF\u8D85\u8FC7 " + maxSteps);
    expect("(");
    const args = [];
    const options = /* @__PURE__ */ new Map();
    while (!take(")")) {
      if (tokens[i + 1]?.text === "=") {
        const key = name();
        expect("=");
        if (options.has(key.text))
          invalid(key, "\u91CD\u590D\u53C2\u6570 " + key.text);
        options.set(key.text, value());
      } else {
        if (options.size)
          invalid(peek(), "\u4F4D\u7F6E\u53C2\u6570\u5FC5\u987B\u5728\u547D\u540D\u53C2\u6570\u524D");
        args.push(value());
      }
      if (!take(",")) {
        expect(")");
        break;
      }
    }
    calls.push({ ...token, args, options, target, binding });
  }
  while (peek().text) {
    const first = name();
    const globalCall = peek().text === "(";
    if (take("="))
      call(name(), void 0, first.text);
    else if (peek().text === "(")
      call(first);
    else if (peek().text !== "|")
      invalid(first, "\u9700\u8981\u8D4B\u503C\u3001\u8C03\u7528\u6216\u7BA1\u9053");
    while (take("|")) {
      if (globalCall)
        invalid(first, "\u5168\u5C40\u64CD\u4F5C\u4E0D\u80FD\u8FDE\u63A5\u7BA1\u9053");
      call(name(), first.text);
    }
    if (!take(";") && peek().text && peek().line === tokens[i - 1].line)
      invalid(peek(), "\u8BED\u53E5\u4E4B\u95F4\u9700\u8981\u6362\u884C\u6216\u5206\u53F7");
  }
  if (!calls.length)
    invalid(peek(), "\u811A\u672C\u4E3A\u7A7A");
  return calls;
}

// src/scene/collaboration/delegatedPipe.ts
function parseDelegatedMove(source) {
  const calls = parseScenePipe(source);
  const call = calls[0];
  if (calls.length !== 1 || call.text !== "position" || !call.target || call.binding || call.options.size !== 0 || call.args.length !== 3 || !call.args.every((arg) => typeof arg === "number" && Number.isFinite(arg)))
    invalid(call, "\u53EA\u652F\u6301\u5355\u4E2A\u5BF9\u8C61\u7684\u9759\u6001 position(x, y, z)");
  return { uid: call.target, position: call.args };
}

// src/scene/collaboration/protocol.ts
async function submitRemotePosition(client, request) {
  const { uid, baseRevision, source } = request;
  if (!Number.isSafeInteger(baseRevision) || baseRevision < 0)
    throw new TypeError("Missing observation revision");
  const command = parseDelegatedMove(source);
  if (command.uid !== "target")
    throw new TypeError("Expected bound target");
  return client.move(uid, command.position, baseRevision);
}
export {
  createRemoteScene,
  moveStaticTarget,
  staticTargets,
  submitRemotePosition
};
