// Archivos con huecos: moverse más allá del final (SYS_SEEK en modo 3) y
// escribir ahí deja en el medio un hueco que no ocupa sectores y se lee como
// ceros. Cada caso se mira por el kernel (cp y un lector), por el anfitrión
// sobre la imagen del disco y después de reiniciar, y los sectores libres
// tienen que dar exactos.

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem, openStored } from '../src/build.js';
import * as pfs from '../src/pfs.js';
import { boot, read } from './helpers.js';

const LONG = 900_000_000;
const { PFS } = pfs;
const S = 512;
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const text = (data) => data && String.fromCharCode(...data);
const pattern = (n, seed = 0) => Uint8Array.from({ length: n }, (_, i) => ((i * 7 + seed * 13) % 250) + 1); // sin ceros
const dv = (d) => new DataView(d.buffer, d.byteOffset, d.byteLength);
const FAT = (s) => 512 + 4 * s;
const DIR_AT = PFS.DIR_START * 512;
const HOLA = 'Hola desde un proceso de usuario de PampaOS.\n';
const T1 = Date.UTC(2026, 11, 10, 14, 5, 30) / 1000;
const T2 = Date.UTC(2026, 11, 11, 9, 0, 0) / 1000;

function entryOf(d, name) {
  for (let i = 0; i < PFS.DIR_ENTRIES; i++) {
    const at = DIR_AT + i * 32;
    if (d[at + 28] === 1 && d[at + 30] === 0 && text(d.subarray(at, at + name.length + 1)) === `${name}\0`) return at;
  }
  throw new Error(name);
}

// Lo que tiene que pasar, llevado aparte: el contenido y qué sectores del
// archivo están de verdad en el disco.
class Model {
  constructor(init = new Uint8Array(0)) {
    this.pos = 0; // la posición del descriptor
    this.data = Uint8Array.from(init);
    this.real = new Set();
    for (let k = 0; k < Math.ceil(init.length / S); k++) this.real.add(k);
  }

  write(pos, len, c) {
    if (len === 0) return;
    if (pos + len > this.data.length) { const d = new Uint8Array(pos + len); d.set(this.data); this.data = d; }
    this.data.fill(c, pos, pos + len);
    for (let k = pos >> 9; k <= (pos + len - 1) >> 9; k++) this.real.add(k);
  }

  cut(size) {
    this.data = this.data.slice(0, size);
    for (const k of [...this.real]) if (k >= Math.ceil(size / S)) this.real.delete(k);
  }

  append(str) { this.write(this.data.length, str.length, 0); this.data.set(bytes(str), this.data.length - str.length); }
}

// Un programa en Pampa que hace esas operaciones sobre "f" abierto en modo 3:
// ['w', posicion, largo, letra] (mover y grabar), ['c', tamaño], y, sin
// moverse antes, desde donde quedó la posición: ['g', largo, letra] (grabar)
// y ['l', largo] (leer). Devuelve también lo que tiene que imprimir y deja
// el modelo al día.
function script(ops, model, file = 'f') {
  let body = '';
  let expect = '';
  for (const [op, a, b, c] of ops) {
    if (op === 'w') {
      body += `    llenar(b, ${b}, ${c}); n(mover(fd, ${a})); n(grabar(fd, b, ${b}));\n`;
      expect += `${a} ${b} `;
      model.write(a, b, c);
      model.pos = a + b;
    } else if (op === 'g') {
      body += `    llenar(b, ${a}, ${b}); n(grabar(fd, b, ${a}));\n`;
      expect += `${a} `;
      model.write(model.pos, a, b);
      model.pos += a;
    } else if (op === 'l') {
      const got = Math.max(0, Math.min(a, model.data.length - model.pos));
      const part = model.data.subarray(model.pos, model.pos + got);
      body += `    n(leer(fd, b, ${a})); n(suma(b, ${got}));\n`;
      expect += `${got} ${part.reduce((x, y) => x + y, 0)} `;
      model.pos += got;
    } else {
      body += `    n(cortar(fd, ${a}));\n`;
      expect += `${a} `;
      model.cut(a);
      if (model.pos > a) model.pos = a;
    }
  }
  const source = `func n(v) { escribir_num(v); escribir(" "); }
    func llenar(b, cuantos, c) { var i = 0; mientras (i < cuantos) { ponerbyte(b, i, c); i = i + 1; } }
    func suma(b, cuantos) { var i = 0; var s = 0; mientras (i < cuantos) { s = s + byte(b, i); i = i + 1; } devolver s; }
    func principal(args) {
      var b[400];
      var fd = abrir("${file}", 3);
      si (fd < 0) { escribir("no abre"); devolver; }
${body}      cerrar(fd);
    }`;
  return { source, expect };
}

// Lee un tramo por el kernel, de a pedazos de 300, y dice cuántos bytes
// leyó, la suma y cuántos no eran cero.
const LEE = `func n(v) { escribir_num(v); escribir(" "); }
  func numero(t, desde) { var v = 0; var i = desde; mientras (byte(t, i) >= '0' && byte(t, i) <= '9') { v = v * 10 + byte(t, i) - '0'; i = i + 1; } devolver v; }
  func principal(args) {
    var b[80];
    var i = 0; var pos; var falta; var leidos = 0; var suma = 0; var llenos = 0; var k; var r; var pedir;
    var fd = abrir("f", 0);
    pos = numero(args, 0);
    mientras (byte(args, i) != ' ') { i = i + 1; }
    falta = numero(args, i + 1);
    n(mover(fd, pos));
    mientras (falta > 0) {
      pedir = 300; si (falta < 300) { pedir = falta; }
      r = leer(fd, b, pedir);
      si (r <= 0) { romper; }
      k = 0;
      mientras (k < r) { suma = suma + byte(b, k); si (byte(b, k) != 0) { llenos = llenos + 1; } k = k + 1; }
      leidos = leidos + r; falta = falta - r;
    }
    cerrar(fd);
    n(leidos); n(suma); n(llenos);
  }`;

async function machine(options = {}) {
  const m = await boot(options);
  m.settle = () => { while (!m.cpu.diskSettled) m.cpu.run(100); };
  m.bytes = (name) => { m.settle(); return pfs.read(m.disk, name); };
  m.free = () => { m.settle(); return pfs.freeSectors(m.disk); };
  m.real = (name) => { m.settle(); return pfs.sectorsOf(m.disk, name); };
  m.run = (line) => m.command(line, LONG).slice(line.length + 1).replace(/(\/\S* )?pampa> $/, '');
  return m;
}

function slice(model, pos, len) {
  const part = model.data.subarray(pos, pos + len);
  return `${pos} ${part.length} ${part.reduce((a, x) => a + x, 0)} ${part.filter((x) => x !== 0).length} `;
}

// Mira el archivo de las tres maneras y deja todo como estaba.
async function check(m, model, base, caso, { reboot = false } = {}) {
  const file = 'f';
  assert.deepEqual(m.bytes(file), model.data, `${caso}: el anfitrión lee lo mismo`);
  assert.equal(m.real(file), model.real.size, `${caso}: sectores que ocupa`);
  assert.equal(m.free(), base - model.real.size, `${caso}: sectores libres`);
  const total = model.data.length;
  for (const [pos, len] of [[Math.min(300, total), 1100], [(total >> 1) + 3, 517]]) {
    if (total > 20000 || pos > total) continue; // los grandes se miran con la copia
    assert.equal(m.run(`lee ${pos} ${len}`), slice(model, pos, len), `${caso}: leer ${len} desde ${pos}`);
  }
  assert.equal(m.run(`cp ${file} copia`), '', caso);
  assert.deepEqual(m.bytes('copia'), model.data, `${caso}: la copia`);
  assert.equal(m.real('copia'), Math.ceil(total / S), `${caso}: la copia no tiene huecos`);
  assert.equal(m.run('rm copia'), '', caso);
  if (reboot) {
    const again = await machine({ disk: (m.settle(), m.disk.slice()) });
    assert.equal(again.run(`cp ${file} copia`), '', `${caso}: tras reiniciar`);
    assert.deepEqual(again.bytes('copia'), model.data, `${caso}: tras reiniciar`);
    assert.equal(again.run('hola >> f'), '', `${caso}: tras reiniciar`);
    assert.deepEqual(again.bytes('f').subarray(0, total), model.data, `${caso}: tras reiniciar`);
    assert.equal(text(again.bytes('f').subarray(total)), HOLA, `${caso}: tras reiniciar`);
  }
  assert.equal(m.free(), base - model.real.size, `${caso}: nada se perdió en el camino`);
}

async function scenario(caso, init, ops, options = {}) {
  const model = new Model(init);
  const { source, expect } = script(ops, model);
  let base;
  const m = await machine({
    ...options,
    pampa: { ops: source, lee: LEE },
    prepare: (d) => { options.prepare?.(d); base = pfs.freeSectors(d); pfs.write(d, 'f', init); },
  });
  assert.equal(m.run('ops'), expect, caso);
  await check(m, model, base, caso, { reboot: options.reboot });
  return { m, model, base };
}

async function finish({ m, base }, caso) {
  assert.equal(m.run('rm f'), '', caso);
  assert.equal(m.free(), base, `${caso}: al borrarlo vuelve todo`);
}

test('escribir más allá del final deja un hueco que no ocupa lugar y se lee como ceros', async () => {
  const cases = {
    'hueco al principio, archivo vacío': [new Uint8Array(0), [['w', 5000, 10, 65]]],
    'hueco al principio, justo en un borde de sector': [new Uint8Array(0), [['w', 4096, 512, 66]]],
    'hueco en el medio': [pattern(700), [['w', 3000, 100, 67]]],
    'hueco de un sector justo': [pattern(512, 1), [['w', 1024, 1, 68]]],
    'sin hueco: el sector que sigue': [pattern(512, 2), [['w', 512, 3, 69]]],
    'dentro del mismo sector, más allá del final': [pattern(10, 3), [['w', 100, 5, 70]]],
    'más allá del final, en el sector siguiente al último a medias': [pattern(600, 4), [['w', 2048, 20, 71]]],
    'dos huecos': [pattern(100, 5), [['w', 2000, 10, 72], ['w', 9000, 10, 73]]],
    'un hueco grande': [pattern(100, 6), [['w', 700000, 3, 74]]],
    'escritura larga que empieza en el hueco que ella misma deja': [pattern(100, 7), [['w', 3000, 1600, 75]]],
  };
  for (const [caso, [init, ops]] of Object.entries(cases)) {
    const s = await scenario(caso, init, ops, { reboot: /principio, archivo|en el medio|grande/.test(caso) });
    assert.ok(s.model.real.size < Math.ceil(s.model.data.length / S) || caso.startsWith('sin hueco') || caso.startsWith('dentro'), caso);
    await finish(s, caso);
  }
});

test('llenar un hueco: el primero, el del medio y el último sector, y escrituras que cruzan dato, hueco y dato', async () => {
  const hole = [pattern(100, 1), [['w', 512 * 7, 10, 65]]]; // sectores 1 a 6 vacíos
  const cases = {
    'el primer sector del hueco': [['w', 512 + 5, 3, 66]],
    'el último sector del hueco': [['w', 512 * 6 + 500, 3, 66]],
    'uno del medio': [['w', 512 * 3, 512, 66]],
    'primero, último y medio, en ese orden': [['w', 512, 1, 66], ['w', 512 * 6, 1, 67], ['w', 512 * 3 + 9, 1, 68]],
    'último, primero y medio': [['w', 512 * 6 + 511, 1, 66], ['w', 512 + 511, 1, 67], ['w', 512 * 4, 1, 68]],
    'todos, de atrás para adelante': [6, 5, 4, 3, 2, 1].map((k) => ['w', 512 * k + k, 2, 66 + k]),
    'todos, de adelante para atrás': [1, 2, 3, 4, 5, 6].map((k) => ['w', 512 * k + 100, 2, 66 + k]),
    'del dato al hueco': [['w', 50, 1000, 66]],
    'del hueco al dato': [['w', 512 * 6 + 200, 600, 66]],
    'dato, hueco entero y dato, de a pedazos': [['w', 90, 1600, 66], ['w', 1690, 1600, 67], ['w', 3290, 400, 68]],
    'adentro del hueco, cruzando dos sectores': [['w', 512 * 3 - 4, 8, 66]],
    'adentro del hueco, tres sectores justos': [['w', 512 * 2, 1536, 66]],
    'lo mismo dos veces no ocupa más': [['w', 512 * 3, 10, 66], ['w', 512 * 3 + 5, 10, 67]],
  };
  for (const [caso, more] of Object.entries(cases)) {
    const s = await scenario(caso, hole[0], [...hole[1], ...more], { reboot: /orden|pedazos/.test(caso) });
    await finish(s, caso);
  }
});

test('cortar con huecos: adentro, en los bordes y a cero, y después se sigue agregando', async () => {
  const init = pattern(700, 2);
  const start = [['w', 5000, 700, 65], ['w', 9000, 10, 66]]; // datos en 0-1, 9-11 y 17; lo demás, huecos
  const cuts = {
    'adentro del primer hueco': 3000,
    'en un borde, adentro del hueco': 2048,
    'justo donde termina el hueco': 4608,
    'justo donde empieza el hueco': 1024,
    'un byte adentro del hueco': 1025,
    'adentro del dato que sigue al hueco': 5001,
    'en el segundo hueco': 7000,
    'en el dato del principio': 300,
    'a cero': 0,
    'al tamaño que tiene': 9010,
  };
  for (const [caso, size] of Object.entries(cuts)) {
    const s = await scenario(caso, init, [...start, ['c', size]], { reboot: /primer hueco|termina/.test(caso) });
    const { m, model, base } = s;
    // Agregar al final después de cortar: lo viejo no vuelve a aparecer.
    assert.equal(m.run('hola >> f'), '', caso);
    model.append(HOLA);
    assert.deepEqual(m.bytes('f'), model.data, `${caso}, y agregar`);
    assert.equal(m.real('f'), model.real.size, `${caso}, y agregar`);
    await finish(s, caso);
  }
  // Cortar y volver a escribir más lejos: lo que había después del corte no
  // reaparece (ni en el mismo sector ni en los que se soltaron).
  const after = {
    'en el mismo sector': [['c', 10], ['w', 100, 5, 70]],
    'en el mismo sector, hasta el último byte': [['c', 10], ['w', 511, 1, 70]],
    'en otro sector': [['c', 10], ['w', 5000, 5, 70]],
    'después de cortar en un hueco': [['c', 3000], ['w', 3500, 5, 70], ['w', 8000, 5, 71]],
    'después de cortar en un hueco, adentro del hueco que quedó': [['c', 4000], ['w', 2000, 5, 70]],
    'después de cortar en un hueco, justo al final': [['c', 4000], ['w', 4000, 200, 70]],
    'después de cortar en un borde del hueco, justo al final': [['c', 2048], ['w', 2048, 5, 70]],
    'a cero y de nuevo lejos': [['c', 0], ['w', 6000, 5, 70]],
  };
  for (const [caso, more] of Object.entries(after)) {
    const s = await scenario(caso, init, [...start, ...more]);
    await finish(s, caso);
  }
});

test('seguir leyendo y escribiendo desde donde quedó la posición, sin moverse: después de cortar, de leer y de otra escritura', async () => {
  const init = pattern(700, 2);
  const start = [['w', 5000, 700, 65], ['w', 9000, 10, 66]]; // datos en 0-1, 9-11 y 17; lo demás, huecos
  const cases = {
    'cortar adentro de un hueco y grabar': [['c', 3000], ['g', 20, 70]],
    'cortar adentro de un hueco, con la posición antes del corte, y grabar': [['w', 2000, 5, 69], ['c', 3000], ['g', 600, 70]],
    'cortar en el borde donde empieza un hueco y grabar': [['c', 1024], ['g', 20, 70]],
    'cortar en un borde adentro del hueco y grabar': [['c', 2048], ['g', 600, 70]],
    'cortar justo antes del dato que sigue al hueco y grabar': [['c', 4608], ['g', 600, 70]],
    'cortar en un dato y grabar': [['c', 5100], ['g', 600, 70]],
    'cortar en un dato a medio sector y grabar dos veces': [['c', 300], ['g', 100, 70], ['g', 700, 71]],
    'cortar a cero y grabar': [['c', 0], ['g', 600, 70]],
    'leer hasta la mitad de un hueco y grabar': [['w', 0, 0, 0], ['l', 1500], ['g', 20, 70]],
    'leer hasta un borde adentro del hueco y grabar': [['w', 0, 0, 0], ['l', 1536], ['g', 600, 70]],
    'leer hasta donde termina el hueco y grabar': [['w', 4000, 0, 0], ['l', 608], ['g', 600, 70]],
    'leer hasta donde empieza el hueco y grabar': [['w', 0, 0, 0], ['l', 1024], ['g', 20, 70]],
    'leer cruzando dato, hueco y dato, y grabar': [['w', 600, 0, 0], ['l', 1600], ['l', 1600], ['l', 1600], ['g', 20, 70]],
    'leer hasta el final y grabar': [['w', 8000, 0, 0], ['l', 1600], ['g', 600, 70]],
    'leer del hueco, grabar, y volver a leer lo que sigue': [['w', 2000, 0, 0], ['l', 100], ['g', 100, 70], ['l', 1600], ['l', 1600]],
    'dos escrituras seguidas que cruzan del dato al hueco': [['w', 900, 100, 70], ['g', 100, 71], ['g', 1000, 72]],
    'dos escrituras seguidas adentro del hueco, cruzando sectores': [['w', 2000, 40, 70], ['g', 40, 71], ['g', 600, 72], ['g', 1, 73]],
    'escrituras seguidas desde un hueco hasta pasar por el dato que sigue': [['w', 4000, 500, 70], ['g', 500, 71], ['g', 500, 72], ['g', 1600, 73]],
    'grabar justo hasta un borde del hueco y seguir': [['w', 1500, 36, 70], ['g', 512, 71], ['g', 1, 72]],
    'escribir, leer lo que sigue en el hueco y seguir escribiendo': [['w', 2500, 60, 70], ['l', 512], ['g', 5, 71], ['l', 1600], ['g', 5, 72]],
  };
  for (const [caso, more] of Object.entries(cases)) {
    const s = await scenario(caso, init, [...start, ...more]);
    await finish(s, caso);
  }
});

test('muchas operaciones al azar dan lo mismo que el modelo', async () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]) {
    let x = seed * 2654435761 % 4294967296;
    const rnd = (n) => { x = (x * 1664525 + 1013904223) % 4294967296; return Math.floor((x / 4294967296) * n); };
    const model = new Model(pattern(rnd(1400), seed));
    const ops = [];
    let size = model.data.length;
    let at = 0;
    for (let i = 0; i < 45; i++) {
      const dice = rnd(10);
      if (dice < 2 && size > 0) {
        size = rnd(size + 1);
        ops.push(['c', size]);
        if (at > size) at = size;
      } else if (dice < 4) {
        const len = [1, 7, 500, 512, 600, 1600][rnd(6)];
        ops.push(['g', len, 97 + (i % 26)]);
        at += len;
        size = Math.max(size, at);
      } else if (dice < 6) {
        const len = [1, 300, 512, 700, 1600][rnd(5)];
        ops.push(['l', len]);
        at += Math.max(0, Math.min(len, size - at));
      } else {
        const pos = rnd(4) === 0 ? rnd(24) * 512 : rnd(12000);
        const len = [1, 1, 5, 511, 512, 513, 1024, 1600][rnd(8)];
        ops.push(['w', pos, len, 65 + (i % 26)]);
        size = Math.max(size, pos + len);
        at = pos + len;
      }
    }
    const s = await scenario(`semilla ${seed}`, pattern(model.data.length, seed), ops, { reboot: seed === 1 });
    await finish(s, `semilla ${seed}`);
  }
});

test('lo que no cambia: moverse sin escribir, leyendo no se pasa del final, y el tope es el tamaño del disco', async () => {
  const prog = `func n(v) { escribir_num(v); escribir(" "); }
    func principal(args) {
      var b[4];
      var fd = abrir("f", 3);
      n(mover(fd, 5000)); n(leer(fd, b, 4)); n(mover(fd, 0 - 1)); n(grabar(fd, b, 0)); n(mover(fd, 5000)); n(grabar(fd, b, 0));
      n(mover(fd, 1048576)); n(mover(fd, 1048577)); n(mover(fd, 2000000000)); n(mover(fd, 0 - 2));
      n(mover(fd, 5000)); n(cortar(fd, 5000)); n(cortar(fd, 701));
      cerrar(fd);
      fd = abrir("f", 0); n(mover(fd, 700)); n(mover(fd, 701)); n(mover(fd, 5000)); cerrar(fd);
      fd = abrir("f", 2); n(mover(fd, 5000)); cerrar(fd);
      fd = abrir("h", 0); n(mover(fd, 5005)); n(mover(fd, 5006)); n(mover(fd, 2000)); n(leer(fd, b, 4)); n(byte(b, 0) + byte(b, 3)); cerrar(fd);
    }`;
  let base;
  const m = await machine({
    date: 0,
    pampa: { prog },
    prepare: (d) => { pfs.write(d, 'f', pattern(700)); pfs.write(d, 'h', new Uint8Array(0)); base = pfs.freeSectors(d); },
  });
  assert.equal(m.run('parche h 5000 lejos'), '');
  const before = (m.settle(), m.disk.slice());
  assert.equal(m.run('prog'), '5000 0 700 0 5000 0 1048576 -1 -1 -1 5000 -1 -1 700 -1 -1 -1 5005 -1 2000 4 0 ');
  m.settle();
  assert.deepEqual(m.disk, before, 'nada de eso cambió el disco');
  assert.equal(m.bytes('f').length, 700);
  assert.equal(m.real('h'), 1);
  assert.equal(m.free(), base - 1);
  assert.match(m.run('ls').split('\n').find((l) => l.startsWith('h ')), /^h +5005 bytes$/);
  assert.equal(m.run('parche f 1048577 x'), 'parche: esa posicion pasa del tamano del disco\n');
});

test('con el disco lleno no se puede llenar un hueco, y no queda nada a medias', async () => {
  const prog = `func n(v) { escribir_num(v); escribir(" "); }
    func principal(args) {
      var b[300];
      var i = 0;
      var fd = abrir("f", 3);
      mientras (i < 1200) { ponerbyte(b, i, 'Z'); i = i + 1; }
      n(mover(fd, 2000)); n(grabar(fd, b, 10));      // en el hueco
      n(mover(fd, 90000)); n(grabar(fd, b, 10));     // mas alla del final
      n(mover(fd, 500)); n(grabar(fd, b, 1200));     // empieza en un dato y sigue en el hueco
      n(mover(fd, 0 - 1));
      cerrar(fd);
    }`;
  const m = await machine({ pampa: { prog } });
  m.run('escribir f principio');
  m.run('parche f 5000 final');
  const size = m.bytes('f').length;
  m.settle();
  const free = pfs.freeSectors(m.disk);
  pfs.write(m.disk, 'relleno', pattern(free * 512, 9)); // el disco, lleno hasta el último sector
  const full = await machine({ disk: m.disk.slice() });
  assert.equal(full.free(), 0);
  const expected = Uint8Array.from(full.bytes('f'));
  expected.fill(90, 500, 512);
  assert.equal(full.run('prog'), `2000 0 90000 0 500 12 ${size} `);
  assert.deepEqual(full.bytes('f'), expected);
  assert.equal(full.real('f'), 2);
  assert.deepEqual(full.bytes('relleno'), pattern(free * 512, 9));
  // Con lugar, lo mismo entra.
  assert.equal(full.run('rm relleno'), '');
  assert.equal(full.run('prog'), `2000 10 90000 10 500 1200 90010 `);
  assert.equal(full.real('f'), 6);
  assert.equal(full.free(), free + 2 - 6);
});

test('los huecos junto con lo demás: otro nombre, fechas, solo lectura, programas y rm -r', async () => {
  const m = await machine({ date: T1 });
  const base = m.free();
  m.run('escribir a principio');
  m.run('mkdir d');
  m.run('ln a d/b');
  m.date = T2;
  assert.equal(m.run('parche d/b 3000 lejos'), '');
  assert.equal(m.real('a'), 2);
  assert.equal(text(m.bytes('a').subarray(3000)), 'lejos');
  assert.equal(m.bytes('a').subarray(10, 3000).every((x) => x === 0), true);
  assert.equal(m.run('fecha a'), '2026-12-11 09:00\n');
  // Llenar un hueco no agranda el archivo, pero cambia la fecha.
  m.date = T1;
  assert.equal(m.run('parche a 1000 medio'), '');
  assert.equal(m.real('d/b'), 3);
  assert.equal(m.run('fecha d/b'), '2026-12-10 14:05\n');
  m.run('proteger a');
  assert.equal(m.run('parche d/b 2000 x'), 'parche: no se pudo abrir ese archivo\n');
  assert.equal(m.real('a'), 3);
  m.run('proteger -n a');
  // El dueño se va: el otro nombre hereda la cadena con sus huecos.
  assert.equal(m.run('rm a'), '');
  assert.equal(text(m.bytes('d/b').subarray(1000, 1005)), 'medio');
  assert.equal(m.real('d/b'), 3);
  assert.equal(m.run('parche d/b 20000 mas'), '');
  assert.equal(m.run('rm -r d'), '');
  assert.equal(m.free(), base);

  // Un programa con huecos después de su código corre igual.
  assert.equal(m.run('cp hola p'), '');
  assert.equal(m.run('parche p 9000 x'), '');
  assert.equal(m.real('p'), 3);
  assert.equal(m.run('p'), HOLA);
  assert.equal(m.run('p | wc'), '1 lineas, 8 palabras, 45 bytes\n');
  // Y uno que es todo hueco menos el final (todo ceros: no es un programa)
  // vuelve al shell sin romper nada.
  assert.equal(m.run('rm p'), '');
  assert.equal(m.run('hola > q'), '');
  assert.equal(m.run('cortar q 0'), '');
  assert.equal(m.run('parche q 3000 x'), '');
  assert.equal(m.real('q'), 1);
  assert.match(m.command('q', LONG), /pampa> $/);
  assert.equal(m.run('hola'), HOLA);
  assert.equal(m.run('rm q'), '');
  assert.equal(m.free(), base);
});

test('un disco de formato 1 o 2 también tiene huecos, y la conversión los conserva', async () => {
  const system = await buildSystem(read, {});
  for (const version of [1, 2]) {
    const model = new Model(pattern(700, version));
    // Con el archivo en los primeros sectores de datos, que son los que la
    // conversión muda, y enlaces de hueco que los nombran.
    const ops = [['w', 3000, 600, 65], ['w', 9000, 10, 66], ['w', 5000, 10, 67], ['c', 8000], ['w', 512 * 20, 5, 68], ['w', 100, 1, 69]];
    const { source, expect } = script(ops, model);
    const blank = pfs.format(PFS.MAX_SECTORS, version);
    pfs.write(blank, 'f', pattern(700, version));
    const m = await machine({ disk: blank, pampa: { ops: source } });
    assert.equal(pfs.layout(m.disk).version, version);
    assert.equal(m.run('ops'), expect, `formato ${version}`);
    assert.deepEqual(m.bytes('f'), model.data, `formato ${version}`);
    assert.equal(m.real('f'), model.real.size, `formato ${version}`);
    const old = (m.settle(), m.disk.slice());
    assert.ok(dv(old).getInt32(entryOf(old, 'f') + 24, true) < 26, 'el archivo empieza en un sector que se muda');

    const v3 = pfs.upgrade(old);
    assert.equal(pfs.layout(v3).version, 3);
    assert.deepEqual(pfs.read(v3, 'f'), model.data, `formato ${version}`);
    assert.equal(pfs.sectorsOf(v3, 'f'), model.real.size, `formato ${version}`);
    const opened = openStored(old, system.programs);
    const again = await machine({ disk: opened.disk });
    assert.equal(again.run('hola >> f'), '');
    model.append(HOLA);
    assert.deepEqual(again.bytes('f'), model.data, `formato ${version}`);
    assert.equal(again.run('cortar f 4000'), '');
    model.cut(4000);
    assert.deepEqual(again.bytes('f'), model.data, `formato ${version}`);
    assert.equal(again.real('f'), model.real.size, `formato ${version}`);
  }
});

test('un enlace de hueco dañado no cuelga nada ni suelta sectores de otro archivo', async () => {
  // f: dato (s0), hueco de 3, dato (s1). vecino: 40 sectores aparte.
  const damage = {
    'el hueco apunta a un sector libre': (d, s0) => dv(d).setInt32(FAT(s0), (3 << 16) | 1500, true),
    'el hueco apunta fuera del disco': (d, s0) => dv(d).setInt32(FAT(s0), (3 << 16) | 60000, true),
    'el hueco apunta a la zona del sistema': (d, s0) => dv(d).setInt32(FAT(s0), (3 << 16) | 5, true),
    'el hueco apunta al sector anterior (da vueltas)': (d, s0) => dv(d).setInt32(FAT(s0), (3 << 16) | s0, true),
    'el hueco apunta a un sector del vecino': (d, s0, s1, v0) => dv(d).setInt32(FAT(s0), (3 << 16) | v0, true),
    'un hueco enorme': (d, s0, s1) => dv(d).setInt32(FAT(s0), (30000 << 16) | s1, true),
    'un enlace negativo': (d, s0) => dv(d).setInt32(FAT(s0), -5, true),
    'un enlace negativo grande': (d, s0) => dv(d).setInt32(FAT(s0), -(3 << 16) - 40, true),
    'termina en un hueco más corto que el tamaño': (d, s0) => dv(d).setInt32(FAT(s0), 1 << 16, true),
    'el primer enlace es un hueco a ninguna parte': (d, s0, s1, v0, at) => dv(d).setInt32(at + 24, (2 << 16) | 1900, true),
    'el primer enlace da vueltas por el vecino': (d, s0, s1, v0, at) => { dv(d).setInt32(at + 24, (1 << 16) | v0, true); dv(d).setInt32(FAT(v0 + 39), v0, true); },
  };
  for (const [caso, hurt] of Object.entries(damage)) {
    let v0;
    const m = await machine({
      prepare: (d) => {
        pfs.write(d, 'f', pattern(600, 1));
        pfs.write(d, 'vecino', pattern(40 * 512, 3));
        pfs.write(d, 'testigo', pattern(900, 4));
      },
    });
    assert.equal(m.run('parche f 2100 cola'), '', caso);
    m.settle();
    const d = m.disk.slice();
    const at = entryOf(d, 'f');
    const s0 = dv(d).getInt32(at + 24, true);
    const s1 = dv(d).getInt32(FAT(s0 + 1), true) & 0xffff; // f ocupaba s0 y s0+1; el hueco sale de s0+1
    v0 = dv(d).getInt32(entryOf(d, 'vecino') + 24, true);
    assert.equal(dv(d).getInt32(FAT(s0 + 1), true) >>> 16, 2, 'la prueba supone un hueco de 2 sectores');
    hurt(d, s0 + 1, s1, v0, at);
    const bad = await machine({ disk: d });
    const run = (line) => bad.command(line, 400_000_000).slice(line.length + 1);
    for (const c of ['cat f', 'cp f copia', 'cola f 1', 'parche f 1500 x', 'parche f 50000 y', 'hola >> f', 'cortar f 1300', 'cortar f 5', 'cat f', 'rm f', 'ls']) {
      assert.match(run(c), /pampa> $/, `${caso}: ${c} vuelve al shell`);
    }
    if (!caso.includes('vecino')) {
      bad.settle();
      assert.deepEqual(pfs.read(bad.disk, 'vecino'), pattern(40 * 512, 3), caso);
      assert.equal(pfs.sectorsOf(bad.disk, 'vecino'), 40, caso);
    }
    assert.deepEqual(pfs.read(bad.disk, 'testigo'), pattern(900, 4), caso);
    assert.equal(run('hola').startsWith(HOLA), true, caso);
  }
  // El anfitrión tampoco se cuelga: dice que la cadena está rota.
  const d = pfs.format();
  pfs.write(d, 'f', pattern(3000));
  const s0 = dv(d).getInt32(entryOf(d, 'f') + 24, true);
  for (const bad of [(3 << 16) | 5, (3 << 16) | 60000, -7, 0, 1 << 16]) {
    dv(d).setInt32(FAT(s0), bad, true);
    assert.throws(() => pfs.read(d, 'f'), /cadena de sectores rota/, String(bad));
  }
});

test('cola en un archivo con huecos: no muestra los ceros y no los recorre de a uno', async () => {
  const m = await machine({ date: 0 });
  m.run('escribir h uno');
  m.run('hola >> h');
  assert.equal(m.run('parche h 100000 lejos'), '');
  assert.equal(m.run('hola >> h'), '');
  assert.equal(m.run('parche h 100300 MEDIO'), ''); // adentro de un tramo que no es todo ceros
  assert.equal(m.run('parche h 150000 fin'), '');
  const data = m.bytes('h');
  assert.equal(data.length, 150003);
  // El último renglón son los ceros del hueco y "fin"; el anterior, los
  // ceros de antes, "lejos" y el saludo.
  const before = m.cpu.instructions;
  assert.equal(m.run('cola h 1'), 'MEDIOfin');
  const spent = m.cpu.instructions - before;
  assert.ok(spent < 12_000_000, `cola recorrió el hueco en ${spent} instrucciones`);
  assert.equal(m.run('cola h 2'), `lejos${HOLA}MEDIOfin`);
  assert.equal(m.run('cola h 3'), `${HOLA}lejos${HOLA}MEDIOfin`);
  assert.equal(m.run('cola h 9'), `uno\n${HOLA}lejos${HOLA}MEDIOfin`);
  assert.equal(m.run('cola h 1 | wc'), '0 lineas, 1 palabras, 8 bytes\n');
  assert.equal(m.run('cola h 2 > texto'), '');
  assert.equal(text(m.bytes('texto')), `lejos${HOLA}MEDIOfin`);
  // Un archivo que es todo hueco menos el final, y uno que termina en hueco.
  m.run('hola > z');
  m.run('cortar z 0');
  m.run('parche z 70000 x');
  assert.equal(m.run('cola z'), 'x');
  m.run('cortar z 30000');
  assert.equal(m.run('cola z 5'), '');
  // Un cero suelto en medio de un texto tampoco se muestra.
  m.run('escribir s abc');
  m.run('parche s 5 def');
  assert.equal(m.run('cola s'), 'abc\ndef');
});
