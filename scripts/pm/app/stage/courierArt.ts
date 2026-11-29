import { box, contactShadow, cylinder, polygon, project, ringBand } from "./iso";
import type { StagePalette } from "./palette";

type Artist = CanvasRenderingContext2D;
type Profile = readonly (readonly [number, number])[];
type Vertex = readonly [number, number, number];

export const COURIER_ART = { width: 184, height: 102 } as const;

function face(ctx: Artist, paint: string, ...vertices: Vertex[]) {
  polygon(ctx, vertices.map(([x, y, z]) => project(x, y, z)), paint);
}

function surface(ctx: Artist, paint: string, outline: Profile, z: number) {
  polygon(ctx, outline.map(([x, y]) => project(x, y, z)), paint);
}

// Counterclockwise outlines expose the camera-facing edges of each plate.
function plate(ctx: Artist, outline: Profile, bottom: number, top: number, lid: string, left: string, right: string) {
  outline.forEach(([x, y], i) => {
    const [nextX, nextY] = outline[(i + 1) % outline.length];
    if (nextY - y <= nextX - x) return;
    face(ctx, nextY > y ? right : left,
      [x, y, top], [nextX, nextY, top], [nextX, nextY, bottom], [x, y, bottom]);
  });
  surface(ctx, lid, outline, top);
}

const apron: Profile = [
  [-34, -22], [-28, -28], [29, -28], [36, -21],
  [36, 20], [28, 28], [-28, 28], [-34, 22],
];

function drawApron(ctx: Artist, p: StagePalette, landingLight: string) {
  contactShadow(ctx, p, 0, 7, 61, 19);
  plate(ctx, apron, -5, -1, p.trim.top, p.board.left, p.board.right);
  plate(ctx, apron, -1, 1.5, p.pad.top, p.trim.left, p.trim.right);
  const center = project(0, 0, 1.5);
  ctx.save();
  ctx.translate(center.x, center.y);
  ctx.scale(1, .5);
  const spill = ctx.createRadialGradient(0, 0, 2, 0, 0, 36);
  spill.addColorStop(0, landingLight);
  spill.addColorStop(1, "transparent");
  ctx.fillStyle = spill;
  ctx.globalAlpha = .38;
  ctx.fillRect(-36, -36, 72, 72);
  ctx.restore();
  for (const radius of [35, 30]) {
    ctx.beginPath();
    ctx.ellipse(center.x, center.y, radius, radius / 2, 0, 0, Math.PI * 2);
    ctx.strokeStyle = radius === 35 ? landingLight : p.hull.top;
    ctx.lineWidth = radius === 35 ? 1.3 : .7;
    ctx.setLineDash(radius === 35 ? [13, 4] : []);
    ctx.stroke();
  }
  for (const side of [-1, 1]) {
    for (const x of [-24, -17, 16, 23]) {
      box(ctx, p.trim, x, side * 22 - 1, 1.5, 3, 2, 1, { top: p.ink });
    }
    face(ctx, landingLight, [7, side * 28, -.4], [23, side * 28, -.4],
      [23, side * 28, -1.4], [7, side * 28, -1.4]);
  }
  contactShadow(ctx, p, 0, 0, 32, 10);
}

// Each lift fan sits inside a swept wing, with a luminous intake ring and a
// recessed impeller. The near wing overlaps the keel in the board projection.
function wing(ctx: Artist, p: StagePalette, side: -1 | 1) {
  const shape: [number, number][] = [[-24, 6], [13, 5], [2, 16], [-15, 30], [-28, 29], [-26, 16]];
  const outline = shape.map(([x, y]): [number, number] => [x, y * side]);
  if (side < 0) outline.reverse();
  plate(ctx, outline, 9, 13, p.hull.right, p.hull.top, p.trim.top);
  face(ctx, p.muted, [-24, 6 * side, 13], [13, 5 * side, 13], [-16, 13 * side, 15]);
  face(ctx, p.emissive, [1, 14 * side, 13.1], [-15, 28 * side, 13.1],
    [-19, 28 * side, 13.1], [-1, 14 * side, 13.1]);
  const x = -16, y = 21 * side;
  cylinder(ctx, p.trim, x, y, 7, 10.5, 7);
  ringBand(ctx, p.hull, x, y, 14, 11, 8.8, 2.5, { top: p.ink, right: p.board.right });
  const hub = project(x, y, 16.6);
  ctx.strokeStyle = p.emissive;
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  ctx.ellipse(hub.x, hub.y, 8.8, 4.4, 0, 0, Math.PI * 2);
  ctx.stroke();
  for (let spoke = 0; spoke < 6; spoke++) {
    const a = spoke * Math.PI / 3;
    polygon(ctx, [hub,
      { x: hub.x + 6.9 * Math.cos(a), y: hub.y + 3.45 * Math.sin(a) },
      { x: hub.x + 6 * Math.cos(a + .53), y: hub.y + 3 * Math.sin(a + .53) },
    ], p.hull.left);
  }
  cylinder(ctx, p.trim, x, y, 16.6, 2.2, 1, { top: p.emissive });
}

function drawAircraft(ctx: Artist, p: StagePalette) {
  wing(ctx, p, -1);
  // Landing skids and the dark keel show underneath the pale shell.
  for (const side of [-1, 1]) {
    box(ctx, p.trim, -15, side * 9, 2, 24, 2, 2, { top: p.muted });
    box(ctx, p.hull, -9, side * 9, 4, 2.5, 2, 6);
  }
  const nose: Vertex = [41, 0, 11];
  face(ctx, p.trim.top, [-30, -7, 13], [-11, -11, 14], nose, [-16, 0, 8]);
  face(ctx, p.hull.top, [-29, 7, 13], [-11, 11, 15], nose, [-3, 5, 8], [-23, 5, 8]);
  face(ctx, p.ink, [-30, -7, 13], [-17, 0, 23], [12, 0, 18], nose, [-10, -11, 15]);
  face(ctx, p.hull.right, [-29, 7, 13], [-17, 0, 23], [12, 0, 18], nose, [-11, 11, 15]);
  wing(ctx, p, 1);
  // Faceted glass and its central spar form the cockpit above the wing roots.
  face(ctx, p.trim.left, [-14, -5, 20], [-7, 0, 27], [12, 0, 24], [22, 0, 16], [13, -5, 18]);
  face(ctx, p.emissive, [-7, 0, 27], [12, 0, 24], [22, 0, 16], [13, 6, 18], [-10, 5, 20]);
  face(ctx, p.ink, [-7, 0, 27], [12, 0, 24], [11, 1, 24], [-8, 1, 27]);
  face(ctx, p.trim.top, [4, 0, 25.5], [6, 0, 25.1], [9, 6, 18.8], [7, 6, 19.1]);
  for (const side of [-1, 1]) {
    face(ctx, p.hull.left, [-29, side * 5, 15], [-31, side * 7, 30], [-26, side * 7, 29], [-15, side * 5, 18]);
    face(ctx, p.emissive, [-31, side * 7, 30], [-26, side * 7, 29], [-24, side * 7, 27], [-30, side * 7, 28]);
  }
}

/** Two cached layers let CSS land the courier while the apron stays on the board. */
export function paintCourier(deck: HTMLCanvasElement, ship: HTMLCanvasElement, palette: StagePalette, landingLight: string) {
  const scale = 2;
  for (const [canvas, draw] of [[deck, drawApron], [ship, drawAircraft]] as const) {
    canvas.width = COURIER_ART.width * scale;
    canvas.height = COURIER_ART.height * scale;
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;
    ctx.setTransform(scale * 1.3, 0, 0, scale * 1.3, scale * 94, scale * 60);
    draw(ctx, palette, landingLight);
  }
}
