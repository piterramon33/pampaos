// Más de un nombre para un archivo: SYS_LINK y SYS_NLINK, `enlazar` y
// `cuantos_nombres` en Pampa, `ln` y `ls`. Una entrada es la dueña del
// contenido y las otras la señalan; cuál es la dueña no se tiene que notar,
// así que cada caso se prueba por cada nombre.

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem, installPrograms, openStored } from '../src/build.js';
import * as pfs from '../src/pfs.js';
import { boot, read } from './helpers.js';

const LONG = 900_000_000;
const { PFS } = pfs;
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const text = (data) => data && String.fromCharCode(...data);
const pattern = (n, seed = 0) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed * 13) & 0xff);
const dv = (d) => new DataView(d.buffer, d.byteOffset, d.byteLength);
const FAT = (s) => 512 + 4 * s;
const DIR_AT = PFS.DIR_START * 512;
const N = 'func n(v) { escribir_num(v); escribir(" "); }';
const used = (d) => { let n = 0; for (let i = 0; i < pfs.layout(d).entries; i++) if (d[DIR_AT + i * 32 + 28] === 1) n++; return n; };
const T1 = Date.UTC(2026, 11, 10, 14, 5, 30) / 1000;
const T2 = Date.UTC(2026, 11, 11, 9, 0, 0) / 1000;
const HOLA = 'Hola desde un proceso de usuario de PampaOS.\n';

async function machine(options = {}) {
  const m = await boot(options);
  m.settle = () => { while (!m.cpu.diskSettled) m.cpu.run(100); };
  m.file = (name) => { m.settle(); return text(pfs.read(m.disk, name)); };
  m.free = () => { m.settle(); return pfs.freeSectors(m.disk); };
  m.used = () => { m.settle(); return used(m.disk); };
  m.names = (name) => { m.settle(); return pfs.names(m.disk, name); };
  m.run = (line) => m.command(line, LONG).slice(line.length + 1).replace(/(\/\S* )?pampa> $/, '');
  m.line = (name, dir = '') => m.run(`ls ${dir}`.trim()).split('\n').find((l) => l.startsWith(`${name} `));
  return m;
}

function entryOf(d, path) {
  const parts = path.split('/');
  let parent = 0;
  for (const [k, part] of parts.entries()) {
    let found = -1;
    for (let i = 0; i < PFS.DIR_ENTRIES; i++) {
      const at = DIR_AT + i * 32;
      if (d[at + 28] === 1 && d[at + 30] === parent && text(d.subarray(at, at + part.length + 1)) === `${part}\0`) found = i;
    }
    if (found < 0) throw new Error(path);
    if (k === parts.length - 1) return DIR_AT + found * 32;
    parent = found + 1;
  }
  throw new Error(path);
}
const isOwner = (d, path) => d[entryOf(d, path) + 29] === 0;

function tree(disk, dir = '') {
  const out = {};
  for (const f of pfs.list(disk, dir)) {
    const path = dir ? `${dir}/${f.name}` : f.name;
    if (f.dir) { out[`${path}/`] = 'carpeta'; Object.assign(out, tree(disk, path)); } else out[path] = `${f.locked ? 'L' : ''}${f.names ?? 1}:${Array.from(pfs.read(disk, path)).join(',')}`;
  }
  return out;
}

const NAMES = ['nota', 'd/otro', 'tercero'];

test('un archivo con tres nombres: se lee y se escribe por cualquiera, y ls dice cuántos tiene', async () => {
  const m = await machine({ date: T1 });
  m.run('escribir nota hola mundo');
  m.run('mkdir d');
  const free = m.free();
  const count = m.used();
  assert.equal(m.run('ln nota d/otro'), '');
  assert.equal(m.run('ln d/otro tercero'), ''); // un nombre de un nombre es un nombre del archivo
  assert.equal(m.free(), free, 'un nombre no ocupa sectores');
  assert.equal(m.used(), count + 2, 'pero sí una entrada del directorio');
  assert.equal(m.line('nota'), 'nota                11 bytes, 3 nombres, 2026-12-10 14:05');
  assert.equal(m.line('tercero'), 'tercero             11 bytes, 3 nombres, 2026-12-10 14:05');
  assert.equal(m.line('otro', 'd'), 'otro                11 bytes, 3 nombres, 2026-12-10 14:05');
  for (const name of NAMES) {
    assert.equal(m.run(`cat ${name}`), 'hola mundo\n', name);
    assert.equal(m.names(name), 3, name);
    assert.equal(m.run(`fecha ${name}`), '2026-12-10 14:05\n', name);
  }
  assert.match(m.line('hola'), /^hola +\d+ bytes$/); // uno común se ve como siempre

  // Escribir por cada nombre: agregando, en el medio, achicando y desde cero.
  m.date = T2;
  assert.equal(m.run('hola >> d/otro'), '');
  for (const name of NAMES) assert.equal(m.file(name), `hola mundo\n${HOLA}`, name);
  assert.equal(m.run('parche tercero 0 HOLA'), '');
  assert.equal(m.run('cortar nota 10'), '');
  for (const name of NAMES) {
    assert.equal(m.file(name), 'HOLA mundo', name);
    assert.equal(m.run(`fecha ${name}`), '2026-12-11 09:00\n', name);
  }
  assert.equal(m.run('escribir d/otro de nuevo'), '');
  for (const name of NAMES) assert.equal(m.file(name), 'de nuevo\n', name);
  assert.equal(m.names('nota'), 3);
  assert.equal(m.free(), free);

  // La copia es otro archivo; el nombre, no.
  assert.equal(m.run('cp tercero copia'), '');
  assert.equal(m.names('copia'), 1);
  assert.equal(m.run('escribir copia aparte'), '');
  assert.equal(m.file('nota'), 'de nuevo\n');

  // Después de reiniciar siguen siendo el mismo archivo.
  const again = await machine({ disk: m.disk.slice(), date: 0 });
  assert.equal(again.run('escribir tercero tras reiniciar'), '');
  for (const name of NAMES) assert.equal(again.file(name), 'tras reiniciar\n', name);
  assert.deepEqual(pfs.list(again.disk, 'd'), [{ name: 'otro', size: 15, names: 3 }]);
});

for (const gone of NAMES) {
  test(`sacar un nombre (${gone}) deja el archivo con los otros dos, sea cual sea el dueño`, async () => {
    const m = await machine({ date: T1 });
    const base = { free: m.free(), used: m.used() };
    m.run('escribir nota hola mundo');
    m.run('mkdir d');
    m.run('ln nota d/otro');
    m.run('ln nota tercero');
    m.run('proteger d/otro');
    m.run('proteger -n tercero');
    m.run('proteger nota');
    for (const name of NAMES) assert.equal(pfs.isLocked(m.disk, name), true, name);
    assert.match(m.run(`rm ${gone}`), /no se pudo borrar/); // de solo lectura: no se le saca ningún nombre
    assert.match(m.run(`mv ${gone} nuevo`), /no se pudo/);
    assert.match(m.run('rm -r d'), /no se borro nada/);
    assert.equal(m.names('nota'), 3);
    assert.equal(m.run(`proteger -n ${gone}`), '');
    for (const name of NAMES) assert.equal(pfs.isLocked(m.disk, name), false, name);
    m.run('proteger tercero');
    m.run('proteger -n tercero');

    const free = m.free();
    assert.equal(m.run(`rm ${gone}`), '');
    const rest = NAMES.filter((n) => n !== gone);
    assert.match(m.run(`cat ${gone}`), /no existe|no se pudo/);
    assert.equal(m.free(), free, 'el contenido no se va');
    for (const name of rest) {
      assert.equal(m.file(name), 'hola mundo\n', name);
      assert.equal(m.names(name), 2, name);
      assert.equal(m.run(`fecha ${name}`), '2026-12-10 14:05\n', name);
    }
    assert.equal(rest.filter((n) => isOwner(m.disk, n)).length, 1, 'queda un solo dueño');

    // Los que quedan siguen compartiendo lo que se escribe y la marca.
    m.date = T2;
    assert.equal(m.run(`hola >> ${rest[0]}`), '');
    assert.equal(m.file(rest[1]), `hola mundo\n${HOLA}`);
    assert.equal(m.run(`fecha ${rest[1]}`), '2026-12-11 09:00\n');
    assert.equal(m.run(`proteger ${rest[1]}`), '');
    assert.match(m.run(`escribir ${rest[0]} pisado`), /no se pudo/);
    assert.match(m.line(rest[0].split('/').pop(), rest[0].includes('/') ? 'd' : ''), /56 bytes, solo lectura, 2 nombres, 2026-12-11 09:00$/);
    assert.equal(m.run(`proteger -n ${rest[0]}`), '');

    // Y el contenido se va con el último nombre.
    assert.equal(m.run(`rm ${rest[0]}`), '');
    assert.equal(m.names(rest[1]), 1);
    assert.equal(m.file(rest[1]), `hola mundo\n${HOLA}`);
    assert.doesNotMatch(m.run(rest[1].includes('/') ? 'ls d' : 'ls'), /nombres/);
    assert.equal(m.run(`rm ${rest[1]}`), '');
    assert.equal(m.run('rm d'), '');
    assert.deepEqual({ free: m.free(), used: m.used() }, base);
  });
}

test('rm -r con nombres adentro y afuera de la carpeta: el contenido se va una sola vez, o queda con el de afuera', async () => {
  const cases = {
    'el dueño adentro y un nombre afuera': ['escribir d/a uno dos tres', 'ln d/a fuera'],
    'el dueño afuera y un nombre adentro': ['escribir fuera uno dos tres', 'ln fuera d/a'],
    'el dueño adentro, antes de sus nombres': ['escribir d/a uno dos tres', 'mkdir d/s', 'ln d/a d/s/b', 'ln d/a d/c'],
    'el dueño adentro, después de un nombre': ['escribir tmp x', 'escribir d/a uno dos tres', 'rm tmp', 'ln d/a d/z', 'ln d/z d/y'],
    'dos adentro y uno afuera': ['escribir d/a uno dos tres', 'ln d/a d/b', 'ln d/b fuera'],
  };
  for (const [caso, steps] of Object.entries(cases)) {
    const m = await machine();
    const base = { free: m.free(), used: m.used() };
    m.run('mkdir d');
    for (const s of steps) assert.equal(m.run(s), '', `${caso}: ${s}`);
    const outside = steps.some((s) => s.includes('fuera'));
    assert.equal(m.run('rm -r d'), '', caso);
    if (outside) {
      assert.equal(m.file('fuera'), 'uno dos tres\n', caso);
      assert.equal(m.names('fuera'), 1, caso);
      assert.equal(isOwner(m.disk, 'fuera'), true, caso);
      assert.equal(m.run('hola >> fuera'), '', caso);
      assert.equal(m.file('fuera'), `uno dos tres\n${HOLA}`, caso);
      assert.equal(m.run('rm fuera'), '', caso);
    }
    assert.deepEqual({ free: m.free(), used: m.used() }, base, caso);
    // Y el disco quedó sano: se puede volver a llenar y vaciar.
    assert.equal(m.run('ls > grande'), '', caso);
    assert.match(m.file('grande'), /^hola +\d+ bytes$/m, caso);
    assert.equal(m.run('rm grande'), '', caso);
    assert.deepEqual({ free: m.free(), used: m.used() }, base, caso);
  }
});

test('con el archivo abierto no se le saca ni se le cambia ningún nombre, y mv entre dos nombres no hace nada', async () => {
  const abierto = `${N}
    func intento() {
      n(borrar("a")); n(borrar("d/b")); n(borrar_todo("d"));
      n(renombrar("a", "z")); n(renombrar("d/b", "z")); n(renombrar("otro", "a")); n(renombrar("otro", "d/b"));
    }
    func principal(args) {
      var fd;
      fd = abrir("a", 0); intento(); n(abrir("d/b", 1)); n(abrir("a", 2)); cerrar(fd);
      escribir("| ");
      fd = abrir("d/b", 0); intento(); n(abrir("a", 1)); n(abrir("d/b", 3)); cerrar(fd);
      escribir("| ");
      fd = abrir("d/b", 2); n(abrir("a", 0)); n(proteger("a", 1)); n(proteger("a", 0 - 1)); cerrar(fd);
      escribir("| ");
      n(cuantos_nombres("a")); n(cuantos_nombres("d/b")); n(cuantos_nombres("otro")); n(cuantos_nombres("d")); n(cuantos_nombres("nada")); n(cuantos_nombres("/"));
      n(enlazar("d", "x")); n(enlazar("nada", "x")); n(enlazar("a", "otro")); n(enlazar("a", "d")); n(enlazar("a", "nada/x")); n(enlazar("a", "")); n(enlazar("a", "un-nombre-demasiado-largo-para-el-disco"));
      n(enlazar("otro", "d/o2")); n(cuantos_nombres("d/o2"));
    }`;
  for (const first of ['a', 'd/b']) {
    const second = first === 'a' ? 'd/b' : 'a';
    const m = await machine({ pampa: { abierto } });
    m.run('mkdir d');
    m.run(`escribir ${first} contenido`);
    m.run(`ln ${first} ${second}`);
    m.run('escribir otro distinto');
    assert.equal(isOwner(m.disk, first), true);
    assert.equal(
      m.run('abierto'),
      '-1 -1 -1 -1 -1 -1 -1 -1 -1 | -1 -1 -1 -1 -1 -1 -1 -1 -1 | -1 -1 0 | 2 2 1 1 -1 -1 -1 -1 -1 -1 -1 -1 -1 0 2 ',
      first,
    );
    assert.equal(m.file('a'), 'contenido\n', first);
    assert.equal(m.file('otro'), 'distinto\n', first);
    // mv de un nombre al otro del mismo archivo: quedan los dos.
    const before = m.settle() ?? m.disk.slice();
    assert.equal(m.run('mv a d/b'), '', first);
    assert.equal(m.run('mv d/b a'), '', first);
    m.settle();
    assert.deepEqual(m.disk, before, first);

    // mv a un nombre nuevo, o a otra carpeta, lo lleva sin soltar el archivo.
    assert.equal(m.run(`mv ${first} d/mudado`), '', first);
    assert.equal(m.file('d/mudado'), 'contenido\n', first);
    assert.equal(m.names(second), 2, first);
    assert.equal(m.run(`mv ${second} suelto`), '', first);
    assert.equal(m.names('suelto'), 2, first);
    assert.equal(m.run('escribir suelto cambiado'), '', first);
    assert.equal(m.file('d/mudado'), 'cambiado\n', first);

    // mv sobre un nombre de otro archivo: ese nombre pasa al que se muda, y el
    // otro archivo sigue con los nombres que le quedan.
    assert.equal(m.run('ln otro o3'), '', first);
    assert.equal(m.run('mv suelto otro'), '', first);
    assert.equal(m.file('otro'), 'cambiado\n', first);
    assert.equal(m.names('otro'), 2, first);
    assert.equal(m.file('o3'), 'distinto\n', first);
    assert.equal(m.file('d/o2'), 'distinto\n', first);
    assert.equal(m.names('o3'), 2, first);
  }
});

test('un programa se lanza por cualquiera de sus nombres, también por tubería y desde otra carpeta', async () => {
  const m = await machine();
  m.run('mkdir bin');
  assert.equal(m.run('ln hola saludo2'), '');
  assert.equal(m.run('ln hola bin/hi'), '');
  assert.equal(m.run('saludo2'), HOLA);
  assert.equal(m.run('bin/hi'), HOLA);
  assert.equal(m.run('saludo2 | wc'), '1 lineas, 8 palabras, 45 bytes\n');
  m.run('cd bin');
  assert.equal(m.run('hi'), HOLA);
  m.run('cd /');
  assert.match(m.run('ln bin loquesea'), /no se pudo/);
  assert.match(m.run('ln hola'), /^uso: ln ARCHIVO NOMBRE, o ln -s DESTINO NOMBRE\n$/);
  assert.match(m.run('ln'), /^uso: ln ARCHIVO NOMBRE, o ln -s DESTINO NOMBRE\n$/);
  // Una carpeta con un nombre adentro no está vacía.
  assert.match(m.run('rm bin'), /no se pudo borrar/);
  assert.equal(m.run('rm bin/hi'), '');
  assert.equal(m.run('rm bin'), '');
  assert.equal(m.run('hola'), HOLA);
});

test('un enlace roto (disco dañado) no se abre ni cuelga nada, y se puede borrar sin tocar otros sectores', async () => {
  const damage = {
    'a una entrada libre': (d, at) => dv(d).setInt32(at + 20, 120, true),
    'fuera del directorio': (d, at) => dv(d).setInt32(at + 20, 5000, true),
    'a cero': (d, at) => dv(d).setInt32(at + 20, 0, true),
    'negativo': (d, at) => dv(d).setInt32(at + 20, -3, true),
    'a una carpeta': (d, at) => dv(d).setInt32(at + 20, (entryOf(d, 'c') - DIR_AT) / 32 + 1, true),
    'a sí mismo': (d, at) => dv(d).setInt32(at + 20, (at - DIR_AT) / 32 + 1, true),
    'a otro enlace': (d, at) => dv(d).setInt32(at + 20, (entryOf(d, 'e2') - DIR_AT) / 32 + 1, true),
    // Como lo dejaría un sistema que guardara el destino en el primer sector:
    // ese número no es de nadie y no se tiene que liberar.
    'con un primer sector puesto': (d, at) => { dv(d).setInt32(at + 20, 120, true); dv(d).setInt32(at + 24, pfs.read(d, 'vecino') ? 40 : 0, true); },
  };
  for (const [caso, hurt] of Object.entries(damage)) {
    let fat40;
    const m = await machine({
      prepare: (d) => {
        pfs.write(d, 'bueno', bytes('contenido\n'));
        pfs.mkdir(d, 'c');
        pfs.link(d, 'bueno', 'e2');
        pfs.link(d, 'bueno', 'roto');
        pfs.write(d, 'vecino', pattern(40 * 512, 3));
        hurt(d, entryOf(d, 'roto'));
        fat40 = dv(d).getInt32(FAT(40), true);
      },
    });
    const free = m.free();
    assert.match(m.run('cat roto'), /no existe|no se pudo/, caso);
    assert.match(m.run('escribir roto x'), /no se pudo/, caso);
    assert.match(m.run('hola >> roto'), /no se pudo/, caso);
    assert.match(m.run('roto'), /no existe|no se pudo|desconocid/i, caso);
    assert.match(m.run('proteger roto'), /no se pudo/, caso);
    assert.match(m.run('ln roto otro-mas'), /no se pudo/, caso);
    assert.equal(m.line('roto'), 'roto                0 bytes', caso);
    assert.equal(m.run('cat bueno'), 'contenido\n', caso);
    assert.equal(pfs.read(m.disk, 'roto'), null, caso);
    assert.equal(m.run('mv roto movido'), '', caso);
    assert.equal(m.run('rm movido'), '', caso);
    assert.equal(m.free(), free, caso);
    assert.equal(dv(m.disk).getInt32(FAT(40), true), fat40, caso);
    assert.deepEqual(pfs.read(m.disk, 'vecino'), pattern(40 * 512, 3), caso);
    assert.equal(m.file('e2'), 'contenido\n', caso);
  }
});

test('desde el anfitrión: enlazar, contar, borrar al dueño y escribir sobre un nombre', async () => {
  const d = pfs.format();
  pfs.write(d, 'a', bytes('uno'), { date: T1 });
  pfs.mkdir(d, 'c');
  assert.equal(pfs.link(d, 'a', 'c/b'), true);
  assert.equal(pfs.link(d, 'c/b', 'z'), true);
  assert.equal(pfs.link(d, 'a', 'z'), false);
  assert.equal(pfs.link(d, 'c', 'y'), false);
  assert.equal(pfs.link(d, 'nada', 'y'), false);
  assert.throws(() => pfs.link(d, 'a', 'nada/y'), /no existe la carpeta/);
  assert.throws(() => pfs.link(d, 'a', 'con espacio'), /no admitido/);
  assert.deepEqual(pfs.list(d), [{ name: 'a', size: 3, names: 3, date: T1 }, { name: 'c', size: 0, dir: true }, { name: 'z', size: 3, names: 3, date: T1 }]);
  assert.deepEqual(pfs.list(d, 'c'), [{ name: 'b', size: 3, names: 3, date: T1 }]);
  assert.equal(pfs.names(d, 'c/b'), 3);
  assert.equal(pfs.names(d, 'c'), 1);
  assert.equal(pfs.names(d, 'nada'), 0);
  assert.equal(text(pfs.read(d, 'z')), 'uno');
  assert.equal(pfs.dateOf(d, 'z'), T1);
  assert.equal(pfs.remove(d, 'c'), false); // tiene un nombre adentro

  // La marca es del archivo.
  pfs.protect(d, 'z');
  assert.equal(pfs.isLocked(d, 'a') && pfs.isLocked(d, 'c/b'), true);
  assert.equal(pfs.remove(d, 'c/b'), false);
  assert.throws(() => pfs.write(d, 'z', bytes('x')), /solo lectura/);
  pfs.protect(d, 'c/b', false);
  assert.equal(pfs.isLocked(d, 'a'), false);

  // Borrar al dueño: hereda otro nombre, con todo.
  const free = pfs.freeSectors(d);
  pfs.protect(d, 'a');
  assert.equal(pfs.remove(d, 'a', { force: true }), true);
  assert.equal(pfs.freeSectors(d), free);
  assert.equal(text(pfs.read(d, 'c/b')), 'uno');
  assert.equal(pfs.names(d, 'z'), 2);
  assert.equal(pfs.isLocked(d, 'z'), true);
  assert.equal(pfs.dateOf(d, 'c/b'), T1);
  pfs.protect(d, 'z', false);

  // Escribir sobre un nombre lo separa: el otro sigue con lo que había.
  pfs.write(d, 'z', bytes('otra cosa'), { date: T2 });
  assert.equal(text(pfs.read(d, 'z')), 'otra cosa');
  assert.equal(text(pfs.read(d, 'c/b')), 'uno');
  assert.equal(pfs.names(d, 'z'), 1);
  assert.equal(pfs.names(d, 'c/b'), 1);
  pfs.link(d, 'c/b', 'w');
  pfs.write(d, 'c/b', bytes('nuevo'));
  assert.equal(text(pfs.read(d, 'w')), 'uno');
  assert.equal(pfs.dateOf(d, 'w'), T1);
  assert.equal(text(pfs.read(d, 'c/b')), 'nuevo');
  pfs.remove(d, 'w');
  pfs.remove(d, 'z');
  pfs.remove(d, 'c/b');
  assert.equal(pfs.remove(d, 'c'), true);
  assert.equal(pfs.freeSectors(d), PFS.MAX_SECTORS - PFS.DATA_START);
  assert.equal(used(d), 0);

  // El kernel ve lo que arma el anfitrión, y al revés.
  const m = await machine({
    prepare: (disk) => { pfs.write(disk, 'a', bytes('uno\n')); pfs.link(disk, 'a', 'b'); },
  });
  assert.equal(m.run('cat b'), 'uno\n');
  assert.equal(m.line('b'), 'b                   4 bytes, 2 nombres');
  m.run('ln b c');
  m.run('rm a');
  assert.equal(m.names('c'), 2);
  assert.deepEqual(pfs.list(m.disk).filter((f) => f.names), [{ name: 'b', size: 4, names: 2 }, { name: 'c', size: 4, names: 2 }]);
});

test('un nombre que se llama como un programa del sistema: al reinstalar, el programa vuelve y el archivo no se pisa', async () => {
  const system = await buildSystem(read, {});
  for (const owner of ['nota', 'hola']) {
    const m = await machine();
    m.run('rm hola');
    if (owner === 'nota') { m.run('escribir nota es mia'); m.run('ln nota hola'); } else { m.run('escribir hola es mia'); m.run('ln hola nota'); }
    m.settle();
    assert.equal(isOwner(m.disk, owner), true);
    const disk = installPrograms(m.disk.slice(), system.programs);
    assert.deepEqual(pfs.read(disk, 'hola'), system.programs.hola, owner);
    assert.equal(text(pfs.read(disk, 'nota')), 'es mia\n', owner);
    assert.equal(pfs.names(disk, 'nota'), 1, owner);
    assert.equal(pfs.names(disk, 'hola'), 1, owner);
    const again = await machine({ disk });
    assert.equal(again.run('hola'), HOLA, owner);
    assert.equal(again.run('cat nota'), 'es mia\n', owner);
  }
});

test('otro nombre para un programa del sistema sobrevive a la reinstalación; si el programa cambia, se queda con el anterior', async () => {
  const system = await buildSystem(read, {});
  const m = await machine();
  m.run('ln hola saludo2');
  m.run('proteger saludo2');
  m.settle();
  const same = installPrograms(m.disk.slice(), system.programs);
  assert.deepEqual(same, m.disk, 'reinstalar lo mismo no cambia el disco');
  assert.equal(pfs.names(same, 'hola'), 2);
  assert.equal(pfs.isLocked(same, 'hola'), true);

  // Una versión nueva de hola: el nombre del sistema la recibe (con la marca),
  // el otro nombre sigue siendo el programa de antes.
  const nueva = { ...system.programs, hola: system.programs.wc };
  const changed = installPrograms(m.disk.slice(), nueva);
  assert.deepEqual(pfs.read(changed, 'hola'), system.programs.wc);
  assert.deepEqual(pfs.read(changed, 'saludo2'), system.programs.hola);
  assert.equal(pfs.names(changed, 'hola'), 1);
  assert.equal(pfs.names(changed, 'saludo2'), 1);
  assert.equal(pfs.isLocked(changed, 'hola'), true);
  assert.equal(pfs.isLocked(changed, 'saludo2'), true);
  const again = await machine({ disk: changed });
  assert.equal(again.run('saludo2'), HOLA);
});

test('un disco de formato 2 con nombres se convierte sin perderlos', async () => {
  const system = await buildSystem(read, {});
  const v2 = pfs.format(PFS.MAX_SECTORS, 2);
  // Entradas cuyo número coincide con sectores que se mudan o se reservan
  // (21 a 26), para que un número de entrada no se confunda con un sector.
  for (let i = 0; i < 30; i++) pfs.write(v2, `f${i}`, pattern(600 + i, i)); // f0 ocupa los sectores 25 y 26
  pfs.mkdir(v2, 'docs');
  for (const i of [0, 20, 21, 24, 25, 26]) {
    assert.equal(pfs.link(v2, `f${i}`, `n${i}`), true);
    assert.equal(pfs.link(v2, `n${i}`, `docs/m${i}`), true);
  }
  pfs.protect(v2, 'docs/m24');
  pfs.remove(v2, 'f25'); // el dueño pasa a ser n25
  assert.equal(pfs.names(v2, 'docs/m25'), 2);
  for (const [name, code] of Object.entries(system.programs)) pfs.write(v2, name, code);
  const copy = v2.slice();

  const v3 = pfs.upgrade(v2);
  assert.deepEqual(v2, copy);
  assert.equal(pfs.layout(v3).version, 3);
  assert.deepEqual(tree(v3), tree(v2));
  assert.equal(pfs.names(v3, 'f0'), 3);
  assert.equal(pfs.isLocked(v3, 'f24'), true);
  assert.equal(pfs.freeSectors(v3), pfs.freeSectors(v2) - 1);

  const opened = openStored(v2, system.programs);
  assert.equal(opened.backupKey, 'antes-de-fechas');
  assert.deepEqual(tree(opened.disk), tree(v2));
  const m = await machine({ disk: opened.disk, date: T1 });
  assert.equal(m.run('hola >> docs/m0'), '');
  assert.deepEqual(pfs.read(m.disk, 'f0').subarray(0, 600), pattern(600, 0));
  assert.equal(m.file('n0').length, 600 + HOLA.length);
  assert.equal(m.run('fecha f0'), '2026-12-10 14:05\n');
  assert.match(m.run('rm n24'), /no se pudo borrar/);

  // Y un disco sin convertir (formato 1 o 2) también acepta nombres.
  for (const version of [1, 2]) {
    const old = await machine({ disk: pfs.format(PFS.MAX_SECTORS, version) });
    assert.equal(pfs.layout(old.disk).version, version);
    old.run('escribir a viejo');
    assert.equal(old.run('ln a b'), '');
    assert.equal(old.run('rm a'), '');
    assert.equal(old.run('cat b'), 'viejo\n');
    assert.equal(old.line('b'), 'b                   6 bytes');
  }
});

test('el directorio lleno no acepta un nombre más, y no deja nada a medias', async () => {
  const m = await machine({
    prepare: (d) => { for (let i = used(d); i < PFS.DIR_ENTRIES - 1; i++) pfs.write(d, `r${i}`, bytes('x')); },
  });
  assert.equal(m.used(), PFS.DIR_ENTRIES - 1);
  assert.equal(m.run('ln hola ultimo'), '');
  assert.equal(m.used(), PFS.DIR_ENTRIES);
  const before = m.disk.slice();
  assert.match(m.run('ln hola otro-mas'), /no se pudo/);
  m.settle();
  assert.deepEqual(m.disk, before);
  assert.equal(m.run('ultimo'), HOLA);
  assert.equal(m.run('rm ultimo'), '');
  assert.equal(m.run('ln hola otro-mas'), '');
});

test('un nombre de más no es una carpeta: no se entra, no se crea nada adentro, y da lo mismo que el dueño', async () => {
  const out = {};
  for (const x of ['a', 'n']) {
    const m = await machine();
    m.run('escribir a contenido');
    m.run('ln a n');
    assert.equal(isOwner(m.disk, 'a'), true);
    m.settle();
    const before = m.disk.slice();
    out[x] = [`cd ${x}`, `ls ${x}`, `mkdir ${x}/x`, `escribir ${x}/x hola`, `ln hola ${x}/x`, `cat ${x}/x`, `rm ${x}/x`, `mv hola ${x}/x`, `hola > ${x}/x`, `mkdir ${x}`]
      .map((c) => m.run(c).replaceAll(`${x}/x`, 'X/x'));
    m.settle();
    assert.deepEqual(m.disk, before, `${x}: nada de eso cambió el disco`);
    // rm -r de un archivo lo borra como rm: se va ese nombre y el otro queda.
    assert.equal(m.run(`rm -r ${x}`), '', x);
    assert.equal(m.file(x === 'a' ? 'n' : 'a'), 'contenido\n', x);
    assert.equal(m.names(x === 'a' ? 'n' : 'a'), 1, x);
  }
  assert.deepEqual(out.n, out.a);
  for (const line of out.a) assert.notEqual(line, '');
});

test('mv encima de un nombre de más de otro archivo: ese nombre cambia de archivo y el otro sigue con los que le quedan', async () => {
  const guardar = `func principal(args) {
    var fd = abrir("tmp", 1); grabar(fd, "guardado", 8); cerrar(fd);
    escribir_num(renombrar("tmp", args));
  }`;
  for (const dest of ['o', 'o2']) { // o es el dueño, o2 un nombre de más
    for (const source of ['x', 'x2', 'c']) {
      const m = await machine({ pampa: { guardar } });
      const base = m.free();
      m.run('escribir o el otro');
      m.run('ln o o2');
      m.run('ln o o3');
      m.run('escribir x el que se muda');
      m.run('ln x x2');
      m.run('mkdir c');
      const caso = `mv ${source} ${dest}`;
      const free = m.free();
      if (source === 'c') {
        m.settle();
        const before = m.disk.slice();
        assert.match(m.run(caso), /no se pudo/, caso); // una carpeta no reemplaza nada
        m.settle();
        assert.deepEqual(m.disk, before, caso);
        continue;
      }
      assert.equal(m.run(caso), '', caso);
      assert.equal(m.file(dest), 'el que se muda\n', caso);
      assert.equal(m.names(dest), 2, caso);
      assert.equal(m.file(source === 'x' ? 'x2' : 'x'), 'el que se muda\n', caso);
      const rest = ['o', 'o2', 'o3'].filter((n) => n !== dest);
      for (const n of rest) {
        assert.equal(m.file(n), 'el otro\n', `${caso}: ${n}`);
        assert.equal(m.names(n), 2, `${caso}: ${n}`);
      }
      assert.equal(m.free(), free, caso);

      // Guardar armando un archivo aparte y renombrándolo (como bd, vc o paq)
      // separa ese nombre de los demás.
      assert.equal(m.run(`guardar ${rest[1]}`), '0', caso);
      assert.equal(m.file(rest[1]), 'guardado', caso);
      assert.equal(m.names(rest[1]), 1, caso);
      assert.equal(m.file(rest[0]), 'el otro\n', caso);
      assert.equal(m.names(rest[0]), 1, caso);

      for (const n of ['o', 'o2', 'o3', 'x', 'x2']) m.run(`rm ${n}`);
      assert.equal(m.run('rm c'), '', caso);
      assert.equal(m.free(), base, caso);
    }
  }
});
