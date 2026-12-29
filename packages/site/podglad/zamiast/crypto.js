// Stands in for node:crypto. The browser computes SHA-256 only asynchronously, so the sums of the picked
// files are computed first (`policz`) and looked up here.
const sumy = new WeakMap();
export async function policz(lista) {
  for (const b of lista) {
    const skrot = new Uint8Array(await crypto.subtle.digest('SHA-256', b));
    sumy.set(b, [...skrot].map((x) => x.toString(16).padStart(2, '0')).join(''));
  }
}
export const createHash = () => {
  let dane;
  return {
    update(b) {
      dane = b;
      return this;
    },
    digest() {
      const suma = sumy.get(dane);
      if (suma === undefined) throw new Error('no sum for these bytes');
      return suma;
    },
  };
};
export const randomBytes = () => {
  throw new Error('read only');
};
