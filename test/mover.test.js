// Moverse por un archivo y escribir en el medio: SYS_SEEK, el modo 3 de abrir
// (leer y escribir sobre lo que hay) y los programas parche y cola.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as pfs from '../src/pfs.js';
import { boot } from './helpers.js';

const LONG = 900_000_000;
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const text = (data) => data && String.fromCharCode(...data);
// Un texto de n letras que no se repite de un sector al otro.
const letters = (n, seed = 0) => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + ((i * 7 + (i >> 9) + seed) % 26))).join('');
const put = (s, at, piece) => s.slice(0, at) + piece + s.slice(at + piece.length);
const DIR_AT = pfs.PFS.DIR_START * 512;
const FAT_AT = pfs.PFS.FAT_START * 512;
const N = 'func n(v) { escribir_num(v); escribir(" "); }';

async function machine(options = {}) {
  const m = await boot(options);
  m.settle = () => { while (!m.cpu.diskSettled) m.cpu.run(100); };
  m.file = (name) => { m.settle(); return text(pfs.read(m.disk, name)); };
  m.free = () => { m.settle(); return pfs.freeSectors(m.disk); };
  m.run = (line) => m.command(line, LONG).slice(line.length + 1).replace(/(\/\S* )?pampa> $/, '');
  return m;
}

function entryOf(d, name) {
  for (let i = 0; i < pfs.PFS.DIR_ENTRIES; i++) {
    const at = DIR_AT + i * 32;
    if (d[at + 28] === 1 && text(d.subarray(at, at + name.length + 1)) === `${name}\0`) return at;
  }
  throw new Error(name);
}

test('mover lleva a cualquier lugar de un archivo abierto para leer', async () => {
  const dato = letters(1500, 5);
  const m = await machine({
    prepare: (d) => pfs.write(d, 'dato', bytes(dato)),
    pampa: {
      saltos: String.raw`
        ${N}
        var b[8];
        var fd;
        func p(pos) {
          var c;
          n(mover(fd, pos));
          c = leer(fd, b, 3);
          n(c);
          si (c > 0) { ponerbyte(b, c, 0); escribir(b); }
          escribir("|");
        }
        func principal() {
          fd = abrir("dato", 0);
          p(0); p(1); p(511); p(512); p(513); p(1023); p(1024); p(1499); p(1500); p(7);
          escribir("\n");
          n(mover(fd, 1501)); n(mover(fd, 0 - 2)); n(mover(fd, 0 - 1)); n(mover(fd, 99999999));
          n(mover(9, 0)); n(mover(0 - 1, 0)); n(mover(fd + 1, 0));
          // Un mover que falla deja todo donde estaba.
          n(mover(fd, 510)); n(mover(fd, 5000)); n(leer(fd, b, 5)); ponerbyte(b, 5, 0); escribir(b);
          // Y despues de leer hasta un borde de sector se puede seguir o volver.
          n(mover(fd, 1020)); n(leer(fd, b, 4)); n(leer(fd, b, 4)); ponerbyte(b, 4, 0); escribir(b);
          n(mover(fd, 0)); n(leer(fd, b, 4)); ponerbyte(b, 4, 0); escribir(b);
          cerrar(fd);
          n(mover(fd, 0));
          escribir("\n");
        }`,
    },
  });
  const p = (pos) => {
    const got = dato.slice(pos, pos + 3);
    return `${pos} ${got.length} ${got}|`;
  };
  const out = m.run('saltos').split('\n');
  assert.equal(out[0], [0, 1, 511, 512, 513, 1023, 1024, 1499, 1500, 7].map(p).join(''));
  assert.equal(out[1], `-1 -1 1500 -1 -1 -1 -1 510 -1 5 ${dato.slice(510, 515)}1020 4 4 ${dato.slice(1024, 1028)}0 4 ${dato.slice(0, 4)}-1 `);
  assert.equal(m.file('dato'), dato);
});

test('parche escribe en el medio sin tocar el resto, y el archivo crece si se pasa', async () => {
  const sizes = [0, 1, 512, 1024, 1500];
  const m = await machine({
    prepare: (d) => { for (const n of sizes) pfs.write(d, `h${n}`, bytes(letters(n, n))); },
  });
  const want = Object.fromEntries(sizes.map((n) => [`h${n}`, letters(n, n)]));
  const patch = (name, at, piece) => {
    assert.equal(m.run(`parche ${name} ${at} ${piece}`), '', `${name} ${at}`);
    want[name] = put(want[name], at, piece);
    assert.equal(m.file(name), want[name], `${name} ${at}`);
  };
  const free = m.free();
  // Sin crecer: ni el tamaño ni el lugar libre cambian.
  patch('h1500', 0, 'PRINCIPIO');
  patch('h1500', 508, 'ENTRE-DOS');
  patch('h1500', 512, 'JUSTO');
  patch('h1500', 1019, 'OTRO-BORDE');
  patch('h1500', 1495, 'FINAL');
  patch('h1024', 1023, 'X');
  patch('h1', 0, 'Y');
  assert.equal(m.free(), free);
  // Creciendo: desde adentro, desde el final y desde un final que es borde de sector.
  patch('h1500', 1497, 'SE-PASA');
  patch('h1500', 1504, ' y sigue');
  patch('h1024', 1024, 'sector nuevo');
  patch('h512', 510, 'cruza');
  patch('h0', 0, 'de la nada');
  patch('h1', 1, 'mas');
  assert.equal(m.free(), free - 3);

  // Lo que no se puede: pasado del tamaño del disco, archivos que no están, carpetas.
  // (pasar del final dentro del disco deja un hueco: eso está en huecos.test.js)
  assert.equal(m.run('parche h0 99999999 x'), 'parche: esa posicion pasa del tamano del disco\n');
  assert.equal(m.run('parche noesta 0 x'), 'parche: no se pudo abrir ese archivo\n');
  assert.equal(m.file('noesta'), null, 'el modo 3 no crea');
  m.run('mkdir carpeta');
  assert.equal(m.run('parche carpeta 0 x'), 'parche: no se pudo abrir ese archivo\n');
  for (const bad of ['parche', 'parche h1', 'parche h1 3', 'parche h1 x y', 'parche h1 3 ']) {
    assert.equal(m.run(bad), 'uso: parche ARCHIVO POSICION TEXTO\n', bad);
  }
  for (const [name, content] of Object.entries(want)) assert.equal(m.file(name), content, name);

  // En carpetas, y todo sigue igual después de reiniciar (los cambios que
  // no hacen crecer al archivo no reescriben la tabla).
  m.run('escribir carpeta/nota hola mundo');
  m.run('cd carpeta');
  assert.equal(m.run('parche nota 5 MUNDO'), '');
  assert.equal(m.run('parche /h1500 3 desde-lejos'), '');
  m.run('cd /');
  want.h1500 = put(want.h1500, 3, 'desde-lejos');
  assert.equal(m.file('carpeta/nota'), 'hola MUNDO\n');
  m.settle();
  const again = await machine({ disk: m.disk.slice() });
  for (const [name, content] of Object.entries(want)) assert.equal(again.file(name), content, name);
  assert.equal(again.run('cat carpeta/nota'), 'hola MUNDO\n');
  assert.match(again.run('hola'), /Hola desde/);
});

test('el modo 3 lee y escribe, es de uno solo, y los otros modos no se mueven', async () => {
  const dato = letters(1500, 1);
  const m = await machine({
    prepare: (d) => pfs.write(d, 'm', bytes(dato)),
    pampa: {
      cambia: String.raw`
        ${N}
        var b[200];
        func principal() {
          var fd = abrir("m", 3);
          var w;
          var i = 0;
          n(fd >= 0);
          n(leer(fd, b, 4));
          mientras (i < 800) { ponerbyte(b, i, 'Z'); i = i + 1; }
          n(mover(fd, 512)); n(grabar(fd, b, 512));     // un sector justo
          n(mover(fd, 1020)); n(grabar(fd, b, 600));    // empieza adentro y se pasa
          n(mover(fd, 0 - 1));
          n(mover(fd, 0)); n(grabar(fd, "ab", 2)); n(leer(fd, b, 2));
          escribir_car(byte(b, 0)); escribir_car(byte(b, 1)); escribir(" ");
          n(abrir("m", 0)); n(abrir("m", 3)); n(abrir("m", 1)); n(abrir("m", 2));
          n(borrar("m")); n(renombrar("m", "otro"));
          cerrar(fd);
          w = abrir("w", 1); n(mover(w, 0)); n(grabar(w, "x", 1)); cerrar(w);
          w = abrir("w", 2); n(mover(w, 0)); n(mover(w, 0 - 1)); cerrar(w);
          n(abrir("noesta", 3));
          fd = abrir("m", 0); n(mover(fd, 100)); n(grabar(fd, b, 1)); cerrar(fd);
          escribir("\n");
        }`,
    },
  });
  const free = m.free();
  let want = put(dato, 512, 'Z'.repeat(512));
  want = put(want, 1020, 'Z'.repeat(600));
  want = put(want, 0, 'ab');
  assert.equal(m.run('cambia'), `1 4 512 512 1020 600 1620 0 2 2 ${dato.slice(2, 4)} -1 -1 -1 -1 -1 -1 -1 1 -1 -1 -1 100 -1 \n`);
  assert.equal(want.length, 1620);
  assert.equal(m.file('m'), want);
  assert.equal(m.file('w'), 'x');
  assert.equal(m.file('noesta'), null);
  assert.equal(m.free(), free - 2, 'un sector más para m y uno para w');
  assert.match(m.run('ps'), /idle\n {2}1 {4}ejecutando {2}sh\n$/);
});

test('otro proceso no puede leer ni cambiar un archivo que está en modo 3', async () => {
  const m = await machine({
    prepare: (d) => pfs.write(d, 'm', bytes('contenido\n')),
    pampa: {
      tiene: String.raw`
        func principal() {
          var fd = abrir("m", 3);
          mover(fd, 0 - 1);
          grabar(fd, "mas\n", 4);
          dormir(1500);
          cerrar(fd);
        }`,
    },
  });
  m.command('bg tiene');
  for (let i = 0; i < 100_000 && m.file('m') === 'contenido\n'; i++) m.cpu.run(5000);
  assert.match(m.run('cat m'), /no se pudo|no existe/);
  assert.equal(m.run('parche m 0 X'), 'parche: no se pudo abrir ese archivo\n');
  assert.match(m.run('rm m'), /./);
  assert.match(m.run('hola >> m'), /./);
  assert.equal(m.file('m'), 'contenido\nmas\n');
  m.until(() => !/tiene/.test(m.run('ps')), LONG);
  assert.equal(m.run('parche m 0 X'), '');
  assert.equal(m.run('cat m'), 'Xontenido\nmas\n');
});

test('con el disco lleno, escribir pasado del final devuelve lo que entró', async () => {
  const dato = letters(1000, 2);
  const m = await machine({
    prepare: (d) => {
      pfs.write(d, 'm', bytes(dato));
      pfs.write(d, 'relleno', new Uint8Array((pfs.freeSectors(d) - 1) * 512));
    },
    pampa: {
      llena: String.raw`
        ${N}
        var b[200];
        func principal() {
          var fd = abrir("m", 3);
          var i = 0;
          mientras (i < 800) { ponerbyte(b, i, 'Q'); i = i + 1; }
          n(mover(fd, 1000)); n(grabar(fd, b, 800)); n(mover(fd, 0 - 1)); n(grabar(fd, b, 10));
          n(mover(fd, 10)); n(grabar(fd, b, 5));
          cerrar(fd);
          escribir("\n");
        }`,
    },
  });
  assert.equal(m.free(), 1);
  assert.equal(m.run('llena'), '1000 536 1536 0 10 5 \n');
  assert.equal(m.file('m'), put(dato, 10, 'QQQQQ') + 'Q'.repeat(536));
  assert.equal(m.free(), 0);
  assert.match(m.run('hola'), /Hola desde/);
});

test('en un disco dañado mover y escribir dan error y no cuelgan al kernel', async () => {
  const dato = letters(1024, 3);
  const m = await machine({
    prepare: (d) => {
      const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
      // Dice ser más largo que su cadena de dos sectores.
      pfs.write(d, 'm', bytes(dato));
      v.setInt32(entryOf(d, 'm') + 20, 3000, true);
      // Una cadena que vuelve sobre sí misma.
      pfs.write(d, 'rueda', bytes(letters(1024, 4)));
      const at = entryOf(d, 'rueda');
      const first = v.getInt32(at + 24, true);
      v.setInt32(FAT_AT + 4 * v.getInt32(FAT_AT + 4 * first, true), first, true);
      v.setInt32(at + 20, 900_000, true);
      // Un tamaño que no entra en ningún disco, y uno negativo.
      pfs.write(d, 'enorme', bytes('x'));
      v.setInt32(entryOf(d, 'enorme') + 20, 0x7fffffff, true);
      pfs.write(d, 'menos', bytes('x'));
      v.setInt32(entryOf(d, 'menos') + 20, -5, true);
    },
    pampa: {
      roto: String.raw`
        ${N}
        var b[300];
        func principal() {
          var fd = abrir("m", 3);
          n(mover(fd, 2500)); n(mover(fd, 0 - 1)); n(mover(fd, 600));
          n(grabar(fd, b, 1000));
          cerrar(fd);
          fd = abrir("m", 0);
          n(mover(fd, 1000)); n(leer(fd, b, 100));
          cerrar(fd);
          fd = abrir("rueda", 3);
          n(mover(fd, 800000)); n(grabar(fd, "x", 1));
          cerrar(fd);
          fd = abrir("enorme", 0);
          n(mover(fd, 0 - 1)); n(mover(fd, 2000000000)); n(mover(fd, 0));
          cerrar(fd);
          fd = abrir("menos", 0);
          n(mover(fd, 0 - 1)); n(mover(fd, 0)); n(mover(fd, 1));
          cerrar(fd);
          n(abrir("menos", 3));
          escribir("\n");
        }`,
    },
  });
  const out = m.run('roto').trim().split(' ').map(Number);
  assert.deepEqual(out.slice(0, 4), [-1, -1, 600, 424], 'la cadena se corta a los dos sectores');
  assert.equal(out[4], 1000);
  assert.ok(out[5] <= 24, 'no se lee más allá de la cadena');
  assert.deepEqual(out.slice(6, 8), [800000, 1], 'una cadena en rueda se recorre sin colgarse');
  assert.deepEqual(out.slice(8), [-1, -1, 0, -1, -1, -1, -1]);
  assert.match(m.run('cola m'), /cola: no se pudo leer ese archivo\n$/);
  assert.match(m.run('cola enorme'), /cola: no se pudo leer ese archivo\n$/);
  assert.match(m.run('hola'), /Hola desde/);
  assert.match(m.run('ps'), /idle\n {2}1 {4}ejecutando {2}sh\n$/);
});

test('cola muestra los últimos renglones sin leer el archivo entero', async () => {
  const lines = Array.from({ length: 40 }, (_, i) => `renglon ${i} ${letters(60 + (i % 7) * 9, i)}`);
  const largo = `${lines.join('\n')}\n`;
  const m = await machine({
    prepare: (d) => {
      pfs.write(d, 'largo', bytes(largo));
      pfs.write(d, 'corto', bytes('uno\ndos\ntres\n'));
      pfs.write(d, 'sinfin', bytes('uno\ndos\ntres'));
      pfs.write(d, 'vacio', new Uint8Array(0));
      pfs.write(d, 'saltos', bytes('a\n\n\nb\n\n'));
      pfs.write(d, 'ancho', bytes(`${'x'.repeat(700)}\n${'y'.repeat(900)}\nfin\n`));
    },
  });
  const last = (n) => `${lines.slice(-n).join('\n')}\n`;
  assert.equal(m.run('cola largo'), last(10));
  assert.equal(m.run('cola largo 1'), last(1));
  assert.equal(m.run('cola largo 3'), last(3));
  assert.equal(m.run('cola largo 25'), last(25));
  assert.equal(m.run('cola largo 40'), largo);
  assert.equal(m.run('cola largo 41'), largo);
  assert.equal(m.run('cola largo 0'), '');
  assert.equal(m.run('cola corto'), 'uno\ndos\ntres\n');
  assert.equal(m.run('cola corto 2'), 'dos\ntres\n');
  assert.equal(m.run('cola sinfin 2'), 'dos\ntres');
  assert.equal(m.run('cola sinfin 1'), 'tres');
  assert.equal(m.run('cola vacio'), '');
  assert.equal(m.run('cola saltos 2'), 'b\n\n');
  assert.equal(m.run('cola saltos 4'), '\n\nb\n\n');
  assert.equal(m.run('cola ancho 2'), `${'y'.repeat(900)}\nfin\n`);
  assert.equal(m.run('cola ancho 3'), `${'x'.repeat(700)}\n${'y'.repeat(900)}\nfin\n`);
  assert.equal(m.run('cola largo 5 | wc'), `5 lineas, ${last(5).trim().split(/\s+/).length} palabras, ${last(5).length} bytes\n`);
  assert.equal(m.run('cola largo 2 > fin'), '');
  assert.equal(m.file('fin'), last(2));
  assert.equal(m.run('cola noesta'), 'cola: no se pudo abrir ese archivo\n');
  for (const bad of ['cola', 'cola largo x', 'cola largo 3 4', 'cola largo 3x']) assert.equal(m.run(bad), 'uso: cola ARCHIVO [RENGLONES]\n', bad);
  m.run('mkdir docs');
  m.run('cp corto docs/c');
  m.run('cd docs');
  assert.equal(m.run('cola c 1'), 'tres\n');
  assert.equal(m.run('cola /largo 1'), last(1));
});

test('en un disco del formato anterior también se mueve y se escribe en el medio', async () => {
  const dato = letters(1500, 6);
  const start = pfs.format(pfs.PFS.MAX_SECTORS, 1);
  pfs.write(start, 'dato', bytes(dato)); // sectores 21 a 23
  const m = await machine({ disk: start });
  assert.equal(pfs.layout(m.disk).version, 1);
  assert.equal(m.run('parche dato 510 CRUZA'), '');
  assert.equal(m.run('parche dato 1498 crece'), '');
  const want = put(put(dato, 510, 'CRUZA'), 1498, 'crece');
  assert.equal(m.file('dato'), want);
  m.run('hola > lineas');
  m.run('hola >> lineas');
  assert.equal(m.run('cola lineas 1'), 'Hola desde un proceso de usuario de PampaOS.\n');
  m.settle();
  for (const [name, code] of Object.entries(m.system.programs)) assert.deepEqual(pfs.read(m.disk, name), code, name);
});
