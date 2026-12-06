// Referencia en JavaScript del resumen H64, del cifrado de `cifra` y de los
// bloques de `cadena`. Está escrita aparte de los programas en Pampa para que
// las pruebas puedan cruzar un resultado contra el otro.

const rotl = (x, n) => (x << n) | (x >>> (32 - n));

export class H64 {
  constructor() {
    this.s = [0x50414d50, 0x41533634, 0x9e3779b9 | 0, 0x7f4a7c15];
    this.w = 0;
    this.k = 0;
    this.n = 0;
  }

  clone() {
    const h = new H64();
    h.s = this.s.slice();
    h.w = this.w;
    h.k = this.k;
    h.n = this.n;
    return h;
  }

  mix(rounds) {
    let [a, b, c, d] = this.s;
    for (let i = 0; i < rounds; i++) {
      a = (a + b) | 0; d = rotl(d ^ a, 16);
      c = (c + d) | 0; b = rotl(b ^ c, 12);
      a = (a + b) | 0; d = rotl(d ^ a, 8);
      c = (c + d) | 0; b = rotl(b ^ c, 7);
    }
    this.s = [a, b, c, d];
  }

  byte(x) {
    this.w |= (x & 255) << (this.k * 8);
    this.k++;
    this.n++;
    if (this.k === 4) {
      this.s[0] ^= this.w;
      this.mix(4);
      this.w = 0;
      this.k = 0;
    }
    return this;
  }

  word(v) {
    return this.byte(v).byte(v >>> 8).byte(v >>> 16).byte(v >>> 24);
  }

  bytes(data) {
    for (const x of data) this.byte(x);
    return this;
  }

  text(s) {
    for (const ch of s) this.byte(ch.charCodeAt(0));
    return this;
  }

  // Devuelve [a, b] como números sin signo. No cambia el estado.
  end() {
    const h = this.clone();
    const n = h.n;
    h.byte(0x80);
    while (h.k !== 0) h.byte(0);
    h.s[3] ^= n;
    h.s[2] ^= 255;
    h.mix(8);
    return [h.s[0] >>> 0, h.s[1] >>> 0];
  }
}

export const hex8 = (v) => (v >>> 0).toString(16).padStart(8, '0');
export const hex16 = ([a, b]) => hex8(a) + hex8(b);
export const h64 = (data) => hex16(new H64().bytes(data).end());

// --- cifra ------------------------------------------------------------------

function keys(password) {
  let [a, b] = new H64().text('cifra').text(password).end();
  for (let i = 0; i < 64; i++) [a, b] = new H64().word(a).word(b).text(password).end();
  const rk = [];
  for (let i = 0; i < 16; i++) rk.push(new H64().word(a).word(b).word(i).end()[0]);
  const mac = new H64().word(a).word(b).word(255).end();
  return { rk, mac };
}

function f(x, k) {
  let t = (x + k) | 0;
  t ^= rotl(t, 13);
  t = Math.imul(t, 0x9e3779b1 | 0);
  t ^= t >>> 15;
  return t;
}

// Un bloque de 64 bits (l, r) por las 16 vueltas.
function block(rk, l, r) {
  for (let i = 0; i < 16; i++) [l, r] = [r, l ^ f(r, rk[i])];
  return [l, r];
}

function stream(rk, n0, n1, data) {
  const out = new Uint8Array(data.length);
  let ks = [];
  for (let i = 0; i < data.length; i++) {
    if (i % 8 === 0) {
      const [l, r] = block(rk, n0, (n1 + i / 8) | 0);
      ks = [l, l >>> 8, l >>> 16, l >>> 24, r, r >>> 8, r >>> 16, r >>> 24];
    }
    out[i] = data[i] ^ ks[i % 8];
  }
  return out;
}

const le = (v) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const word = (data, i) => (data[i] | (data[i + 1] << 8) | (data[i + 2] << 16) | (data[i + 3] << 24)) >>> 0;
const MAGIC = [80, 67, 49, 10]; // "PC1\n"

const tag = (mac, n0, n1, plain) => new H64().word(mac[0]).word(mac[1]).word(n0).word(n1).bytes(plain).end();

export function encrypt(password, plain, tics = 0) {
  const { rk, mac } = keys(password);
  const [n0, n1] = new H64().word(mac[1]).word(mac[0]).bytes(plain).word(tics).end();
  const t = tag(mac, n0, n1, plain);
  return Uint8Array.from([...MAGIC, ...le(n0), ...le(n1), ...stream(rk, n0, n1, plain), ...le(t[0]), ...le(t[1])]);
}

// Devuelve el texto original, o null si la clave no es o el archivo cambió.
export function decrypt(password, data) {
  if (data.length < 20 || MAGIC.some((x, i) => data[i] !== x)) return null;
  const { rk, mac } = keys(password);
  const n0 = word(data, 4);
  const n1 = word(data, 8);
  const plain = stream(rk, n0, n1, data.slice(12, data.length - 8));
  const t = tag(mac, n0, n1, plain);
  return t[0] === word(data, data.length - 8) && t[1] === word(data, data.length - 4) ? plain : null;
}

// --- cadena -----------------------------------------------------------------

export const BITS = 10; // ceros con los que tiene que empezar el resumen de un bloque

const blockHash = (index, prev, tics, data, nonce) => new H64().text(`${index} ${prev} ${tics} ${data}\n`).word(nonce).end();

export function mine(index, prev, tics, data) {
  for (let nonce = 0; ; nonce++) {
    const h = blockHash(index, prev, tics, data, nonce);
    if (h[0] >>> (32 - BITS) === 0) return `${index} ${prev} ${tics} ${hex8(nonce)} ${hex16(h)} ${data}\n`;
  }
}

// Arma una cadena válida con esos textos.
export function chain(...texts) {
  let prev = '0'.repeat(16);
  let out = '';
  texts.forEach((data, index) => {
    const line = mine(index, prev, 100 + index, data);
    prev = line.split(' ')[4];
    out += line;
  });
  return out;
}

// Revisa una cadena. Devuelve la cantidad de bloques, o -1 si algo no cierra.
export function verify(text) {
  if (text === '' || !text.endsWith('\n')) return -1;
  let prev = '0'.repeat(16);
  const lines = text.slice(0, -1).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\d{1,10}) ([0-9a-f]{16}) (\d{1,10}) ([0-9a-f]{8}) ([0-9a-f]{16}) ([\x20-\x7e]{1,47})$/.exec(lines[i]);
    if (!m || m[1] !== String(i) || m[2] !== prev) return -1;
    const h = blockHash(i, prev, m[3], m[6], parseInt(m[4], 16));
    if (hex16(h) !== m[5] || h[0] >>> (32 - BITS) !== 0) return -1;
    prev = m[5];
  }
  return lines.length;
}
