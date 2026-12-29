// A small made-up Board Game Wall for the local site and the tests: catalog, favorites and drawn covers.
const titles = ['Amber Harbor', 'Beacon Rush', 'Castle of Salt', 'Dune Riders', 'Echo Valley', 'Foxglove', 'Glass Orchard', 'Harvest Moons', 'Iron Lagoon', 'Juniper Trail', 'Kites and Kings', 'Lantern Market'];
const games = titles.map((title, i) => ({
  id: i + 1, title, thumb: `covers/${i + 1}.svg`, type: i === 11 ? 'expansion' : 'base',
  players: { text: `2–${4 + (i % 3)}` }, playingTime: { text: String(30 + (i % 4) * 30) },
}));
const cover = (g) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="hsl(${g.id * 47} 55% 32%)"/><circle cx="100" cy="85" r="48" fill="hsl(${g.id * 47 + 40} 75% 62%)"/><text x="100" y="172" fill="#fff" font-family="sans-serif" font-size="20" text-anchor="middle">${g.title}</text></svg>`;

// path: what follows /wall in the address. Returns [content type, body] or null.
export function wallFile(path) {
  if (path === '/catalog.json') return ['application/json', JSON.stringify({ games })];
  if (path === '/api/state') return ['application/json', JSON.stringify({ favorites: [2, 5, 7] })];
  const g = games.find((x) => path === `/${x.thumb}`);
  return g ? ['image/svg+xml', cover(g)] : null;
}
