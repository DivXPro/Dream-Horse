import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import * as k from "./kit/iso-kit.mjs";
import * as G from "./kit/lathe.mjs";
import * as A from "./kit/audit.mjs";
import { kitScript } from "./scripts/inline-kit.mjs";
import { CONCEPT, PART_LIST, PART_COUNT, MODEL, TOTAL_SECONDS, DETAILS, frameAt } from "./model.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const THEME = process.argv.includes("--light") ? "light" : "dark";
const W = 760;
const H = 500;
const BASE = { x: -186, y: -80, w: 372, d: 160, r: 10 };
const P = k.fitProjection(
  [...k.boxCorners(BASE, -21, 0), [-130, 38, 51], [-50, 38, 51], [5, 38, 48], [88, 0, 47], [145, 35, 58]],
  W,
  H,
  { pad: 34, azimuth: 52, elevation: 32 },
);
const R = A.recorder(P);
const at = (point) => k.iso(point, P);
const S = (paths, style = {}) => k.solidSvg(paths, style);
const L = (d, style = {}) => k.lineSvg(d, style);
const D = (points, style = {}) => k.dotsSvg(points, style);
const path3 = (points, closed = false) => k.pathOf(points.map(at), closed);
const seg = (a, b) => k.segment(a, b, P);
const centreOf = (plan, z) => [plan.x + plan.w / 2, plan.y + plan.d / 2, z];
const byDepth = (points) => [...points].sort((a, b) => k.depthOf([a[0], a[1], 0], P) - k.depthOf([b[0], b[1], 0], P));

function put(name, ref, svg, shapes, options = {}) {
  R.put({ name, at: ref, svg, shapes, piece: "machine", ...options });
}
function box(name, plan, z, h, style = {}, options = {}) {
  const steps = options.steps ?? 5;
  const shape = R.solid(A.slab(plan, z, h, { name, owner: options.owner, ground: options.ground }, steps));
  const inner = options.inner ?? (options.seam === undefined ? "" : L(k.sideSeam(plan, options.seam, P, steps), { tone: "faint" }));
  const svg = `<g${options.attrs ?? ""}>${S(k.slabOf(plan, z, h, P, steps, options.bevel ?? 0.5), { tone: "mid", ...style, inner })}${options.extra ?? ""}</g>`;
  put(name, centreOf(plan, z + h / 2), svg, [shape], { bias: options.bias ?? 0 });
  return shape;
}
function cylinder(name, x, y, r, z, h, style = {}, options = {}) {
  const shape = R.solid(A.cylinder(x, y, r, z, h, { name, owner: options.owner }));
  const texture = options.knurl ? L(k.knurl(x, y, r, z, z + h, options.knurl, P), { tone: "lo" }) : "";
  const seam = options.seam === undefined ? "" : L(k.sideArc(x, y, r, options.seam, P, 24), { tone: "faint" });
  const svg = `<g${options.attrs ?? ""}>${S(k.cylinder(x, y, r, z, h, P, options.steps ?? 28, options.bevel ?? 0), { tone: "mid", ...style, inner: seam })}${texture}${options.extra ?? ""}</g>`;
  put(name, [x, y, z + h / 2], svg, [shape], { bias: options.bias ?? 0 });
  return shape;
}
function disc(name, origin, axis, length, r, style = {}, options = {}) {
  const F = G.frameAlong(origin, axis);
  const shape = R.solid(A.disc(F, 0, length, r, { name, owner: options.owner }));
  const svg = `<g${options.attrs ?? ""}>${S(G.disc(0, length, r, F, P, { steps: options.steps ?? 32, bevel: options.bevel ?? 0 }), { tone: "mid", ...style })}${options.extra ?? ""}</g>`;
  put(name, G.add3(origin, G.mul3(F.a, length / 2)), svg, [shape], { bias: options.bias ?? 0 });
  return shape;
}
function ball(name, centre, radius, style = {}, options = {}) {
  const shape = R.solid(A.ball(centre, radius, { name, owner: options.owner }));
  const svg = `<g${options.attrs ?? ""}>${S(G.sphereOf(centre, radius, P, { steps: 32 }), { tone: "mid", ...style })}${options.extra ?? ""}</g>`;
  put(name, centre, svg, [shape], { bias: options.bias ?? 0 });
  return shape;
}
function lathe(name, origin, axis, profile, style = {}, options = {}) {
  const F = G.frameAlong(origin, axis);
  const shape = R.solid(A.solid(F, profile, { name, owner: options.owner }));
  const svg = `<g${options.attrs ?? ""}>${S(G.solidOf(profile, F, P, { smooth: options.smooth ?? "auto", steps: options.steps ?? 32 }), { tone: "mid", ...style })}${options.extra ?? ""}</g>`;
  put(name, G.add3(origin, G.mul3(F.a, (profile[0][0] + profile[profile.length - 1][0]) / 2)), svg, [shape], { bias: options.bias ?? 0 });
  return shape;
}
function prism(name, F, polygon, s0, s1, style = {}, options = {}) {
  const shape = R.solid(A.prism(F, polygon, s0, s1, { name, owner: options.owner }));
  const svg = `<g${options.attrs ?? ""}>${S(G.prismOf(F, polygon, s0, s1, P), { tone: "mid", ...style })}${options.extra ?? ""}</g>`;
  const c = polygon.reduce((sum, point) => [sum[0] + point[0] / polygon.length, sum[1] + point[1] / polygon.length], [0, 0]);
  const ref = G.add3(G.add3(G.add3(F.o, G.mul3(F.a, (s0 + s1) / 2)), G.mul3(F.u, c[0])), G.mul3(F.v, c[1]));
  put(name, ref, svg, [shape], { bias: options.bias ?? 0 });
  return shape;
}
function composite(name, ref, attrs, draw) {
  const out = [];
  const shapes = [];
  const owner = name;
  const b = {
    out, shapes,
    raw(svg) { out.push(svg); },
    capture(attributes, fn) { const from = out.length; fn(); const chunk = out.splice(from).join(""); out.push(`<g${attributes}>${chunk}</g>`); },
    box(plan, z, h, style = {}, options = {}) {
      const steps = options.steps ?? 4;
      shapes.push(R.solid(A.slab(plan, z, h, { name: `${name}.box${shapes.length}`, owner }, steps)));
      out.push(S(k.slabOf(plan, z, h, P, steps, options.bevel ?? 0.35), { tone: "mid", ...style }));
    },
    cylinder(x, y, r, z, h, style = {}, options = {}) {
      shapes.push(R.solid(A.cylinder(x, y, r, z, h, { name: `${name}.cyl${shapes.length}`, owner })));
      out.push(S(k.cylinder(x, y, r, z, h, P, options.steps ?? 24, options.bevel ?? 0), { tone: "mid", ...style }));
    },
    disc(origin, axis, length, r, style = {}) {
      const F = G.frameAlong(origin, axis);
      shapes.push(R.solid(A.disc(F, 0, length, r, { name: `${name}.disc${shapes.length}`, owner })));
      out.push(S(G.disc(0, length, r, F, P, { steps: 24 }), { tone: "mid", ...style }));
    },
    ball(centre, radius, style = {}) {
      shapes.push(R.solid(A.ball(centre, radius, { name: `${name}.ball${shapes.length}`, owner })));
      out.push(S(G.sphereOf(centre, radius, P, { steps: 24 }), { tone: "mid", ...style }));
    },
    lathe(origin, axis, profile, style = {}) {
      const F = G.frameAlong(origin, axis);
      shapes.push(R.solid(A.solid(F, profile, { name: `${name}.lathe${shapes.length}`, owner })));
      out.push(S(G.solidOf(profile, F, P, { smooth: "auto", steps: 28 }), { tone: "mid", ...style }));
    },
    prism(F, polygon, s0, s1, style = {}) {
      shapes.push(R.solid(A.prism(F, polygon, s0, s1, { name: `${name}.prism${shapes.length}`, owner })));
      out.push(S(G.prismOf(F, polygon, s0, s1, P), { tone: "mid", ...style }));
    },
  };
  draw(b);
  put(name, ref, `<g${attrs}>${out.join("")}</g>`, shapes);
}

function buildBase() {
  for (const [index, [x, y]] of byDepth(k.corners(BASE, 20)).entries()) {
    composite(`stand.foot${index}`, [x, y, -17], "", (b) => {
      b.cylinder(x, y, 8, -21, 2, { tone: "lo" });
      b.cylinder(x, y, 5.7, -19, 5, { tone: "mid" });
      b.cylinder(x, y, 4.2, -16, 2, { tone: "lo" });
    });
  }
  const corners = k.corners(BASE, 10);
  const baseExtra = [
    L(k.planOutline(k.insetPlan(BASE, 5), 0, P), { tone: "lo" }),
    L(corners.map(([x, y]) => k.ring(x, y, 2.1, 0, P, 16)).join(""), { tone: "lo" }),
    D(corners.map(([x, y]) => at([x, y, 0])), { size: 0.55 }),
  ].join("");
  box("stand.base", BASE, -14, 14, { tone: "lo", bevel: 1.4 }, { ground: true, steps: 9, bevel: 1.6, seam: -5, extra: baseExtra });
  const channel = { x: -158, y: -17, w: 316, d: 43, r: 4 };
  box("stand.channel", channel, 1, 1.2, { tone: "lo" }, { extra: L(k.planOutline(k.insetPlan(channel, 3), 2.2, P), { tone: "faint" }) });
  for (const y of [-18, 21]) {
    box(`stand.rail.${y}`, { x: -158, y, w: 316, d: 4.5, r: 1 }, 2.2, 3, { tone: "mid" }, {
      extra: D([-150, 150].map((x) => at([x, y + 2.25, 5.2])), { size: 0.45, tone: "lo" }),
    });
  }
  for (let x = -146; x <= 146; x += 20) {
    disc(`stand.roller.${x}`, [x, -11, 3.7], [0, 1, 0], 28, 1.5, { tone: "lo" });
    disc(`stand.axle.${x}`, [x, 17, 3.7], [0, 1, 0], 2.2, 1.1, { tone: "mid" });
  }
  for (const x of [-158, -83, -8, 67, 142]) {
    box(`stand.tie.${x}`, { x, y: -21, w: 4, d: 48, r: 1 }, 0, 1, { tone: "mid" }, {
      extra: D([[x + 2, -17, 1], [x + 2, 23, 1]].map(at), { size: 0.45, tone: "lo" }),
    });
  }
  const strip = { x: -160, y: 65, w: 318, d: 7, r: 1 };
  const ticks = k.topTicks(strip.x + 5, strip.x + strip.w - 5, 5, 5, strip.y + 0.5, 1, [2, 3.6], P);
  box("stand.ruler", strip, 0, 1, { tone: "lo", crease: "none" }, {
    extra: L(ticks.minor, { tone: "lo" }) + L(ticks.major, { tone: "mid" }) + D([at([strip.x + 2, 68.5, 1]), at([strip.x + strip.w - 2, 68.5, 1])], { size: 0.45 }),
  });
  const label = { x: -28, y: 53, w: 64, d: 9, r: 1.2 };
  box("stand.label", label, 0, 0.9, { tone: "lo", crease: "none" }, {
    extra: L(k.planOutline(k.insetPlan(label, 1.4), 0.9, P), { tone: "faint" }) +
      k.faceTextSvg(k.topMatrix([-24, 58], 0.9, P, "x"), "DREAMLOOM", { size: 3.1, tone: "mid" }) +
      D([at([33, 57.5, 0.9])], { size: 0.45 }),
  });
  for (const [index, [x, y]] of byDepth(k.corners(BASE, 5)).entries()) cylinder(`stand.guard${index}`, x, y, 2.7, 0, 3, { tone: "lo" }, { steps: 20 });
}

function buildScriptFeeder() {
  const tray = { x: -182, y: -10, w: 46, d: 39, r: 3 };
  box("script.tray", tray, 5.2, 4.8, { tone: "lo" }, { bevel: 0.8 });
  for (let i = 0; i < 4; i++) {
    const sheet = { x: -178 + i * 0.8, y: -6 + i * 0.45, w: 39, d: 31, r: 1.6 };
    const rules = Array.from({ length: 4 }, (_, j) => k.lineOnTop([sheet.x + 4, sheet.y + 6 + j * 5], [sheet.x + 15 + (j % 2) * 4, sheet.y + 6 + j * 5], 11.7 + i * 1.7, P)).join("");
    box(`script.leaf${i}`, sheet, 10 + i * 1.7, 1.7, { tone: i === 3 ? "hi" : "mid", crease: "lo" }, { extra: L(rules, { tone: "faint", free: true }) });
  }
  box("script.cheek.-184", { x: -184, y: -11, w: 4, d: 42, r: 1 }, 10, 26, { tone: "mid" }, { bevel: 0.6 });
  composite("script.cheek.-137", [-135, 10, 23], "", (b) => {
    b.box({ x: -137, y: -11, w: 4, d: 42, r: 1 }, 10, 26, { tone: "mid", bevel: 0.6 });
    for (const y of [-12, 31]) b.disc([-137, y, 15], [1, 0, 0], 2, 2, { tone: "lo" });
  });
  for (const y of [-12, 31]) disc(`script.feed.${y}`, [-180, y, 15], [1, 0, 0], 43, 4, { tone: "mid" });
  box("script.bridge", { x: -183, y: -12, w: 54, d: 4, r: 1 }, 36, 4, { tone: "mid" }, {
    extra: D([-178, -134].map((x) => at([x, -10, 40])), { size: 0.5, tone: "lo" }),
  });
  cylinder("script.pressure", -158, -14, 3, 31, 5, { tone: "mid" }, { knurl: 24 });
  const page = { x: -165, y: -7, w: 22, d: 31, r: 1.4 };
  composite("script.movingPage", [-154, 8, 17.5], ' data-part="script-page"', (b) => {
    b.box(page, 16.8, 1.3, { tone: "hi", crease: "lo" });
    b.raw(L(Array.from({ length: 6 }, (_, i) => k.lineOnTop([-161, -2 + i * 4], [-148 + (i % 2) * 3, -2 + i * 4], 18.1, P)).join(""), { tone: "faint", free: true }));
    b.raw(L(k.planOutline(k.insetPlan(page, 1.5), 18.1, P), { tone: "lo" }));
  });
}

function buildActor(index, x, y, z, female, variant) {
  cylinder(`character.base${index}`, x, y, 5.2, 10, 1, { tone: "lo" }, { owner: "character" });
  composite(`character.actor${index}`, [x, y, z + 8], ` data-actor="${index}"`, (b) => {
    const skin = variant % 2 ? "shade-3" : "top";
    b.capture(' data-order="0"', () => {
      for (const side of [-1, 1]) b.disc([x + side * 1.25, y, z], [0, 0, 1], 5, 0.85, { tone: "lo" });
      if (female) b.lathe([x, y, z + 3.7], [0, 0, 1], [[0, 3.2], [2.8, 2.1]], { tone: "shade-1" });
    });
    b.capture(' data-order="1"', () => {
      const torso = female ? [[0, 2.1], [1.5, 1.7, 1], [4.2, 2.5, 1], [5.2, 2.2]] : [[0, 2.3], [1, 2.3], [4.5, 2.7, 1], [5.4, 2.4]];
      b.lathe([x, y, z + 4.8], [0, 0, 1], torso, { tone: variant % 2 ? "shade-2" : "shade-1" });
      b.cylinder(x, y, 2.45, z + 4.8, 0.65, { tone: "lo" });
    });
    b.capture(' data-order="2"', () => {
      for (const side of [-1, 1]) {
        const shoulder = [x + side * 2.25, y, z + 9.1];
        const hand = variant === 2 && side === 1 ? [x + 5.2, y, z + 12.1] : [x + side * 3.8, y + 0.3, z + 5.4];
        const direction = G.unit3(G.sub3(hand, shoulder));
        b.disc(shoulder, direction, G.len3(G.sub3(hand, shoulder)), 0.68, { tone: skin });
        b.ball(hand, 0.78, { tone: skin });
      }
    });
    b.capture(' data-order="3"', () => {
      b.cylinder(x, y, 0.9, z + 9.8, 1.2, { tone: skin });
      b.ball([x, y, z + 12.6], 2.55, { tone: skin });
      b.ball([x, y - 0.55, z + 13.55], 2.45, { tone: "lo" });
      if (female) for (const side of [-1, 1]) b.disc([x + side * 1.85, y - 0.7, z + 8.5], [0, 0, 1], 4.5, 0.85, { tone: "lo" });
      b.raw(D([at([x - 0.85, y + 2.25, z + 12.8]), at([x + 0.85, y + 2.25, z + 12.8])], { size: 0.32, tone: "hi" }));
      b.raw(L(k.ring(x, y, 5.2, z - 0.05, P, 24), { tone: "mid" }));
    });
  });
}

function buildCharacterStation() {
  box("character.plinth", { x: -131, y: 20, w: 58, d: 37, r: 3 }, 5.2, 2.8, { tone: "lo" }, { owner: "character" });
  cylinder("character.turntable", -102, 38.5, 23, 8, 2, { tone: "mid", crease: "lo" }, { owner: "character", extra: L(k.radialTicks(-102, 38.5, 21.8, 40, 5, 10, [1.2, 2.4], P).minor, { tone: "lo" }) });
  for (const x of [-131, -75]) box(`character.arch.${x}`, { x, y: 35, w: 4, d: 7, r: 1 }, 8, 36, { tone: "mid" }, { owner: "character" });
  box("character.arch.top", { x: -131, y: 35, w: 60, d: 7, r: 1 }, 44, 4, { tone: "mid" }, { owner: "character" });
  const scanF = G.frameOf([-102, 38.5, 10], [0, 0, 1], [1, 0, 0], [0, 1, 0]);
  composite("character.scan", [-102, 38.5, 10.3], ' data-scan-ring', (b) => {
    b.shapes.push(R.solid(A.ring(scanF, 0, 0.6, 23.4, 24.2, { name: "character.scan.ring", owner: "character.scan" })));
    b.raw(S(G.ringBand(0, 0.6, 23.4, 24.2, scanF, P), { tone: "hi" }));
    b.box({ x: -127, y: 37, w: 1.2, d: 3, r: 0.3 }, 9.5, 1.6, { tone: "mid" });
    b.box({ x: -78, y: 37, w: 3.5, d: 3, r: 0.3 }, 9.5, 1.6, { tone: "mid" });
  });
  const actors = [[-114, 32], [-98, 32], [-114, 45], [-98, 45]];
  actors.forEach(([x, y], index) => buildActor(index, x, y, 11, index % 2 === 0, index));
  buildSoftbox("character.softbox", -145, 59, 27);
  cylinder("character.focus", -77, 38.5, 3.1, 29, 4, { tone: "mid" }, { owner: "character", knurl: 22, extra: L(k.lineOnTop([-77, 38.5], [-74.5, 38.5], 33, P), { tone: "hi", free: "end" }) });
}

function buildSoftbox(name, x, y, z) {
  cylinder(`${name}.foot`, x, y, 4.2, 0, 1.6, { tone: "lo" }, { owner: name });
  cylinder(`${name}.stand`, x, y, 1.25, 1.6, z - 1.6, { tone: "mid" }, { owner: name });
  box(`${name}.panel`, { x: x - 7, y: y - 1, w: 14, d: 2.4, r: 1.4 }, z, 13, { tone: "mid" }, { owner: name, bevel: 0.7 });
  box(`${name}.face`, { x: x - 5.8, y: y + 1.4, w: 11.6, d: 0.7, r: 0.8 }, z + 1.5, 10, { tone: "hi", crease: "lo" }, { owner: name });
  cylinder(`${name}.knob`, x + 3, y, 1.8, z - 2, 2, { tone: "lo" }, { owner: name, knurl: 16 });
}

function buildLocationStation() {
  box("location.platform", { x: -72, y: 20, w: 46, d: 37, r: 3 }, 5.2, 2.8, { tone: "lo" }, { owner: "location" });
  box("location.lift", { x: -71, y: 23, w: 42, d: 31, r: 2 }, 8, 2, { tone: "mid" }, { owner: "location", extra: L(k.planOutline({ x: -68, y: 26, w: 36, d: 25, r: 1 }, 10, P), { tone: "faint" }) });
  box("location.gantry.-71", { x: -71, y: 35, w: 4, d: 7, r: 1 }, 10, 35, { tone: "mid" }, { owner: "location" });
  box("location.gantry.-24", { x: -24, y: 35, w: 4, d: 7, r: 1 }, 8, 37, { tone: "mid" }, { owner: "location" });
  box("location.gantry.top", { x: -71, y: 35, w: 51, d: 7, r: 1 }, 45, 4, { tone: "mid" }, { owner: "location" });
  box("location.printhead", { x: -55, y: 33, w: 10, d: 11, r: 1.4 }, 39, 6, { tone: "hi", crease: "lo" }, { owner: "location", attrs: ' data-printhead', extra: D([at([-52, 44, 43]), at([-48, 44, 43])], { size: 0.45, tone: "hi" }) });
  composite("location.house", [-54, 35, 19], ' data-location-order="1"', (b) => {
    b.box({ x: -67, y: 26, w: 25, d: 18, r: 1.2 }, 10, 1.2, { tone: "lo" });
    b.box({ x: -65, y: 28, w: 21, d: 14, r: 0.8 }, 11.2, 12, { tone: "shade-2" });
    const roofF = G.frameOf([-54.5, 26.8, 23.2], [0, 1, 0], [1, 0, 0], [0, 0, 1]);
    b.prism(roofF, [[-12.5, 0], [12.5, 0], [0, 8]], 0, 16.4, { tone: "shade-1" });
    b.box({ x: -57, y: 42, w: 5, d: 0.8, r: 0.4 }, 11.2, 8, { tone: "lo" });
    for (const x of [-63, -49]) {
      b.box({ x, y: 42, w: 4, d: 0.8, r: 0.3 }, 16, 4, { tone: "top", crease: "lo" });
      b.raw(L(seg([x + 2, 42.8, 16], [x + 2, 42.8, 20]), { tone: "lo" }));
    }
  });
  composite("location.tree", [-35, 42, 20], ' data-location-order="3"', (b) => {
    b.cylinder(-35, 42, 1.5, 10, 11, { tone: "lo" });
    b.ball([-35, 42, 23], 5.5, { tone: "shade-2" });
    b.ball([-39, 41, 20.5], 4.2, { tone: "shade-1" });
    b.ball([-31.5, 41.5, 20.8], 4, { tone: "shade-3" });
  });
  composite("location.lamp", [-68, 46, 20], ' data-location-order="3"', (b) => {
    b.cylinder(-68, 46, 2.2, 10, 1, { tone: "lo" });
    b.cylinder(-68, 46, 0.75, 11, 15, { tone: "mid" });
    b.cylinder(-68, 46, 2.4, 26, 3.4, { tone: "hi" });
    b.cylinder(-68, 46, 2.8, 29.4, 1, { tone: "lo" });
  });
  buildSoftbox("location.softbox", -70, 61, 28);
}

function buildPropStation() {
  box("prop.bench", { x: -19, y: 20, w: 54, d: 37, r: 3 }, 5.2, 4.8, { tone: "lo" }, { owner: "prop", seam: 7 });
  for (const x of [-8, 5, 18]) cylinder(`prop.tray.${x}`, x, 37, 5.4, 10, 1, { tone: "mid" }, { owner: "prop", extra: L(k.ring(x, 37, 4.2, 11, P, 24), { tone: "faint" }) });
  composite("prop.book", [-8, 37, 13], ' data-prop="0"', (b) => {
    b.box({ x: -13, y: 32, w: 10, d: 10, r: 0.8 }, 11, 1.1, { tone: "shade-1" });
    b.box({ x: -12.4, y: 32.5, w: 8.8, d: 9, r: 0.5 }, 12.1, 2.1, { tone: "top" });
    b.box({ x: -13, y: 32, w: 10, d: 10, r: 0.8 }, 14.2, 1.1, { tone: "shade-2" });
    b.raw(L(k.lineOnTop([-11, 34], [-5, 34], 15.3, P) + k.lineOnTop([-11, 36], [-7, 36], 15.3, P), { tone: "faint", free: true }));
  });
  composite("prop.lantern", [5, 37, 17], ' data-prop="1"', (b) => {
    b.cylinder(5, 37, 3.8, 11, 1.4, { tone: "lo" });
    b.cylinder(5, 37, 3, 12.4, 7, { tone: "shade-3" });
    b.cylinder(5, 37, 3.8, 19.4, 1.4, { tone: "shade-1" });
    b.cylinder(5, 37, 1.2, 20.8, 1.2, { tone: "mid" });
    b.raw(L(k.sideRing([5, 37, 23], 3.6, "y", P), { tone: "mid" }));
    for (const side of [-1, 1]) b.disc([5 + side * 2.6, 37, 12.4], [0, 0, 1], 7, 0.35, { tone: "lo" });
  });
  composite("prop.umbrella", [18, 37, 18], ' data-prop="2"', (b) => {
    b.cylinder(18, 37, 0.7, 11, 12, { tone: "mid" });
    b.lathe([18, 37, 22.5], [0, 0, 1], [[0, 7.6], [1.4, 6.4, 1], [3.8, 2.4, 1], [4.8, 0.3, 1]], { tone: "shade-2" });
    b.ball([18, 37, 27.5], 0.75, { tone: "mid" });
    b.raw(L(Array.from({ length: 8 }, (_, i) => {
      const a = i * Math.PI / 4;
      return seg([18, 37, 27.2], [18 + Math.cos(a) * 7.2, 37 + Math.sin(a) * 7.2, 22.7]);
    }).join(""), { tone: "faint" }));
  });
  for (const x of [-18, 31]) box(`prop.press.${x}`, { x, y: 34, w: 4, d: 7, r: 1 }, 10, 32, { tone: "mid" }, { owner: "prop" });
  box("prop.press.top", { x: -18, y: 34, w: 53, d: 7, r: 1 }, 42, 4, { tone: "mid" }, { owner: "prop" });
  composite("prop.press.head", [5, 37, 34], ' data-press', (b) => {
    b.cylinder(5, 37, 1.5, 28, 14, { tone: "mid" });
    b.cylinder(5, 37, 5.2, 26, 2, { tone: "hi" });
    b.cylinder(5, 37, 3.8, 24, 2, { tone: "lo" });
  });
  cylinder("prop.handwheel", 27, 37.5, 4.5, 31, 2, { tone: "mid" }, { owner: "prop", knurl: 28, extra: L(k.radialTicks(27, 37.5, 3.6, 16, 4, 33, [0.8, 1.6], P).major, { tone: "lo" }) });
}

function buildStoryboardTable() {
  box("storyboard.table", { x: -102, y: -48, w: 64, d: 30, r: 3 }, 5.2, 4.8, { tone: "mid" }, { owner: "storyboard", bevel: 0.8 });
  box("storyboard.inlay", { x: -100, y: -46, w: 60, d: 26, r: 2 }, 10, 1, { tone: "lo", crease: "none" }, { owner: "storyboard" });
  for (let i = 0; i < 4; i++) {
    const x = -97 + i * 14;
    const card = { x, y: -42, w: 11.5, d: 18, r: 1 };
    const frame = { x: x + 1.2, y: -38.5, w: 9.1, d: 8.5, r: 0.5 };
    const art = [
      L(k.planOutline(frame, 12, P), { tone: "lo" }),
      L(path3([[x + 2, -36, 12], [x + 4.4, -33, 12], [x + 6.2, -35, 12], [x + 9.5, -31.5, 12]], true), { tone: "faint" }),
      L(k.lineOnTop([x + 2, -27], [x + 9, -27], 12, P) + k.lineOnTop([x + 2, -25], [x + 7, -25], 12, P), { tone: "faint", free: true }),
      D([at([x + 2, -40.5, 12]), at([x + 9.5, -40.5, 12])], { size: 0.32, tone: "lo" }),
    ].join("");
    box(`storyboard.card${i}`, card, 11, 1, { tone: i === 0 ? "hi" : "mid", crease: "lo" }, { owner: "storyboard", attrs: ` data-story-card="${i}"`, extra: art });
  }
  for (const x of [-99, -41]) {
    cylinder(`storyboard.hinge.${x}`, x, -21, 2.5, 11, 2, { tone: "lo" }, { owner: "storyboard" });
    cylinder(`storyboard.pin.${x}`, x, -21, 1.2, 13, 3, { tone: "mid" }, { owner: "storyboard" });
  }
}

function buildCarrier() {
  composite("assembly.carrier", [24, -12, 15], ' data-part="shot-carrier"', (b) => {
    b.box({ x: 1, y: -29, w: 46, d: 34, r: 3 }, 8, 3, { tone: "mid", lit: true });
    b.box({ x: 3, y: -27, w: 42, d: 30, r: 2 }, 11, 1.2, { tone: "hi", lit: true, crease: "lo" });
    for (const x of [8, 40]) for (const y of [-18, 5]) b.disc([x, y, 7.8], [0, 1, 0], 2, 2.6, { tone: "lo" });
    b.raw(L(k.planOutline({ x: 5, y: -25, w: 38, d: 26, r: 1 }, 12.2, P), { tone: "lo" }));
    b.capture(' data-carrier-assets', () => {
      b.box({ x: 6, y: -23, w: 15, d: 12, r: 0.7 }, 12.2, 7.5, { tone: "shade-2" });
      const roof = G.frameOf([13.5, -24, 19.7], [0, 1, 0], [1, 0, 0], [0, 0, 1]);
      b.prism(roof, [[-8.5, 0], [8.5, 0], [0, 5]], 0, 14, { tone: "shade-1" });
      b.box({ x: 11, y: -11.2, w: 4, d: 0.8, r: 0.3 }, 12.2, 5.5, { tone: "lo" });
      for (const [index, x] of [27, 36].entries()) {
        for (const side of [-1, 1]) b.disc([x + side * 0.8, -18, 12.2], [0, 0, 1], 3.5, 0.65, { tone: "lo" });
        b.lathe([x, -18, 15.4], [0, 0, 1], [[0, 1.7], [3.8, 2]], { tone: index ? "shade-2" : "shade-1" });
        b.ball([x, -18, 21], 1.9, { tone: "top" });
        b.ball([x, -18.4, 21.8], 1.8, { tone: "lo" });
        for (const side of [-1, 1]) b.disc([x + side * 1.7, -18, 18.5], [side * 0.35, 0, -1], 3.4, 0.5, { tone: "top" });
      }
      b.cylinder(41, -13, 2.5, 12.2, 1, { tone: "lo" });
      b.cylinder(41, -13, 2, 13.2, 5, { tone: "shade-3" });
      b.cylinder(41, -13, 2.6, 18.2, 1, { tone: "shade-1" });
      b.raw(L(k.sideRing([41, -13, 20], 2.4, "y", P), { tone: "mid" }));
    });
  });
}

function buildAssemblyConsole() {
  for (const [index, [x, y]] of [[40, 38], [81, 38], [40, 62], [81, 62]].entries()) cylinder(`assembly.leg${index}`, x, y, 2, 0, 5.2, { tone: "mid" }, { owner: "assembly" });
  box("assembly.console", { x: 38, y: 36, w: 45, d: 28, r: 3 }, 5.2, 6.8, { tone: "lo" }, { owner: "assembly", seam: 9 });
  box("assembly.desktop", { x: 40, y: 38, w: 41, d: 24, r: 2 }, 12, 1.2, { tone: "mid", crease: "lo" }, { owner: "assembly" });
  cylinder("assembly.jog", 69, 48, 8.2, 13.2, 2.5, { tone: "lo" }, {
    owner: "assembly",
    extra: L(k.ring(69, 48, 6.5, 15.7, P, 36), { tone: "mid" }) + L(k.radialTicks(69, 48, 7.5, 28, 4, 15.7, [0.9, 1.8], P).minor, { tone: "faint" }),
  });
  cylinder("assembly.jog.hub", 69, 48, 2.2, 15.7, 1.2, { tone: "hi" }, { owner: "assembly" });
  for (let i = 0; i < 4; i++) {
    box(`assembly.key${i}`, { x: 41 + i * 8, y: 58, w: 5.5, d: 3, r: 0.7 }, 13.2, 2, { tone: i === 3 ? "hi" : "mid" }, { owner: "assembly", extra: D([at([43.75 + i * 8, 59.5, 15.2])], { size: 0.4, tone: "lo" }) });
  }
  box("assembly.slate", { x: 42, y: 39, w: 15, d: 9, r: 0.8 }, 13.2, 4.5, { tone: "lo" }, {
    owner: "assembly",
    extra: L(k.planOutline({ x: 44, y: 41, w: 11, d: 5, r: 0.4 }, 17.7, P), { tone: "faint" }),
  });
  const clapperD = clapperPath(55);
  const clapperShape = R.solid(A.orientedBox([49, 48, 23], [[0.819, 0, -0.574], [0, 1, 0], [0.574, 0, 0.819]], [7.5, 0.8, 1.2], { name: "assembly.clapper", owner: "assembly" }));
  put("assembly.clapper", [49, 48, 23], `<g data-clapper><path class="iso-fill" d="${clapperD}"/><path class="iso-line" data-tone="hi" d="${clapperD}"/></g>`, [clapperShape]);
  cylinder("assembly.hinge", 42, 48, 1.5, 17.5, 2.5, { tone: "mid" }, { owner: "assembly" });
}

function clapperPath(angleDegrees) {
  const angle = angleDegrees * Math.PI / 180;
  const points = [[0, -1.3], [16, -1.3], [16, 1.3], [0, 1.3]].map(([x, z]) => [42 + x * Math.cos(angle) - z * Math.sin(angle), 48, 20 + x * Math.sin(angle) + z * Math.cos(angle)]);
  return path3(points, true);
}

function buildCamera() {
  composite("camera.dolly", [85, 0, 9], "", (b) => {
    b.box({ x: 58, y: -20, w: 54, d: 40, r: 4 }, 5.2, 3.8, { tone: "lo" });
    for (const y of [-16, 15]) b.box({ x: 61, y, w: 48, d: 3.5, r: 0.8 }, 9, 2, { tone: "mid" });
    for (const x of [65, 103]) for (const y of [-17, 17]) b.disc([x, y, 8.3], [0, 1, 0], 2, 3.1, { tone: "lo" });
  });
  cylinder("camera.head", 85, 0, 8, 9, 6, { tone: "mid" }, { owner: "camera" });
  cylinder("camera.post", 85, 0, 3, 15, 5, { tone: "lo" }, { owner: "camera" });
  composite("camera", [85, 0, 30], ' data-camera-body', (b) => {
    b.box({ x: 71, y: -7, w: 30, d: 21, r: 3 }, 20, 19, { tone: "mid", bevel: 0.8 });
    b.box({ x: 78, y: -3, w: 17, d: 4, r: 1 }, 39, 4, { tone: "lo" });
    b.box({ x: 80, y: -5, w: 13, d: 3, r: 0.8 }, 41, 2, { tone: "mid" });
    b.box({ x: 74, y: 14, w: 10, d: 2, r: 0.7 }, 25, 8, { tone: "lo" });
    for (let i = 0; i < 5; i++) b.cylinder(75 + i * 4.5, 12, 1.1, 39, 1, { tone: i === 2 ? "hi" : "lo" });
    b.box({ x: 99, y: 5, w: 4, d: 3, r: 0.6 }, 32, 3, { tone: "lo" });
  });
  box("camera.matte", { x: 76, y: 14, w: 19, d: 6, r: 1.2 }, 24, 14, { tone: "lo" }, { owner: "camera", bevel: 0.8 });
  const lensF = G.frameAlong([85.5, 20, 31], [0, 1, 0]);
  for (const [index, [length, r]] of [[3, 7.2], [4, 6.1], [5, 4.8], [6, 3.4]].entries()) {
    const shape = R.solid(A.disc(lensF, index * 2, index * 2 + 2, r, { name: `camera.lens${index}`, owner: "camera" }));
    put(`camera.lens${index}`, G.pointOf(lensF, index * 2 + 1, 0, 0), S(G.disc(index * 2, index * 2 + 2, r, lensF, P, { steps: 40 }), { tone: index === 3 ? "hi" : index % 2 ? "mid" : "lo", crease: "lo" }), [shape]);
  }
  disc("camera.follow.axle", [101, 0, 26], [1, 0, 0], 5, 1.2, { tone: "lo" }, { owner: "camera" });
  cylinder("camera.follow", 106, 0, 4.6, 25, 2, { tone: "mid" }, { owner: "camera", knurl: 30, extra: `<path data-focus-pointer class="iso-line" data-tone="hi" data-free="end" d="${k.lineOnTop([106, 0], [109.5, 0], 27, P)}"/>` });
  box("camera.monitor", { x: 103, y: 4, w: 22, d: 4, r: 1.5 }, 29, 15, { tone: "mid" }, { owner: "camera", bevel: 0.7 });
  const screenTransform = k.sideMatrix([103, 8.2], 0, P, "left");
  const screenText = `<g transform="${screenTransform}"><rect class="machine-screen" x="2" y="-42" width="18" height="11" rx="1"/><text class="machine-screen-text" data-job-text x="4" y="-35.5" font-size="3">QUEUED</text><rect class="machine-screen-track" x="3" y="-33" width="16" height="1"/><rect class="machine-screen-progress" data-job-progress x="3" y="-33" width="0" height="1"/></g>`;
  box("camera.screen", { x: 105, y: 8, w: 18, d: 0.8, r: 0.5 }, 31, 11, { tone: "lo", crease: "none" }, { owner: "camera", extra: screenText });
}

function reelSpokes(cx, y, cz, radius, angle) {
  return Array.from({ length: 6 }, (_, i) => {
    const a = angle + i * Math.PI / 3;
    const ux = Math.cos(a), uz = Math.sin(a), px = -uz * 0.32, pz = ux * 0.32;
    return path3([
      [cx + ux * 2.6 + px, y, cz + uz * 2.6 + pz],
      [cx + ux * radius + px, y, cz + uz * radius + pz],
      [cx + ux * radius - px, y, cz + uz * radius - pz],
      [cx + ux * 2.6 - px, y, cz + uz * 2.6 - pz],
    ], true);
  }).join("");
}
function buildReel(index, cx, cz) {
  const y = 44;
  const r = 10.5;
  composite(`output.reel${index}`, [cx, y + 1, cz], "", (b) => {
    b.cylinder(cx, 42, 1.8, 31, 12, { tone: "mid" });
    b.disc([cx, 41.5, cz], [0, 1, 0], 3, 2.2, { tone: "lo" });
    b.disc([cx, y, cz], [0, 1, 0], 1.4, r, { tone: "mid" });
    b.disc([cx, y + 1.4, cz], [0, 1, 0], 1.2, r - 1.2, { tone: "shade-2" });
    b.disc([cx, y + 2.6, cz], [0, 1, 0], 1.2, 3.2, { tone: "hi" });
    const F = G.frameAlong([cx, y + 3.8, cz], [0, 1, 0]);
    b.raw(L(G.circleOf(F, 0, r - 1.4, P, 40) + G.circleOf(F, 0, 3.4, P, 24), { tone: "lo" }));
    b.raw(`<path class="iso-line" data-tone="faint" data-reel-spokes="${index}" d="${reelSpokes(cx, y + 3.9, cz, r - 1.4, 0)}"/>`);
    b.raw(D([at([cx, y + 4, cz])], { size: 0.65, tone: "hi" }));
  });
}
function buildOutput() {
  box("output.base", { x: 126, y: 14, w: 49, d: 34, r: 4 }, 5.2, 2.8, { tone: "lo" }, { owner: "output" });
  box("output.body", { x: 130, y: 18, w: 41, d: 25, r: 3 }, 8, 23, { tone: "mid", bevel: 0.8 }, { owner: "output", seam: 26 });
  box("output.panel", { x: 134, y: 43, w: 33, d: 1.2, r: 1 }, 12, 14, { tone: "lo" }, { owner: "output", extra: D([at([138, 44.2, 15]), at([163, 44.2, 15]), at([138, 44.2, 23]), at([163, 44.2, 23])], { size: 0.45 }) });
  disc("output.lens.barrel", [150.5, 18, 22], [0, -1, 0], 8, 4.5, { tone: "lo" }, { owner: "output" });
  disc("output.lens.glass", [150.5, 10, 22], [0, -1, 0], 1.4, 3.2, { tone: "hi", crease: "lo" }, { owner: "output" });
  buildReel(0, 140, 43);
  buildReel(1, 161, 43);
  box("output.film.table", { x: 118, y: -10, w: 38, d: 24, r: 2 }, 5.2, 5.8, { tone: "lo" }, { owner: "output" });
  box("output.gate", { x: 145, y: 5, w: 12, d: 9, r: 1 }, 11, 7, { tone: "lo" }, { owner: "output" });
  for (let i = 0; i < 4; i++) {
    const frame = { x: 120 + i * 8, y: -8, w: 6.5, d: 11, r: 0.5 };
    box(`output.frame${i}`, frame, 11, 0.8, { tone: "hi", crease: "lo" }, { owner: "output", attrs: ` data-film-frame="${i}"`, extra: L(k.planOutline(k.insetPlan(frame, 1.1), 11.8, P), { tone: "lo" }) + D([at([frame.x + 1, frame.y + 1, 11.8]), at([frame.x + frame.w - 1, frame.y + 1, 11.8])], { size: 0.3, tone: "lo" }) });
  }
  box("output.monitor", { x: 135, y: 20, w: 31, d: 2.4, r: 1.4 }, 31, 20, { tone: "mid" }, { owner: "output", bevel: 0.7 });
  const faceY = 22.5;
  const facePath = (points) => path3(points.map(([x, z]) => [x, faceY, z]), true);
  const videoArt = [
    `<path class="machine-video-ground" d="${facePath([[137, 33], [164, 33], [164, 49], [137, 49]])}"/>`,
    `<path class="machine-video-set" d="${facePath([[140, 34], [151, 34], [151, 43], [140, 43]])}"/><path class="machine-video-roof" d="${facePath([[139, 43], [145.5, 48], [152, 43]])}"/>`,
    `<path class="machine-video-person" d="${facePath([[155, 35], [158, 35], [158.7, 41], [154.3, 41]])}"/><circle class="machine-video-person" cx="${at([156.5, faceY, 43])[0]}" cy="${at([156.5, faceY, 43])[1]}" r="1.6"/>`,
    `<path class="machine-video-person" d="${facePath([[160, 35], [162.5, 35], [163, 41], [159.5, 41]])}"/><circle class="machine-video-person" cx="${at([161.2, faceY, 43])[0]}" cy="${at([161.2, faceY, 43])[1]}" r="1.6"/>`,
    `<g transform="${k.sideMatrix([135, faceY + 0.1], 0, P, "left")}"><rect class="machine-screen-track" x="3" y="-35" width="25" height="0.8"/><rect class="machine-screen-progress" data-output-progress x="3" y="-35" width="0" height="0.8"/><text class="machine-screen-text" data-output-time x="20" y="-46" font-size="2.6">0.0s</text></g>`,
  ].join("");
  box("output.screen", { x: 137, y: 22.4, w: 27, d: 0.5, r: 0.5 }, 33, 16, { tone: "lo", crease: "none" }, { owner: "output", extra: videoArt });
  cylinder("output.crown", 172, 33, 3.2, 31, 3.4, { tone: "mid" }, { owner: "output", knurl: 22, extra: L(k.lineOnTop([172, 33], [174.4, 33], 34.4, P), { tone: "hi", free: "end" }) });
}

buildBase();
buildScriptFeeder();
buildCharacterStation();
buildLocationStation();
buildPropStation();
buildStoryboardTable();
buildCarrier();
buildAssemblyConsole();
buildCamera();
buildOutput();

A.settle(R, P);
R.items.sort((a, b) => a.key - b.key);
A.auditOrExit(R, P);

const halo = `<path class="iso-halo" d="${k.haloOf(BASE, -21, 14, P)}"/>`;
const svg = k.figureSvg({
  width: W,
  height: H,
  label: "DreamLoom 电影制片装配机。剧本页进入后，两男两女在选角转台生成，房屋树木在布景台生成，提灯书本雨伞在道具台生成；三路素材由台车送入镜头装配位，经摄影机拍摄与放映机收卷成为一卷影片。",
  body: [halo, ...R.items.map((item) => item.svg)],
});

const initial = frameAt(1, 0);
const body = k.plateHtml({
  fig: "FIG 01",
  title: "DreamLoom · 电影制片装配机",
  hint: "点步骤或用 ← → · 空格重放",
  readout: initial.readout,
  keys: [
    { mark: "lit", label: "镜头台车：把三路实体素材汇入同一镜头" },
    { mark: "raised", label: "选角、布景、道具三套独立生成工位" },
    { mark: "edge", label: "遮光斗、跟焦轮、场记板与放映片盘" },
  ],
  caption: `剧本经角色、场景、道具独立生成，再按镜头装配并生成影片。演示一卷 ${MODEL.shots.length} 镜、${TOTAL_SECONDS} 秒；机器与零件均为解释性模型，不表示模型耗时或产品上限。`,
  body: `<div class="iso-stage" tabindex="0" role="group" aria-label="电影制片装配机：方向键切换工序，空格重放当前工序"><div class="iso-art">${svg}</div></div><nav class="steps" aria-label="制片工序">${MODEL.phases.map((step, i) => `<button type="button" data-step="${i}" aria-current="${i === 1 ? "step" : "false"}"><span>0${i + 1}</span>${step.title}</button>`).join("")}</nav><section class="detail"><div><h2 data-step-title>${MODEL.phases[1].title}</h2><p data-step-detail>${DETAILS[1]}</p></div><div class="machine-tools"><button type="button" data-play>暂停演示</button><button type="button" data-replay>重放本步</button><button type="button" data-theme-toggle>切换主题</button></div></section><span class="machine-sr" role="status" aria-live="polite" data-status></span>`,
});

const extraCss = `<style>
.iso[data-theme="dark"]{--anatomy-page:#0d0f11;--anatomy-card:#17191c;--anatomy-paper:#17191c;--anatomy-text:#afb4bc;--anatomy-strong:#f0f2f5;--anatomy-muted:#858c96;--anatomy-face:#25292e;--anatomy-top:#30353b;--anatomy-shade-0:#141619;--anatomy-shade-1:#1c2024;--anatomy-shade-2:#24292f;--anatomy-shade-3:#2c3239;--anatomy-lit-top:#454c55;--anatomy-lit-shade:#30363e;--anatomy-hi:#e4e8ed;--anatomy-mid:#9aa2ad;--anatomy-lo:#606975;--anatomy-faint:#3b424b}
.iso[data-theme="light"]{--anatomy-page:#efede8;--anatomy-card:#faf8f3;--anatomy-paper:#faf8f3;--anatomy-text:#50545a;--anatomy-strong:#181b1f;--anatomy-muted:#777c83;--anatomy-face:#f0ede6;--anatomy-top:#faf7f0;--anatomy-shade-0:#b5b8b7;--anatomy-shade-1:#c6c9c6;--anatomy-shade-2:#d8dad5;--anatomy-shade-3:#e8e8e2;--anatomy-lit-top:#ffffff;--anatomy-lit-shade:#e6e5df;--anatomy-hi:#20262d;--anatomy-mid:#58616b;--anatomy-lo:#68727d;--anatomy-faint:#9ea6ac}
html,body{font-family:Inter,"SF Pro Display",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.iso-page{width:min(1120px,100% - 32px);margin:36px auto 64px}.iso-figure{margin:0}.iso-plate{padding:50px 24px 22px}.iso-stage{outline:none;overflow:hidden;border-radius:10px;touch-action:pan-y}.iso-stage:focus-visible{outline:1px solid var(--anatomy-mid);outline-offset:5px}.iso-art{width:100%;margin:auto}.iso-art svg{display:block;width:100%;height:auto;overflow:visible}
.steps{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:7px;margin:12px 0 0}.steps button,.machine-tools button{font:inherit;color:var(--anatomy-text);text-align:left;background:transparent;border:1px solid var(--anatomy-faint);border-radius:7px;padding:8px 9px;cursor:pointer;transition:background 180ms ease,border-color 180ms ease,color 180ms ease}.steps button span{display:block;font:10px var(--anatomy-mono);color:var(--anatomy-muted);margin-bottom:3px}.steps button[aria-current="step"]{color:var(--anatomy-strong);border-color:var(--anatomy-mid);background:color-mix(in srgb,var(--anatomy-face) 76%,transparent)}.steps button:hover,.machine-tools button:hover{border-color:var(--anatomy-mid)}
.detail{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;padding:14px 5px 0}.detail>div:first-child{max-width:76ch}.detail h2{font-size:15px;line-height:1.4;color:var(--anatomy-strong);font-weight:600;margin:0 0 3px}.detail p{font-size:13px;line-height:1.65;margin:0;color:var(--anatomy-text)}.machine-tools{display:flex;gap:6px;flex:none}.machine-tools button{font-size:11px;white-space:nowrap;padding:6px 8px}.machine-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
[data-actor],[data-location-order],[data-prop],[data-story-card],[data-carrier-assets],[data-film-frame]{will-change:opacity,transform}.machine-screen{fill:var(--anatomy-shade-0);stroke:var(--anatomy-lo);stroke-width:.45}.machine-screen-text{fill:var(--anatomy-hi);font-family:var(--anatomy-mono);letter-spacing:.02em}.machine-screen-track{fill:var(--anatomy-shade-2)}.machine-screen-progress{fill:var(--anatomy-hi)}.machine-video-ground{fill:var(--anatomy-shade-1)}.machine-video-set{fill:var(--anatomy-shade-3)}.machine-video-roof{fill:var(--anatomy-shade-0)}.machine-video-person{fill:var(--anatomy-hi)}
@media(max-width:720px){.iso-page{width:calc(100% - 16px);margin:18px auto 40px}.iso-plate{padding:48px 10px 64px}.iso-art{width:116%;margin-left:-8%}.steps{display:flex;gap:5px;overflow-x:auto;padding-bottom:4px}.steps button{flex:0 0 124px;font-size:11px;padding:7px}.detail{display:block;padding-top:10px}.detail p{font-size:12px}.machine-tools{margin-top:10px;flex-wrap:wrap}.iso-plate-corner[data-corner="readout"]{bottom:22px;max-width:62%;text-align:right;font-size:9px}.iso-plate-corner[data-corner="hint"]{bottom:0;max-width:58%;font-size:9px}}
@media(prefers-reduced-motion:reduce){[data-actor],[data-location-order],[data-prop],[data-story-card],[data-carrier-assets],[data-film-frame]{will-change:auto}}
</style>`;

const live = `
const P=${JSON.stringify(P)}, MODEL=${JSON.stringify(MODEL)}, TOTAL_SECONDS=${TOTAL_SECONDS}, DETAILS=${JSON.stringify(DETAILS)};
const clamp=${((value) => Math.min(1, Math.max(0, value))).toString()};
const smooth=${((value) => { const x = Math.min(1, Math.max(0, value)); return x * x * (3 - 2 * x); }).toString()};
const ease=${((value) => 1 - Math.pow(1 - Math.min(1, Math.max(0, value)), 3)).toString()};
const staged=${((progress, index, count, span = 0.58) => smooth((progress - index * (1 - span) / Math.max(1, count - 1)) / span)).toString()};
const frameAt=${frameAt.toString()};
const stage=document.querySelector('.iso-stage'), svg=stage.querySelector('svg'), readout=document.querySelector('[data-readout]');
const buttons=[...document.querySelectorAll('[data-step]')], title=document.querySelector('[data-step-title]'), detail=document.querySelector('[data-step-detail]'), status=document.querySelector('[data-status]');
const playButton=document.querySelector('[data-play]'), reduced=matchMedia('(prefers-reduced-motion: reduce)');
const actorEls=[...svg.querySelectorAll('[data-actor]')], locationEls=[...svg.querySelectorAll('[data-location-order]')], propEls=[...svg.querySelectorAll('[data-prop]')];
const storyEls=[...svg.querySelectorAll('[data-story-card]')], filmEls=[...svg.querySelectorAll('[data-film-frame]')];
const carrier=svg.querySelector('[data-part="shot-carrier"]'), carrierAssets=svg.querySelector('[data-carrier-assets]'), scriptPage=svg.querySelector('[data-part="script-page"]');
const scanRing=svg.querySelector('[data-scan-ring]'), printhead=svg.querySelector('[data-printhead]'), press=svg.querySelector('[data-press]'), clapper=svg.querySelector('[data-clapper]');
const focusPointer=svg.querySelector('[data-focus-pointer]'), jobText=svg.querySelector('[data-job-text]'), jobProgress=svg.querySelector('[data-job-progress]');
const outputTime=svg.querySelector('[data-output-time]'), outputProgress=svg.querySelector('[data-output-progress]');
const reelEls=[...svg.querySelectorAll('[data-reel-spokes]')];
let current=1, elapsed=reduced.matches?MODEL.phases[1].seconds:0, last=0, frame=0, visible=false, touring=!reduced.matches, paused=false, quiet=0;
const clampNumber=(v,a,b)=>Math.min(b,Math.max(a,v));
const move=(el,v)=>el&&el.setAttribute('transform',translateAlong(P,v));
const opacity=(el,v)=>{if(el)el.style.opacity=clampNumber(v,0,1).toFixed(3)};
function clapperPath(angleDegrees){const angle=angleDegrees*Math.PI/180;const points=[[0,-1.3],[16,-1.3],[16,1.3],[0,1.3]].map(([x,z])=>[42+x*Math.cos(angle)-z*Math.sin(angle),48,20+x*Math.sin(angle)+z*Math.cos(angle)]);return pathOf(points.map(p=>iso(p,P)),true)}
function reelSpokes(cx,y,cz,radius,angle){return Array.from({length:6},(_,i)=>{const a=angle+i*Math.PI/3,ux=Math.cos(a),uz=Math.sin(a),px=-uz*.32,pz=ux*.32;return pathOf([[cx+ux*2.6+px,y,cz+uz*2.6+pz],[cx+ux*radius+px,y,cz+uz*radius+pz],[cx+ux*radius-px,y,cz+uz*radius-pz],[cx+ux*2.6-px,y,cz+uz*2.6-pz]].map(p=>iso(p,P)),true)}).join('')}
function syncPhase(announce=false){stage.dataset.phase=String(current);buttons.forEach((b,i)=>b.setAttribute('aria-current',i===current?'step':'false'));title.textContent=MODEL.phases[current].title;detail.textContent=DETAILS[current];if(announce)status.textContent=MODEL.phases[current].title;playButton.textContent=touring?'暂停演示':'继续演示'}
function selectPhase(i,manual=true){current=(i+MODEL.phases.length)%MODEL.phases.length;elapsed=reduced.matches?MODEL.phases[current].seconds:0;if(manual){touring=false;clearTimeout(quiet);quiet=setTimeout(()=>{if(!reduced.matches){touring=true;syncPhase();run()}},6000)}syncPhase(manual);render();run()}
function generated(el,value,order){const q=current===0?1:smooth((value-order*.15)/.45);opacity(el,.12+.88*q);move(el,[0,0,-2.2*(1-q)])}
function render(){const f=frameAt(current,elapsed);readout.textContent=f.readout;
  actorEls.forEach((el,i)=>{opacity(el,.22+.78*f.actors[i]);[...el.querySelectorAll('[data-order]')].forEach(part=>generated(part,f.actors[i],Number(part.dataset.order)))});
  locationEls.forEach(el=>generated(el,f.location,Number(el.dataset.locationOrder)));
  propEls.forEach((el,i)=>{const v=f.props[i];opacity(el,.2+.8*v);move(el,[0,0,-2*(1-smooth(v))])});
  storyEls.forEach((el,i)=>opacity(el,.18+.82*staged(f.storyboard,i,4,.7)));
  move(scriptPage,[10*smooth(current===0?f.p:1),0,0]);move(carrier,[f.carrierX-24,0,0]);opacity(carrierAssets,f.assembled);move(carrierAssets,[0,0,3*(1-f.assembled)]);
  move(scanRing,[0,0,f.scan-10]);move(printhead,[f.printhead,0,0]);move(press,[0,0,f.press]);
  const cd=clapperPath(55*(1-f.shutter));clapper.querySelectorAll('path').forEach(path=>path.setAttribute('d',cd));
  const a=f.capture*Math.PI*4;focusPointer.setAttribute('d',lineOnTop([106,0],[106+Math.cos(a)*3.5,Math.sin(a)*3.5],27,P));
  const shot=Math.min(4,Math.floor(f.capture*4)+1);jobText.textContent=current===4?'SHOT '+shot+'/4':current===5?(f.job<.12?'QUEUED':f.job<.9?'RUN '+Math.round(f.job*100)+'%':'READY'):current===6?'READY':'4 SHOTS';
  jobProgress.setAttribute('width',(16*(current===4?f.capture:f.job)).toFixed(2));outputTime.textContent=(f.output*12).toFixed(1)+'s';outputProgress.setAttribute('width',(25*f.output).toFixed(2));
  filmEls.forEach((el,i)=>opacity(el,i<f.filmFrames?1:.16));
  const centres=[[140,47.9,43],[161,47.9,43]];reelEls.forEach((el,i)=>el.setAttribute('d',reelSpokes(...centres[i],9.1,f.reel*(i?-1:1))));
}
function tick(now){const dt=last?Math.min((now-last)/1000,1/30):1/60;last=now;const duration=MODEL.phases[current].seconds;
  if(touring&&!paused){elapsed+=dt;if(elapsed>=duration){current=(current+1)%MODEL.phases.length;elapsed=0;syncPhase()}}else if(!touring&&elapsed<duration&&!paused)elapsed=Math.min(duration,elapsed+dt);
  render();const busy=!paused&&elapsed<duration||touring&&!paused;frame=visible&&busy?requestAnimationFrame(tick):0}
function run(){if(reduced.matches){render();return}if(!frame&&visible){last=0;frame=requestAnimationFrame(tick)}}
buttons.forEach((button,i)=>button.addEventListener('click',()=>selectPhase(i)));
document.querySelector('[data-replay]').addEventListener('click',()=>selectPhase(current));
playButton.addEventListener('click',()=>{touring=!touring;if(touring&&elapsed>=MODEL.phases[current].seconds)elapsed=0;syncPhase();run()});
document.querySelector('[data-theme-toggle]').addEventListener('click',()=>{document.body.dataset.theme=document.body.dataset.theme==='light'?'dark':'light'});
stage.addEventListener('pointerenter',()=>{paused=true});stage.addEventListener('pointerleave',()=>{paused=false;run()});
stage.addEventListener('focus',()=>{paused=true;status.textContent=MODEL.phases[current].title});stage.addEventListener('blur',()=>{paused=false;run()});
stage.addEventListener('keydown',event=>{if(event.metaKey||event.ctrlKey||event.altKey)return;if(event.key==='ArrowRight'||event.key==='ArrowDown'){event.preventDefault();selectPhase(current+1)}else if(event.key==='ArrowLeft'||event.key==='ArrowUp'){event.preventDefault();selectPhase(current-1)}else if(event.key==='Home'){event.preventDefault();selectPhase(0)}else if(event.key==='End'){event.preventDefault();selectPhase(6)}else if(event.key===' '){event.preventDefault();selectPhase(current)}else if(event.key==='Escape'){touring=true;paused=false;syncPhase();run()}});
svg.addEventListener('click',event=>{if(event.target.closest('[data-actor],[data-location-order],[data-prop]'))selectPhase(1);else if(event.target.closest('[data-part="shot-carrier"]'))selectPhase(3);else if(event.target.closest('[data-camera-body]'))selectPhase(4);else if(event.target.closest('[data-part="script-page"]'))selectPhase(0)});
new IntersectionObserver(entries=>{visible=entries[entries.length-1].isIntersecting;if(visible)run();else if(frame){cancelAnimationFrame(frame);frame=0}},{rootMargin:'120px 0px'}).observe(stage);
reduced.addEventListener('change',()=>{if(reduced.matches){touring=false;elapsed=MODEL.phases[current].seconds;if(frame){cancelAnimationFrame(frame);frame=0}syncPhase();render()}});
syncPhase();render();
`;
const html = k.pageHtml({ title: "DreamLoom：电影制片装配机", theme: THEME, body, script: kitScript() + live, width: 1120 })
  .replace('<html lang="en">', '<html lang="zh-CN">')
  .replace('</head>', `${extraCss}</head>`);
const target = join(HERE, THEME === "light" ? "script-to-video-light.html" : "index.html");
writeFileSync(target, html);
console.log(`wrote ${target} · ${R.solids.length} recorded solids · ${R.items.length} painted items · concept: ${CONCEPT}`);
if (process.argv.includes("--parts")) console.log(PART_LIST.map(([group, parts]) => `${group}: ${parts.join("、")}`).join("\n"));
