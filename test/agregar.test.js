// Agregar al final de un archivo: el modo 2 de abrir, guardar -a y >> en el shell.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as pfs from '../src/pfs.js';
import { boot } from './helpers.js';

const LONG = 900_000_000;
const HOLA = 'Hola desde un proceso de usuario de PampaOS.\n';
const IDLE = /^ {2}PID {2}ESTADO {6}PROGRAMA\n {2}0 {4}listo {7}idle\n {2}1 {4}ejecutando {2}sh\n$/;
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const text = (data) => data && String.fromCharCode(...data);
// Un texto de n letras que no se repite de un sector al otro.
const letters = (n, seed = 0) => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + ((i * 7 + (i >> 9) + seed) % 26))).join('');
const DIR_AT = pfs.PFS.DIR_START * 512;
const FAT_AT = pfs.PFS.FAT_START * 512;

async function machine(options = {}) {
  const m = await boot(options);
  m.settle = () => { while (!m.cpu.diskSettled) m.cpu.run(100); };
  m.file = (name) => { m.settle(); return text(pfs.read(m.disk, name)); };
  m.free = () => { m.settle(); return pfs.freeSectors(m.disk); };
  m.run = (line) => m.command(line, LONG).slice(line.length + 1).replace(/(\/\S* )?pampa> $/, '');
  m.clean = (why) => {
    assert.match(m.run('ps'), IDLE, why);
    assert.match(m.run('ls | cat | cat | wc'), /^\d+ lineas, /, why);
  };
  return m;
}

test('>> agrega al final de archivos de todos los largos, y sobrevive a un reinicio', async () => {
  const sizes = [0, 1, 511, 512, 513, 1024, 1500];
  const extra = letters(700, 3);
  const m = await machine({
    prepare: (d) => {
      pfs.write(d, 'extra', bytes(extra));
      // Unos los deja el anfitrión y otros los va a escribir el kernel.
      for (const n of sizes) pfs.write(d, `h${n}`, bytes(letters(n, n)));
    },
  });
  for (const n of sizes) assert.equal(m.run(`cat h${n} > k${n}`), '', `k${n}`);
  const free = m.free();
  const want = {};
  for (const n of sizes) {
    for (const name of [`h${n}`, `k${n}`]) {
      assert.equal(m.run(`cat extra >> ${name}`), '', name);
      assert.equal(m.file(name), letters(n, n) + extra, name);
      assert.equal(m.run(`hola >> ${name}`), '', name);
      want[name] = letters(n, n) + extra + HOLA;
      assert.equal(m.file(name), want[name], name);
    }
  }
  // Ocupan justo los sectores que hacen falta.
  const sectors = (len) => Math.ceil(len / 512);
  const grew = sizes.reduce((sum, n) => sum + 2 * (sectors(n + 700 + HOLA.length) - sectors(n)), 0);
  assert.equal(m.free(), free - grew);
  m.clean();

  const m2 = await machine({ disk: m.disk });
  for (const [name, content] of Object.entries(want)) {
    assert.equal(m2.file(name), content, name);
    assert.equal(m2.run(`wc < ${name}`), `1 lineas, 8 palabras, ${content.length} bytes\n`, name);
  }
  assert.equal(m2.free(), free - grew);
  assert.equal(m2.run('hola >> h512'), '');
  assert.equal(m2.file('h512'), want.h512 + HOLA);
});

test('>> crea el archivo si no está, y se combina con tuberías, rutas y variables', async () => {
  const m = await machine();
  assert.equal(m.run('hola >> nuevo'), '');
  assert.equal(m.file('nuevo'), HOLA);
  assert.equal(m.run('hola>>nuevo'), '');
  assert.equal(m.run('>> nuevo hola'), '');
  assert.equal(m.file('nuevo'), HOLA.repeat(3));
  assert.equal(m.run('cat < nuevo | wc >> cuenta'), '');
  assert.equal(m.run('wc < nuevo >> cuenta'), '');
  assert.equal(m.file('cuenta'), '3 lineas, 24 palabras, 135 bytes\n'.repeat(2));
  m.run('mkdir docs');
  m.run('d=docs/diario');
  assert.equal(m.run('hola >> $d'), '');
  assert.equal(m.run('hola >> $d'), '');
  assert.equal(m.file('docs/diario'), HOLA.repeat(2));
  // > sigue empezando de cero.
  assert.equal(m.run('hola > nuevo'), '');
  assert.equal(m.file('nuevo'), HOLA);
  // Un signo protegido no es la mitad de un >>.
  assert.equal(m.run(String.raw`hola \>> nuevo`), '');
  assert.equal(m.file('nuevo'), HOLA);
  // guardar -a, a mano.
  assert.equal(m.run('hola | guardar -a nuevo'), '');
  assert.equal(m.file('nuevo'), HOLA.repeat(2));
  assert.equal(m.run('hola | guardar -a'), 'uso: PROGRAMA | guardar ARCHIVO\n');
  assert.equal(m.file('-a'), null);
  m.clean();
});

test('>>: lo que está mal escrito o no se puede se avisa', async () => {
  const tiene = String.raw`
    func principal(args) {
      var modo = 0;
      si (byte(args, 0) == 'w') { modo = 1; }
      si (abrir("dato", modo) < 0) { escribir("no abre\n"); devolver; }
      mientras (1) { ceder(); }
    }`;
  const m = await machine({ pampa: { tiene }, prepare: (d) => pfs.write(d, 'dato', bytes('uno\n')) });
  for (const line of ['hola >>', 'hola >> | wc', 'hola >>> f', 'hola > > f', 'hola >> >> f']) {
    assert.equal(m.run(line), 'falta el archivo despues de < o >\n', line);
    m.clean(line);
  }
  assert.equal(m.run('hola >> a >> b'), 'una linea lleva un solo < y un solo >\n');
  assert.equal(m.run('hola > a >> b'), 'una linea lleva un solo < y un solo >\n');
  assert.equal(m.run('>> f'), 'falta un programa a un lado de la barra o de la flecha\n');
  assert.equal(m.run('ls | cat | cat | wc >> f'), 'una tuberia admite hasta 4 programas, contando < y >\n');
  for (const name of ['f', 'a', 'b']) assert.equal(m.file(name), null, name);
  // Sobre una carpeta.
  m.run('mkdir docs');
  assert.equal(m.run('hola >> docs'), 'guardar: no se pudo crear ese archivo\n');
  m.clean('carpeta');
  // Sobre un archivo que otro tiene abierto, para leer o para escribir.
  for (const mode of ['r', 'w']) {
    const pid = /\[pid (\d+)\]/.exec(m.run(`bg tiene ${mode}`))[1];
    assert.equal(m.run('hola >> dato'), 'guardar: no se pudo crear ese archivo\n', mode);
    // Y uno que alguien está escribiendo no se puede leer.
    assert.equal(m.run('cat dato'), mode === 'w' ? 'no existe ese archivo\n' : 'uno\n', mode);
    m.run(`matar ${pid}`);
    m.clean(mode);
  }
  // "tiene w" lo abrió desde cero: quedó vacío.
  assert.equal(m.file('dato'), '');
  assert.equal(m.run('hola >> dato'), '');
  assert.equal(m.file('dato'), HOLA);
});

test('leer y agregar al mismo archivo no lo hace crecer sin fin', async () => {
  const big = letters(3000, 5);
  const m = await machine({ prepare: (d) => { pfs.write(d, 'grande', bytes(big)); pfs.write(d, 'chico', bytes('uno dos\n')); } });
  const free = m.free();
  // El que lee lo tiene abierto: no se puede abrir para agregar.
  assert.equal(m.run('cat grande >> grande'), 'guardar: no se pudo crear ese archivo\n');
  assert.equal(m.file('grande'), big);
  // Uno chico se lee entero y se suelta antes: queda dos veces.
  assert.equal(m.run('cat chico >> chico'), '');
  assert.equal(m.file('chico'), 'uno dos\nuno dos\n');
  assert.equal(m.run('wc chico >> chico'), '');
  assert.equal(m.file('chico'), 'uno dos\nuno dos\n2 lineas, 4 palabras, 16 bytes\n');
  assert.equal(m.run('cat < grande >> grande'), 'guardar: no se pudo crear ese archivo\n');
  assert.equal(m.file('grande'), big);
  assert.equal(m.free(), free);
  m.clean();
});

test('agregar con el disco lleno deja lo que había', async () => {
  const a = letters(512, 1);
  const b = letters(500, 2);
  const m = await machine({
    prepare: (d) => {
      pfs.write(d, 'justo', bytes(a));
      pfs.write(d, 'casi', bytes(b));
      pfs.write(d, 'extra', bytes(letters(700, 3)));
      pfs.write(d, 'relleno', new Uint8Array(pfs.freeSectors(d) * 512));
    },
  });
  assert.equal(m.free(), 0);
  // Termina justo en el borde de un sector: no entra nada.
  assert.equal(m.run('cat extra >> justo'), 'guardar: el disco se lleno\n');
  assert.equal(m.file('justo'), a);
  // Le queda lugar en su último sector: entra eso y nada más.
  assert.equal(m.run('cat extra >> casi'), 'guardar: el disco se lleno\n');
  assert.equal(m.file('casi'), b + letters(700, 3).slice(0, 12));
  assert.equal(m.free(), 0);
  m.clean();
  m.run('rm relleno');
  assert.equal(m.run('cat extra >> justo'), '');
  assert.equal(m.file('justo'), a + letters(700, 3));
});

test('abrir con el modo 2 desde un programa, y modos que no existen', async () => {
  const m = await machine({
    pampa: {
      diario: String.raw`
        func n(v) { escribir_num(v); escribir(" "); }
        func principal() {
          var b[4];
          var fd = abrir("diario.txt", 2);
          n(fd > 0 - 1);
          n(grabar(fd, "uno\n", 4));
          n(leer(fd, b, 4));          // es para escribir: no se lee
          n(abrir("diario.txt", 2));  // ya esta abierto
          n(abrir("diario.txt", 0));  // y se esta escribiendo
          cerrar(fd);
          fd = abrir("diario.txt", 2);
          n(grabar(fd, "dos\n", 4));
          cerrar(fd);
          fd = abrir("diario.txt", 0);
          n(leer(fd, b, 16));
          cerrar(fd);
          n(abrir("diario.txt", 4));
          n(abrir("diario.txt", 0 - 1));
          n(abrir("carpeta", 2));
          n(abrir("nada/x", 2));
          escribir("\n");
        }`,
    },
  });
  m.run('mkdir carpeta');
  assert.equal(m.run('diario'), '1 4 -1 -1 -1 4 8 -1 -1 -1 -1 \n');
  assert.equal(m.file('diario.txt'), 'uno\ndos\n');
  assert.equal(m.run('diario'), '1 4 -1 -1 -1 4 16 -1 -1 -1 -1 \n');
  assert.equal(m.file('diario.txt'), 'uno\ndos\nuno\ndos\n');
  m.clean();
});

test('agregar a un archivo de un disco dañado da error y no cuelga al kernel', async () => {
  const m = await machine({
    prepare: (d) => {
      const v = new DataView(d.buffer);
      const entry = (name) => {
        for (let i = 0; i < 64; i++) {
          const at = DIR_AT + i * 32;
          if (d[at + 28] === 1 && text(d.subarray(at, at + name.length + 1)) === `${name}\0`) return at;
        }
        throw new Error(name);
      };
      for (const name of ['corta', 'enorme', 'negativa', 'afuera', 'vuelta']) pfs.write(d, name, bytes(letters(600)));
      // Dice tener más de lo que su cadena de sectores alcanza.
      v.setInt32(entry('corta') + 20, 5000, true);
      v.setInt32(entry('enorme') + 20, 0x7ffffff0, true);
      v.setInt32(entry('negativa') + 20, -5, true);
      // Su primer sector está fuera del disco.
      v.setInt32(entry('afuera') + 24, 100000, true);
      // Su cadena da vueltas sobre sí misma.
      const first = v.getInt32(entry('vuelta') + 24, true);
      v.setInt32(FAT_AT + 4 * v.getInt32(FAT_AT + 4 * first, true), first, true);
      v.setInt32(entry('vuelta') + 20, 512 * 3000, true);
    },
  });
  m.settle();
  const before = m.disk.slice();
  for (const name of ['corta', 'enorme', 'negativa', 'afuera', 'vuelta']) {
    assert.equal(m.run(`hola >> ${name}`), 'guardar: no se pudo crear ese archivo\n', name);
    m.clean(name);
  }
  m.settle();
  assert.deepEqual(m.disk, before);
  assert.equal(m.run('hola >> sano'), '');
  assert.equal(m.file('sano'), HOLA);
});
