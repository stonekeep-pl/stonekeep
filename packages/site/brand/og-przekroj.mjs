// Only the picture for social networks: ../og-przekroj.png (1200 x 630, at most 300 kB) from og-przekroj.html and its plate og-kamien.webp.
//   node packages/site/brand/og-przekroj.mjs [path-to-browser]
// The plate is a photograph of the same scene as the first screen; the type over it is live, so new words need no new plate.
// make-images.mjs does the same and the icons as well.
process.env.TYLKO_OG = '1';
await import('./make-images.mjs');
