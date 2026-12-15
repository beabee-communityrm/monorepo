/**
 * A number from a text, the same for the same text: FNV-1a, then mixed so
 * similar texts get far apart numbers (MurmurHash3's finaliser)
 */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (const char of text) {
    value = Math.imul(value ^ char.charCodeAt(0), 0x01000193);
  }
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
  return (value ^ (value >>> 16)) >>> 0;
}

/** Numbers in [0, 1), the same sequence for the same seed (mulberry32) */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * A square logo with the name's initials on a colour of its own, so stacks
 * tell apart in the browser's tabs
 */
export function logoSvg(name: string): string {
  const words = name.split(/[^a-zA-Z0-9]+/).filter(Boolean);
  const initials = (
    words.length > 1 ? words[0][0] + words[1][0] : name.slice(0, 2)
  ).toUpperCase();
  const hue = hash(name) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">
  <rect width="400" height="400" rx="80" fill="hsl(${hue} 65% 42%)"/>
  <text x="200" y="200" dy="0.35em" text-anchor="middle" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="180" fill="#fff">${initials}</text>
</svg>`;
}

/**
 * An abstract picture: a gradient with circles and hills, its colours and
 * shapes taken from the seed text
 */
export function pictureSvg(
  seed: string,
  width: number,
  height: number
): string {
  const seedHash = hash(seed);
  const hue = seedHash % 360;
  const next = random(seedHash);
  const circles = Array.from({ length: 6 }, () => {
    const r = (0.05 + next() * 0.2) * width;
    return `<circle cx="${Math.round(next() * width)}" cy="${Math.round(next() * height * 0.7)}" r="${Math.round(r)}" fill="#fff" fill-opacity="${(0.1 + next() * 0.2).toFixed(2)}"/>`;
  });
  const hills = [0.65, 0.8].map((level, i) => {
    const y = height * level;
    const peak = height * (level - 0.15 - next() * 0.1);
    return `<path d="M0 ${y} Q${Math.round(width * (0.2 + next() * 0.6))} ${Math.round(peak)} ${width} ${Math.round(y)} V${height} H0 Z" fill="hsl(${(hue + 150 + i * 20) % 360} 45% ${30 - i * 8}%)"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="hsl(${hue} 70% 60%)"/>
      <stop offset="1" stop-color="hsl(${(hue + 50) % 360} 70% 45%)"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#sky)"/>
  ${circles.join('\n  ')}
  ${hills.join('\n  ')}
</svg>`;
}
