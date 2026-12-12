// Archivos de solo lectura: una marca en la entrada de directorio
// (SYS_PROTECT, proteger en Pampa y en el shell) que el kernel respeta en
// todo lo que cambia un archivo.

import test from 'node:test';
import assert from 'node:assert/strict';
import { pack } from '../src/paq.js';
import * as pfs from '../src/pfs.js';
import { boot } from './helpers.js';

const LONG = 900_000_000;
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const text = (data) => data && String.fromCharCode(...data);
const DIR_AT = pfs.PFS.DIR_START * 512;
const N = 'func n(v) { escribir_num(v); escribir(" "); }';
const used = (d) => { let n = 0; for (let i = 0; i < pfs.layout(d).entries; i++) if (d[DIR_AT + i * 32 + 28] === 1) n++; return n; };

async function machine(options = {}) {
  const m = await boot(options);
  m.settle = () => { while (!m.cpu.diskSettled) m.cpu.run(100); };
  m.file = (name) => { m.settle(); return text(pfs.read(m.disk, name)); };
  m.free = () => { m.settle(); return pfs.freeSectors(m.disk); };
  m.used = () => { m.settle(); return used(m.disk); };
  m.locked = (name) => { m.settle(); return pfs.isLocked(m.disk, name); };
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

const basics = (d) => {
  pfs.write(d, 'nota', bytes('hola mundo\n'));
  pfs.write(d, 'otro', bytes('x\n'));
  pfs.mkdir(d, 'c');
  pfs.write(d, 'c/adentro', bytes('de adentro\n'));
};

test('un archivo de solo lectura se lee, pero ninguna orden lo cambia, lo borra ni le cambia el nombre', async () => {
  const m = await machine({ prepare: basics });
  assert.equal(m.locked('nota'), false);
  assert.equal(m.run('proteger nota'), '');
  assert.equal(m.locked('nota'), true);
  assert.equal(m.locked('otro'), false);
  const ls = m.run('ls');
  assert.match(ls, /^nota {16}11 bytes, solo lectura$/m);
  assert.match(ls, /^otro {16}2 bytes$/m);
  assert.match(ls, /^hola +\d+ bytes$/m);

  const free = m.free();
  const count = m.used();
  const own = m.own();
  for (const cmd of [
    'escribir nota pisado', 'hola > nota', 'hola >> nota', 'ls | guardar nota', 'cp otro nota', 'parche nota 0 X', 'cortar nota 2',
    'rm nota', 'rm -r nota', 'mv nota nuevo', 'mv otro nota', 'mv nota c', 'mv c/adentro nota',
  ]) {
    assert.match(m.run(cmd), /no se pudo|no existe/, cmd);
    assert.equal(m.file('nota'), 'hola mundo\n', cmd);
    assert.deepEqual(m.own(), own, cmd);
    assert.equal(m.free(), free, cmd);
    assert.equal(m.used(), count, cmd);
    assert.equal(m.locked('nota'), true, cmd);
  }
  assert.equal(m.file('otro'), 'x\n');
  assert.equal(m.file('c/adentro'), 'de adentro\n');

  // Leer y copiar sí; la copia no hereda la marca.
  assert.equal(m.run('cat nota'), 'hola mundo\n');
  assert.equal(m.run('cat < nota'), 'hola mundo\n');
  assert.equal(m.run('cola nota 1'), 'hola mundo\n');
  assert.equal(m.run('cp nota copia'), '');
  assert.equal(m.file('copia'), 'hola mundo\n');
  assert.equal(m.locked('copia'), false);
  assert.equal(m.run('rm copia'), '');

  // Ponerla dos veces da lo mismo, y al sacarla todo vuelve a andar.
  assert.equal(m.run('proteger nota'), '');
  assert.equal(m.locked('nota'), true);
  assert.equal(m.run('proteger -n nota'), '');
  assert.equal(m.locked('nota'), false);
  assert.equal(m.run('proteger -n nota'), '');
  assert.doesNotMatch(m.run('ls'), /solo lectura/);
  assert.equal(m.run('parche nota 0 H'), '');
  assert.equal(m.run('mv nota nuevo'), '');
  assert.equal(m.file('nuevo'), 'Hola mundo\n');
  assert.equal(m.run('rm nuevo'), '');

  const failed = 'no se pudo (no existe, es una carpeta o alguien lo esta escribiendo)\n';
  assert.equal(m.run('proteger noesta'), failed);
  assert.equal(m.run('proteger c'), failed);
  assert.equal(m.run('proteger -n c'), failed);
  assert.equal(m.run('proteger c/noesta'), failed);
  for (const bad of ['proteger', 'proteger -n', 'proteger -n ', 'proteger -x otro', 'proteger -nota']) assert.match(m.run(bad), /^uso: proteger ARCHIVO, o proteger -n ARCHIVO/, bad);
  assert.equal(m.locked('otro'), false);
});

test('una carpeta con un archivo de solo lectura adentro no se borra entera, y un programa marcado se sigue ejecutando', async () => {
  const m = await machine({ prepare: basics });
  m.run('cd c');
  assert.equal(m.run('proteger adentro'), '');
  assert.match(m.run('ls'), /^adentro {13}11 bytes, solo lectura$/m);
  m.run('cd /');
  assert.match(m.run('ls c'), /^adentro {13}11 bytes, solo lectura$/m);
  m.run('escribir c/suelto y');
  const count = m.used();
  assert.match(m.run('rm -r c'), /no se borro nada/);
  assert.equal(m.used(), count);
  assert.deepEqual(m.names('c'), ['adentro', 'suelto']);
  assert.equal(m.run('proteger -n /c/adentro'), '');
  assert.equal(m.run('rm -r c'), '');
  assert.deepEqual(m.own(), ['nota', 'otro']);

  assert.equal(m.run('proteger hola'), '');
  assert.match(m.run('hola'), /Hola desde/);
  assert.match(m.run('rm hola'), /no se pudo borrar/);
  assert.match(m.run('hola | wc'), /^1 lineas/);
});

test('proteger en Pampa: pone, saca y pregunta, y no marca lo que alguien está escribiendo', async () => {
  const m = await machine({
    prepare: basics,
    pampa: {
      marca: String.raw`
        ${N}
        var b[8];
        func principal() {
          var fd;
          n(proteger("nota", 0 - 1)); n(proteger("nota", 1)); n(proteger("nota", 0 - 1)); n(proteger("nota", 1));
          n(abrir("nota", 1)); n(abrir("nota", 2)); n(abrir("nota", 3));
          fd = abrir("nota", 0);
          n(fd >= 0); n(leer(fd, b, 4));
          n(borrar("nota")); n(borrar_todo("nota")); n(renombrar("nota", "z")); n(renombrar("otro", "nota"));
          n(proteger("nota", 0));
          cerrar(fd);
          escribir("| ");
          n(proteger("nota", 2)); n(proteger("nota", 0 - 2)); n(proteger("noesta", 1)); n(proteger("noesta", 0 - 1));
          n(proteger("c", 1)); n(proteger("c", 0 - 1)); n(proteger("", 1)); n(proteger("/", 1));
          escribir("| ");
          // Abierto para escribir no se marca; abierto para leer, si.
          fd = abrir("nota", 2);
          n(proteger("nota", 1)); n(proteger("nota", 0)); n(proteger("nota", 0 - 1));
          cerrar(fd);
          fd = abrir("nota", 3);
          n(proteger("nota", 1));
          cerrar(fd);
          fd = abrir("nota", 0);
          n(proteger("nota", 1));
          cerrar(fd);
          n(proteger("/c/adentro", 1)); n(proteger("c/adentro", 0 - 1));
          escribir("\n");
        }`,
    },
  });
  assert.equal(m.run('marca'), '0 1 1 1 -1 -1 -1 1 4 -1 -1 -1 -1 0 | -1 -1 -1 -1 -1 -1 -1 -1 | -1 0 0 -1 1 1 1 \n');
  assert.equal(m.locked('nota'), true);
  assert.equal(m.locked('c/adentro'), true);
  assert.equal(m.file('nota'), 'hola mundo\n');
  assert.equal(m.file('otro'), 'x\n');
  assert.match(m.run('ps'), /idle\n {2}1 {4}ejecutando {2}sh\n$/);
});

test('la marca sigue después de reiniciar, y un programa del sistema marcado se reinstala igual', async () => {
  const m = await machine({ prepare: basics });
  m.run('proteger nota');
  m.run('proteger hola');
  m.settle();
  const disk = m.disk.slice();
  // Un "hola" viejo en el disco: al arrancar se pone el del sistema y la marca queda.
  pfs.write(disk, 'hola', bytes('viejo'), { force: true });
  assert.equal(pfs.isLocked(disk, 'hola'), true);
  const again = await machine({ disk });
  assert.equal(again.locked('nota'), true);
  assert.equal(again.locked('hola'), true);
  assert.deepEqual(pfs.read(again.disk, 'hola'), again.system.programs.hola);
  assert.match(again.run('hola'), /Hola desde/);
  assert.match(again.run('rm nota'), /no se pudo borrar/);
  assert.match(again.run('rm hola'), /no se pudo borrar/);
  assert.match(again.run('escribir nota x'), /no se pudo/);
  assert.match(again.run('ls'), /^nota {16}11 bytes, solo lectura$/m);
  assert.equal(again.file('nota'), 'hola mundo\n');
});

test('paq no actualiza ni quita un paquete que tiene un archivo de solo lectura, y lo dice antes de tocar nada', async () => {
  const demo = (version, a) => pack({ name: 'demo', version, files: { a, b: 'dos\n' } });
  const first = await machine({ prepare: (d) => pfs.write(d, 'demo.paq', demo(1, 'uno\n')) });
  assert.match(first.run('paq instalar demo'), /^demo instalado, version 1\n$/);
  assert.equal(first.run('proteger a'), '');
  first.settle();

  // Llega la version 2 del paquete.
  const m = await machine({ disk: first.disk.slice(), prepare: (d) => pfs.write(d, 'demo.paq', demo(2, 'UNO\n')) });
  const locked = 'paq: a es de solo lectura (se le saca con proteger -n)\n';
  const count = m.used();
  const inst = m.file('demo.inst');
  for (const cmd of ['paq instalar demo', 'paq quitar demo']) {
    assert.equal(m.run(cmd), locked, cmd);
    assert.equal(m.file('a'), 'uno\n', cmd);
    assert.equal(m.file('b'), 'dos\n', cmd);
    assert.equal(m.file('demo.inst'), inst, cmd);
    assert.equal(m.file('paq.tmp'), null, cmd);
    assert.equal(m.used(), count, cmd);
  }
  assert.equal(m.run('proteger -n a'), '');
  assert.equal(m.run('proteger demo.inst'), '');
  assert.equal(m.run('paq instalar demo'), 'paq: demo.inst es de solo lectura (se le saca con proteger -n)\n');
  assert.equal(m.file('a'), 'uno\n');
  assert.equal(m.run('proteger -n demo.inst'), '');
  assert.match(m.run('paq instalar demo'), /^demo actualizado de la version 1 a la 2\n$/);
  assert.equal(m.file('a'), 'UNO\n');
  assert.equal(m.run('proteger b'), '');
  assert.equal(m.run('paq quitar demo'), 'paq: b es de solo lectura (se le saca con proteger -n)\n');
  assert.equal(m.file('a'), 'UNO\n');
  assert.equal(m.run('proteger -n b'), '');
  assert.equal(m.run('paq quitar demo'), 'demo quitado\n');
  assert.equal(m.file('a'), null);
  assert.equal(m.file('b'), null);
});

test('desde afuera de la máquina, el módulo del disco también respeta la marca', () => {
  const d = pfs.format();
  basics(d);
  assert.equal(pfs.protect(d, 'nota'), true);
  assert.equal(pfs.protect(d, 'c'), false);
  assert.equal(pfs.protect(d, 'noesta'), false);
  assert.equal(pfs.isLocked(d, 'nota'), true);
  assert.equal(pfs.isLocked(d, 'c'), false);
  assert.deepEqual(pfs.list(d).find((f) => f.name === 'nota'), { name: 'nota', size: 11, locked: true });
  assert.deepEqual(pfs.list(d).find((f) => f.name === 'otro'), { name: 'otro', size: 2 });
  const free = pfs.freeSectors(d);
  assert.throws(() => pfs.write(d, 'nota', bytes('pisado')), /solo lectura/);
  assert.equal(pfs.remove(d, 'nota'), false);
  assert.equal(text(pfs.read(d, 'nota')), 'hola mundo\n');
  assert.equal(pfs.freeSectors(d), free);
  pfs.write(d, 'nota', bytes('a la fuerza'), { force: true });
  assert.equal(text(pfs.read(d, 'nota')), 'a la fuerza');
  assert.equal(pfs.isLocked(d, 'nota'), true);
  assert.equal(pfs.protect(d, 'nota', false), true);
  pfs.write(d, 'nota', bytes('libre'));
  assert.equal(pfs.isLocked(d, 'nota'), false);
  assert.equal(pfs.remove(d, 'nota'), true);
});

test('un disco del formato anterior acepta la marca y la conserva al convertirse', async () => {
  const start = pfs.format(pfs.PFS.MAX_SECTORS, 1);
  basics(start);
  const m = await machine({ disk: start });
  assert.equal(pfs.layout(m.disk).version, 1);
  assert.doesNotMatch(m.run('ls'), /solo lectura/);
  assert.equal(m.run('proteger nota'), '');
  assert.match(m.run('rm nota'), /no se pudo borrar/);
  m.settle();
  const up = pfs.upgrade(m.disk);
  assert.equal(pfs.layout(up).version, 3);
  assert.equal(pfs.isLocked(up, 'nota'), true);
  assert.equal(pfs.isLocked(up, 'otro'), false);
  const again = await machine({ disk: up });
  assert.match(again.run('rm nota'), /no se pudo borrar/);
  assert.equal(again.run('cat nota'), 'hola mundo\n');
  assert.equal(again.run('proteger -n nota'), '');
  assert.equal(again.run('rm nota'), '');
});

test('los otros bits de ese byte (el dueno) no cuentan como marca, y proteger no los toca', async () => {
  const m = await machine({
    prepare: (d) => {
      basics(d);
      d[entryOf(d, 'nota') + 31] = 6;
      d[entryOf(d, 'c') + 31] = 1; // una carpeta "marcada" a mano
    },
  });
  assert.equal(m.locked('nota'), false);
  assert.doesNotMatch(m.run('ls'), /solo lectura/);
  assert.equal(m.run('parche nota 0 H'), '');
  assert.equal(m.run('proteger nota'), '');
  assert.equal(m.locked('nota'), true);
  assert.equal(m.disk[entryOf(m.disk, 'nota') + 31], 7);
  assert.equal(m.run('proteger -n nota'), '');
  assert.equal(m.disk[entryOf(m.disk, 'nota') + 31], 6);
  assert.equal(m.run('rm nota'), '');
  assert.equal(m.run('mv c d'), '');
  assert.equal(m.run('rm -r d'), '');
  assert.deepEqual(m.own(), ['otro']);
  assert.match(m.run('hola'), /Hola desde/);
});
