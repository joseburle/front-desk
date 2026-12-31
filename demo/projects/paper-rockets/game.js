// One flight of the paper rocket. Wind is in metres a second, from left to right.
const clouds = [[250, 190, 90], [610, 130, 120], [930, 230, 100]];
export function step(r, wind, dt) {
  r.vx += wind * 0.08 * dt;
  r.vy += 9.8 * dt;
  r.x += r.vx * dt;
  r.y += r.vy * dt;
  return r;
}
export const hits = r => clouds.some(([x, y, w]) => r.x > x && r.x < x + w && Math.abs(r.y - y) < 20);
