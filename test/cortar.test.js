// Achicar un archivo (SYS_TRUNC, cortar) y borrar una carpeta con todo lo que
// tiene adentro (SYS_RMTREE, borrar_todo, rm -r).

import test from 'node:test';
import assert from 'node:assert/strict';
import * as pfs from '../src/pfs.js';
import { boot } from './helpers.js';

const LONG = 900_000_000;
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const text = (data) => data && String.fromCharCode(...data);
// Un texto de n letras que no se repite de un sector al otro.
const letters = (n, seed = 0) => Array.from({ length: n }, (_, i) => String.fromCharCode(97 + ((i * 7 + (i >> 9) + seed) % 26))).join('');
const DIR_AT = pfs.PFS.DIR_START * 512;
const FAT_AT = pfs.PFS.FAT_START * 512;
const N = 'func n(v) { escribir_num(v); escribir(" "); }';
// Entradas del directorio en uso.
const used = (d) => { let n = 0; for (let i = 0; i < pfs.layout(d).entries; i++) if (d[DIR_AT + i * 32 + 28] === 1) n++; return n; };

async function machine(options = {}) {
  const m = await boot(options);
  m.settle = () => { while (!m.cpu.diskSettled) m.cpu.run(100); };
  m.file = (name) => { m.settle(); return text(pfs.read(m.disk, name)); };
  m.free = () => { m.settle(); return pfs.freeSectors(m.disk); };
  m.used = () => { m.settle(); return used(m.disk); };
  m.names = (dir) => { m.settle(); return pfs.list(m.disk, dir).map((f) => (f.dir ? `${f.name}/` : f.name)).sort(); };
  m.own = () => m.names().filter((n) => !Object.hasOwn(m.system.programs, n));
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

test('cortar deja el archivo del tamaño pedido y devuelve los sectores que sobran', async () => {
  const m = await machine({
    prepare: (d) => pfs.write(d, 'd', bytes(letters(1500, 5))),
    pampa: {
      achica: String.raw`
        ${N}
        var b[8];
        func principal() {
          var fd = abrir("d", 3);
          var f0 = disco_libre();
          n(cortar(fd, 1501)); n(cortar(fd, 0 - 1)); n(cortar(fd, 1500)); n(disco_libre() - f0);
          n(cortar(fd, 1025)); n(disco_libre() - f0);
          n(cortar(fd, 1024)); n(disco_libre() - f0);
          n(cortar(fd, 1000)); n(disco_libre() - f0);
          n(cortar(fd, 512)); n(disco_libre() - f0);
          n(cortar(fd, 513)); n(mover(fd, 0 - 1));
          n(cortar(fd, 1)); n(mover(fd, 0 - 1));
          n(cortar(fd, 0)); n(disco_libre() - f0);
          n(cortar(fd, 0)); n(leer(fd, b, 4));
          n(grabar(fd, "nuevo", 5)); n(disco_libre() - f0);
          cerrar(fd);
          // Solo vale para un archivo abierto en modo 3.
          fd = abrir("d", 0); n(cortar(fd, 0)); cerrar(fd);
          fd = abrir("w", 1); n(cortar(fd, 0)); cerrar(fd);
          fd = abrir("d", 2); n(cortar(fd, 0)); cerrar(fd);
          n(cortar(9, 0)); n(cortar(0 - 1, 0)); n(cortar(fd, 0));
          escribir("\n");
        }`,
    },
  });
  const free = m.free();
  assert.equal(m.run('achica'), '-1 -1 1500 0 1025 0 1024 1 1000 1 512 2 -1 512 1 1 0 3 0 0 5 2 -1 -1 -1 -1 -1 -1 \n');
  assert.equal(m.file('d'), 'nuevo');
  assert.equal(m.free(), free + 2);
  assert.match(m.run('ps'), /idle\n {2}1 {4}ejecutando {2}sh\n$/);
});

test('después de cortar se sigue escribiendo bien, esté donde esté la posición', async () => {
  const d1 = letters(1500, 1);
  const e1 = letters(1500, 2);
  const m = await machine({
    prepare: (d) => { pfs.write(d, 'd', bytes(d1)); pfs.write(d, 'e', bytes(e1)); pfs.write(d, 'g', bytes(letters(2000, 3))); },
    pampa: {
      sigue: String.raw`
        ${N}
        var b[110];
        var c[8];
        func principal() {
          var i = 0;
          var fd = abrir("d", 3);
          mientras (i < 440) { ponerbyte(b, i, 'Z'); i = i + 1; }
          // La posicion quedaba mas alla del corte: pasa al final nuevo.
          n(mover(fd, 0 - 1)); n(cortar(fd, 700)); n(grabar(fd, b, 400));
          // Y si estaba antes del corte, no se mueve.
          n(mover(fd, 100)); n(cortar(fd, 1050)); n(leer(fd, c, 3));
          ponerbyte(c, 3, 0); escribir(c); escribir(" ");
          n(mover(fd, 0 - 1));
          cerrar(fd);
          // Parado en el borde de un sector que se va.
          fd = abrir("e", 3);
          n(mover(fd, 1024)); n(cortar(fd, 512)); n(grabar(fd, b, 10)); n(mover(fd, 0 - 1));
          cerrar(fd);
          // Se corta a cero y se vuelve a llenar pasando de un sector.
          fd = abrir("g", 3);
          n(mover(fd, 1999)); n(cortar(fd, 0)); n(grabar(fd, b, 440)); n(grabar(fd, b, 440));
          cerrar(fd);
          escribir("\n");
        }`,
    },
  });
  const free = m.free();
  assert.equal(m.run('sigue'), `1500 700 400 100 1050 3 ${d1.slice(100, 103)} 1050 1024 512 10 522 1999 0 440 440 \n`);
  assert.equal(m.file('d'), d1.slice(0, 700) + 'Z'.repeat(350));
  assert.equal(m.file('e'), e1.slice(0, 512) + 'Z'.repeat(10));
  assert.equal(m.file('g'), 'Z'.repeat(880));
  assert.equal(m.free(), free + 0 + 1 + 2, 'd sigue en tres sectores, e baja a dos y g de cuatro a dos');
  m.settle();
  for (const [name, code] of Object.entries(m.system.programs)) assert.deepEqual(pfs.read(m.disk, name), code, name);
});

test('el programa cortar libera lugar en un disco lleno, y el corte sigue después de reiniciar', async () => {
  const dato = letters(2500, 4);
  const m = await machine({
    prepare: (d) => {
      pfs.write(d, 'g', bytes(dato));
      pfs.write(d, 'relleno', new Uint8Array(pfs.freeSectors(d) * 512));
    },
  });
  assert.equal(m.free(), 0);
  assert.equal(m.run('cortar g 2501'), 'cortar: el archivo es mas corto que eso\n');
  assert.equal(m.run('cortar g 2500'), '');
  assert.equal(m.free(), 0);
  assert.equal(m.run('cortar g 600'), '');
  assert.equal(m.free(), 3);
  assert.equal(m.file('g'), dato.slice(0, 600));
  assert.equal(m.run('escribir x entra'), '');
  assert.equal(m.file('x'), 'entra\n');
  assert.equal(m.run('cortar noesta 0'), 'cortar: no se pudo abrir ese archivo\n');
  m.run('mkdir carpeta');
  assert.equal(m.run('cortar carpeta 0'), 'cortar: no se pudo abrir ese archivo\n');
  for (const bad of ['cortar', 'cortar g', 'cortar g x', 'cortar g 3x', 'cortar g 3 4']) assert.equal(m.run(bad), 'uso: cortar ARCHIVO TAMANO\n', bad);
  assert.equal(m.file('g'), dato.slice(0, 600));
  m.run('cp g carpeta/copia');
  m.run('cd carpeta');
  assert.equal(m.run('cortar copia 5'), '');
  assert.equal(m.run('cortar /g 599'), '');
  m.settle();
  const again = await machine({ disk: m.disk.slice() });
  assert.equal(again.file('g'), dato.slice(0, 599));
  assert.equal(again.file('carpeta/copia'), dato.slice(0, 5));
  assert.equal(again.run('cat carpeta/copia'), dato.slice(0, 5));
  assert.equal(again.run('cortar g 0'), '');
  assert.equal(again.file('g'), '');
  assert.equal(again.run('cat g'), '');
  assert.equal(again.free(), 3, 'los cinco de g, menos uno de x y uno de la copia');
  assert.match(again.run('hola'), /Hola desde/);
});

test('en un disco dañado cortar da error o arregla, y no suelta sectores que quedan en uso', async () => {
  let free;
  const m = await machine({
    prepare: (d) => {
      const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
      // Dice ser más largo que su cadena de dos sectores.
      pfs.write(d, 'm', bytes(letters(1024, 3)));
      v.setInt32(entryOf(d, 'm') + 20, 3000, true);
      // Dice ser más corto que su cadena de tres.
      pfs.write(d, 'larga', bytes(letters(1500, 4)));
      v.setInt32(entryOf(d, 'larga') + 20, 100, true);
      // Una cadena que vuelve sobre sí misma.
      pfs.write(d, 'rueda', bytes(letters(1024, 5)));
      const at = entryOf(d, 'rueda');
      const first = v.getInt32(at + 24, true);
      v.setInt32(FAT_AT + 4 * v.getInt32(FAT_AT + 4 * first, true), first, true);
      v.setInt32(at + 20, 900_000, true);
      free = pfs.freeSectors(d);
    },
    pampa: {
      roto: String.raw`
        ${N}
        func principal() {
          var fd = abrir("m", 3);
          n(cortar(fd, 2500)); n(cortar(fd, 1025)); n(cortar(fd, 1024));
          cerrar(fd);
          fd = abrir("larga", 3);
          n(cortar(fd, 101)); n(cortar(fd, 100));
          cerrar(fd);
          fd = abrir("rueda", 3);
          n(cortar(fd, 600)); n(cortar(fd, 100)); n(disco_libre());
          n(cortar(fd, 0));
          cerrar(fd);
          escribir("\n");
        }`,
    },
  });
  assert.equal(m.run('roto'), `-1 -1 1024 -1 100 -1 -1 ${free + 2} 0 \n`);
  assert.equal(m.file('m'), letters(1024, 3));
  assert.equal(m.file('larga'), letters(100, 4));
  assert.equal(m.file('rueda'), '');
  assert.equal(m.free(), free + 4, 'dos de larga y los dos de rueda');
  assert.match(m.run('hola'), /Hola desde/);
  assert.match(m.run('ps'), /idle\n {2}1 {4}ejecutando {2}sh\n$/);
});

// Un árbol de tres niveles en "a", y al lado otra carpeta con los mismos nombres.
function tree(d) {
  pfs.write(d, 'nota', bytes('raiz\n'));
  pfs.mkdir(d, 'z');
  pfs.write(d, 'z/nota', bytes('de z\n'));
  pfs.mkdir(d, 'z/b');
  pfs.write(d, 'z/b/nota', bytes('de z/b\n'));
  const before = { free: pfs.freeSectors(d), used: used(d) };
  pfs.mkdir(d, 'a');
  pfs.write(d, 'a/nota', bytes(letters(1500, 1)));
  pfs.write(d, 'a/cero', new Uint8Array(0));
  pfs.mkdir(d, 'a/vacia');
  pfs.mkdir(d, 'a/b');
  pfs.write(d, 'a/b/nota', bytes(letters(700, 2)));
  pfs.mkdir(d, 'a/b/c');
  pfs.write(d, 'a/b/c/nota', bytes('abajo\n'));
  pfs.write(d, 'a/b/c/f', bytes(letters(513, 3)));
  return before;
}

test('rm -r borra una carpeta con todo lo que tiene adentro y nada más', async () => {
  let before;
  const m = await machine({ prepare: (d) => { before = tree(d); } });
  assert.equal(m.used(), before.used + 9);
  assert.equal(m.free(), before.free - 3 - 2 - 1 - 2);
  assert.match(m.run('rm a'), /no se pudo borrar .*rm -r/);
  assert.equal(m.used(), before.used + 9);
  assert.equal(m.run('rm -r a/b/c'), '');
  assert.deepEqual(m.names('a/b'), ['nota']);
  assert.equal(m.used(), before.used + 6);
  assert.equal(m.run('rm -r a'), '');
  assert.deepEqual(m.own(), ['nota', 'z/']);
  assert.deepEqual(m.names('z'), ['b/', 'nota']);
  assert.deepEqual(m.names('z/b'), ['nota']);
  assert.equal(m.file('nota'), 'raiz\n');
  assert.equal(m.file('z/nota'), 'de z\n');
  assert.equal(m.file('z/b/nota'), 'de z/b\n');
  assert.equal(m.used(), before.used);
  assert.equal(m.free(), before.free);

  // Los lugares se vuelven a usar y la carpeta nueva nace vacía.
  assert.equal(m.run('mkdir a'), '');
  assert.equal(m.run('ls a'), '');
  assert.equal(m.run('mkdir a/b'), '');
  assert.equal(m.run('ls a/b'), '');
  assert.equal(m.run('escribir a/b/nota otra'), '');
  assert.equal(m.run('rm -r a/b/nota'), '', 'a un archivo lo borra como rm');
  assert.equal(m.run('rm -r z/b'), '');
  assert.deepEqual(m.names('z'), ['nota']);
  assert.equal(m.run('rm -r noesta'), 'no se pudo borrar (no existe, o adentro hay algo en uso o de solo lectura): no se borro nada\n');
  assert.equal(m.run('rm -r a/noesta/b'), 'no se pudo borrar (no existe, o adentro hay algo en uso o de solo lectura): no se borro nada\n');
  for (const bad of ['rm', 'rm -r', 'rm -r ', 'rm -x a', 'rm -ra']) assert.match(m.run(bad), /^uso: rm ARCHIVO, o rm -r CARPETA/, bad);
  assert.deepEqual(m.own(), ['a/', 'nota', 'z/']);

  m.settle();
  const again = await machine({ disk: m.disk.slice() });
  assert.deepEqual(again.own(), ['a/', 'nota', 'z/']);
  assert.deepEqual(again.names('a'), ['b/']);
  assert.equal(again.run('rm -r a'), '');
  assert.equal(again.run('rm -r z'), '');
  assert.deepEqual(again.own(), ['nota']);
  assert.equal(again.used(), before.used - 4);
  assert.match(again.run('hola'), /Hola desde/);
});

test('rm -r no borra nada si adentro hay un archivo abierto o un proceso parado, ni llega a la raíz', async () => {
  let before;
  const m = await machine({
    prepare: (d) => { before = tree(d); },
    pampa: {
      tiene: String.raw`
        func principal() {
          var fd = abrir("/a/b/c/f", 0);
          cerrar(abrir("/listo", 1));
          dormir(60000);
          cerrar(fd);
        }`,
      borra: String.raw`
        ${N}
        func principal() {
          n(borrar_todo("/a")); n(borrar_todo("/noesta")); n(borrar_todo("/")); n(borrar_todo("."));
          n(borrar_todo("..")); n(borrar_todo("")); n(borrar_todo("/listo")); n(borrar_todo("/z"));
          escribir("\n");
        }`,
    },
  });
  const all = before.used + 9;
  const intact = (why) => {
    assert.equal(m.used(), all, why);
    assert.deepEqual(m.names('a'), ['b/', 'cero', 'nota', 'vacia/'], why);
    assert.deepEqual(m.names('a/b/c'), ['f', 'nota'], why);
    assert.equal(m.file('a/nota'), letters(1500, 1), why);
    assert.equal(m.file('a/b/c/f'), letters(513, 3), why);
  };
  const busy = /no se pudo borrar .*no se borro nada\n$/;

  // Un archivo abierto tres niveles más abajo.
  let pid = /\[pid (\d+)\]/.exec(m.run('bg tiene'))[1];
  for (let i = 0; i < 100_000 && m.file('listo') === null; i++) m.cpu.run(5000);
  assert.equal(m.file('listo'), '');
  m.run('rm listo');
  assert.match(m.run('rm -r a'), busy);
  assert.match(m.run('rm -r a/b'), busy);
  assert.match(m.run('rm -r a/b/c'), busy);
  intact('con un archivo abierto');
  assert.equal(m.run('rm -r a/vacia'), '', 'lo que no lo contiene sí se borra');
  m.run('mkdir a/vacia');
  m.run(`matar ${pid}`);

  // El shell parado adentro.
  m.run('cd a/b');
  assert.match(m.run('rm -r /a'), busy);
  assert.match(m.run('rm -r ../b'), busy);
  for (const root of ['rm -r /', 'rm -r .', 'rm -r ..', 'rm -r ../..', 'rm -r //', 'rm -r c/..']) assert.match(m.run(root), busy, root);
  intact('con el shell adentro');
  assert.equal(m.run('rm -r c'), '', 'una carpeta de más abajo sí');
  assert.deepEqual(m.names('a/b'), ['nota']);
  m.run('mkdir c');
  m.run('cp /a/nota c/f');

  // Un programa que quedó corriendo adentro.
  pid = /\[pid (\d+)\]/.exec(m.run('bg bucle'))[1];
  m.run('cd /');
  assert.match(m.run('rm -r a'), busy);
  assert.deepEqual(m.names('a/b/c'), ['f']);
  m.run(`matar ${pid}`);
  m.run('escribir listo x');

  // Desde un programa: la raíz no se puede nombrar de ninguna forma.
  assert.equal(m.run('borra'), '0 -1 -1 -1 -1 -1 0 0 \n');
  assert.deepEqual(m.own(), ['nota']);
  assert.equal(m.used(), before.used - 4);
  assert.equal(m.free(), before.free + 2);
  m.settle();
  for (const [name, code] of Object.entries(m.system.programs)) assert.deepEqual(pfs.read(m.disk, name), code, name);
  assert.match(m.run('hola'), /Hola desde/);
  assert.match(m.run('ps'), /idle\n {2}1 {4}ejecutando {2}sh\n$/);
});

test('en un disco dañado rm -r borra lo que cuelga de la carpeta y no se cuelga', async () => {
  let before;
  const m = await machine({
    prepare: (d) => {
      before = tree(d);
      const id = (name) => (entryOf(d, name) - DIR_AT) / 32 + 1;
      // Una entrada con una carpeta que no existe, y dos carpetas que se
      // contienen una a la otra sin colgar de ningún lado.
      pfs.write(d, 'lejos', bytes('x'));
      d[entryOf(d, 'lejos') + 30] = 200;
      pfs.mkdir(d, 'p');
      pfs.mkdir(d, 'q');
      d[entryOf(d, 'p') + 30] = id('q');
      d[entryOf(d, 'q') + 30] = id('p');
      pfs.mkdir(d, 'a/vacia/lazo');
      pfs.write(d, 'a/vacia/lazo/h', bytes('y'));
    },
  });
  const total = m.used();
  assert.equal(m.run('rm -r a'), '');
  assert.equal(m.used(), total - 11, 'las nueve de siempre, lazo y su archivo');
  assert.deepEqual(m.own(), ['nota', 'z/']);
  assert.equal(m.file('z/b/nota'), 'de z/b\n');
  assert.equal(m.free(), before.free - 1, 'queda el sector de lejos');
  assert.match(m.run('hola'), /Hola desde/);
  assert.match(m.run('ps'), /idle\n {2}1 {4}ejecutando {2}sh\n$/);
});

test('rm -r se lleva también lo que está antes que su carpeta en el directorio', async () => {
  let before;
  const m = await machine({
    prepare: (d) => {
      // Entradas más viejas que las carpetas adonde van a ir a parar.
      pfs.write(d, 'antes', bytes(letters(600, 7)));
      pfs.write(d, '-raro', bytes('x'));
      before = tree(d);
    },
  });
  assert.equal(m.run('mv antes a/b/c/antes'), '');
  assert.equal(m.file('a/b/c/antes'), letters(600, 7));
  assert.equal(m.run('rm -r a'), '');
  assert.equal(m.file('antes'), null);
  assert.equal(m.used(), before.used - 1);
  assert.equal(m.free(), before.free + 2);
  // Si hubiera quedado suelto, aparecería adentro de la carpeta nueva.
  m.run('mkdir a');
  m.run('mkdir a/b');
  m.run('mkdir a/b/c');
  assert.equal(m.run('ls a/b/c'), '');
  assert.deepEqual(m.names('a/b/c'), []);
  // Un nombre que empieza con guion se borra dando la ruta.
  assert.match(m.run('rm -raro'), /^uso: rm/);
  assert.equal(m.file('-raro'), 'x');
  assert.equal(m.run('rm ./-raro'), '');
  assert.equal(m.file('-raro'), null);
});

test('en un disco del formato anterior también se corta y se borra una carpeta entera', async () => {
  const dato = letters(1500, 6);
  const start = pfs.format(pfs.PFS.MAX_SECTORS, 1);
  pfs.write(start, 'dato', bytes(dato));
  const m = await machine({ disk: start });
  assert.equal(pfs.layout(m.disk).version, 1);
  const free = m.free();
  assert.equal(m.run('cortar dato 513'), '');
  assert.equal(m.file('dato'), dato.slice(0, 513));
  assert.equal(m.free(), free + 1);
  m.run('mkdir t');
  m.run('mkdir t/u');
  m.run('cp dato t/u/copia');
  m.run('escribir t/nota x');
  assert.equal(m.free(), free + 1 - 3);
  assert.equal(m.run('rm -r t'), '');
  assert.deepEqual(m.own(), ['dato']);
  assert.equal(m.free(), free + 1);
  m.settle();
  for (const [name, code] of Object.entries(m.system.programs)) assert.deepEqual(pfs.read(m.disk, name), code, name);
});
