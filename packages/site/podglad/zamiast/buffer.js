// The few methods of Buffer that the scanner and the manifest check use.
class Bufor extends Uint8Array {
  static from(x) {
    return new Bufor(x);
  }
  swap16() {
    for (let i = 0; i + 1 < this.length; i += 2) {
      const t = this[i];
      this[i] = this[i + 1];
      this[i + 1] = t;
    }
    return this;
  }
  toString(jak) {
    const kod = jak === 'utf16le' ? 'utf-16le' : 'utf-8';
    return new TextDecoder(kod, { ignoreBOM: true }).decode(this);
  }
}
globalThis.Buffer ??= Bufor;
export const Buffer = globalThis.Buffer;
