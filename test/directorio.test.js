// El directorio de 128 entradas (desde el formato 2 del disco), los discos de
// los formatos anteriores, que se siguen usando tal cual, y la conversión al
// formato actual (el 3, que agrega las fechas: ver fechas.test.js).

import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSystem, openStored } from '../src/build.js';
import * as pfs from '../src/pfs.js';
import { boot, read } from './helpers.js';

const LONG = 900_000_000;
const { PFS } = pfs;
const text = (data) => data && String.fromCharCode(...data);
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const pattern = (n, seed = 0) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed * 13) & 0xff);
const dv = (d) => new DataView(d.buffer, d.byteOffset, d.byteLength);
const FAT = (s) => 512 + 4 * s;
const DIR_AT = PFS.DIR_START * 512;

async function machine(options = {}) {
  const m = await boot(options);
  const settle = () => { while (!m.cpu.diskSettled) m.cpu.run(100); };
  m.file = (name) => { settle(); return text(pfs.read(m.disk, name)); };
  m.names = (dir) => { settle(); return pfs.list(m.disk, dir).map((f) => (f.dir ? `${f.name}/` : f.name)).sort(); };
  m.free = () => { settle(); return pfs.freeSectors(m.disk); };
  m.settled = () => { settle(); return m.disk; };
  m.run = (line) => m.command(line, LONG).slice(line.length + 1).replace(/(\/\S* )?pampa> $/, '');
  m.where = () => /(?:^|\n)(?:(\/\S*) )?pampa> $/.exec(m.out)[1] ?? '/';
  return m;
}

// Todo lo que hay en un disco: rutas, y el contenido de cada archivo.
function tree(disk, dir = '') {
  const out = {};
  for (const f of pfs.list(disk, dir)) {
    const path = dir ? `${dir}/${f.name}` : f.name;
    if (f.dir) { out[`${path}/`] = 'carpeta'; Object.assign(out, tree(disk, path)); } else out[path] = Array.from(pfs.read(disk, path)).join(',');
  }
  return out;
}

test('los tres formatos: 64 entradas y datos desde el 21, 128 desde el 25, o 128 con fechas desde el 26', () => {
  const v3 = pfs.format();
  assert.deepEqual(pfs.layout(v3), { version: 3, dirSectors: 8, entries: 128, dates: 25, dataStart: 26 });
  assert.equal(pfs.freeSectors(v3), PFS.MAX_SECTORS - 26);
  const v2 = pfs.format(PFS.MAX_SECTORS, 2);
  assert.deepEqual(pfs.layout(v2), { version: 2, dirSectors: 8, entries: 128, dates: 0, dataStart: 25 });
  assert.equal(pfs.freeSectors(v2), PFS.MAX_SECTORS - 25);
  const v1 = pfs.format(PFS.MAX_SECTORS, 1);
  assert.deepEqual(pfs.layout(v1), { version: 1, dirSectors: 4, entries: 64, dates: 0, dataStart: 21 });
  assert.equal(pfs.freeSectors(v1), PFS.MAX_SECTORS - 21);
  assert.ok(pfs.isValid(v1) && pfs.isValid(v2) && pfs.isValid(v3));
  assert.throws(() => pfs.format(100, 4));
  assert.throws(() => pfs.format(21, 1));
  assert.throws(() => pfs.format(25, 2));
  assert.throws(() => pfs.format(26));
  assert.ok(pfs.isValid(pfs.format(22, 1)));
  assert.ok(pfs.isValid(pfs.format(27)));

  // Cada formato tiene su tope de entradas.
  for (let i = 0; i < 64; i++) pfs.write(v1, `f${i}`, bytes('x'));
  assert.throws(() => pfs.write(v1, 'uno-mas', bytes('x')), /directorio está lleno/);
  assert.throws(() => pfs.mkdir(v1, 'carpeta'), /directorio está lleno/);
  for (const d of [v2, v3]) {
    for (let i = 0; i < 128; i++) pfs.write(d, `f${i}`, bytes('x'));
    assert.throws(() => pfs.write(d, 'uno-mas', bytes('x')), /directorio está lleno/);
    assert.equal(pfs.list(d).length, 128);
  }

  // Una versión que no se conoce no es un disco válido.
  const raro = pfs.format();
  dv(raro).setInt32(4, 4, true);
  assert.equal(pfs.isValid(raro), false);
});

test('un disco del formato anterior arranca y se usa sin convertirlo', async () => {
  const m = await machine({ disk: pfs.format(PFS.MAX_SECTORS, 1) });
  assert.equal(pfs.layout(m.disk).version, 1);
  const free = m.free();
  assert.match(m.run('hola'), /Hola desde/);
  assert.equal(m.run('escribir nota hola'), '');
  m.run('hola >> nota');
  assert.match(m.file('nota'), /^hola\nHola desde/);
  assert.equal(m.run('mkdir docs'), '');
  m.run('escribir docs/dato uno dos');
  m.run('cd docs');
  assert.equal(m.where(), '/docs');
  assert.equal(m.run('ls'), 'dato                8 bytes\n');
  m.run('cd /');
  assert.match(m.run('df'), new RegExp(`^${m.free() * 512} bytes libres`));
  assert.ok(m.free() < free);

  // El tope sigue siendo 64, y llegar a él no pisa nada.
  for (let i = m.names().length + m.names('docs').length; i < 64; i++) assert.equal(m.run(`escribir r${i} x`), '', `r${i}`);
  assert.equal(m.names().length + m.names('docs').length, 64);
  assert.match(m.run('escribir otro x'), /no se pudo crear/);
  assert.match(m.run('mkdir otra'), /no se pudo crear/);
  assert.equal(m.file('otro'), null);
  m.run('rm r63');
  assert.equal(m.run('escribir otro x'), '');

  // Cada cambio volvió a escribir tabla y directorio: los datos que en este
  // formato empiezan en el sector 21 tienen que seguir intactos.
  const disk = m.settled();
  assert.equal(pfs.layout(disk).version, 1);
  for (const [name, code] of Object.entries(m.system.programs)) assert.deepEqual(pfs.read(disk, name), code, name);

  const again = await machine({ disk: disk.slice() });
  assert.equal(pfs.layout(again.disk).version, 1);
  assert.match(again.file('nota'), /^hola\nHola desde/);
  assert.equal(again.file('docs/dato'), 'uno dos\n');
  assert.match(again.run('hola'), /Hola desde/);
});

// Un disco del formato anterior con cosas de usuario: carpetas de tres
// niveles, archivos de varios sectores y nombres raros.
function oldDisk(programs) {
  const d = pfs.format(PFS.MAX_SECTORS, 1);
  pfs.write(d, 'primero', pattern(1300, 1)); // sectores 21, 22 y 23
  pfs.write(d, 'segundo', pattern(700, 2)); // 24 y 25
  for (const [name, code] of Object.entries(programs)) pfs.write(d, name, code);
  pfs.mkdir(d, 'docs');
  pfs.mkdir(d, 'docs/sub');
  pfs.mkdir(d, 'docs/sub/fondo');
  pfs.write(d, 'docs/nota', bytes('una nota\n'));
  pfs.write(d, 'docs/sub/fondo/largo', pattern(5000, 3));
  pfs.write(d, 'docs/sub/vacio', new Uint8Array(0));
  pfs.write(d, 'a.b-c_d!', bytes('nombre raro'));
  return d;
}

test('la conversión muda los sectores que pisa el directorio y no pierde nada', async () => {
  const system = await buildSystem(read, {});
  const v1 = oldDisk(system.programs);
  const copy = v1.slice();
  const v2 = pfs.upgrade(v1);

  assert.deepEqual(v1, copy, 'el disco original no se toca');
  assert.equal(pfs.layout(v2).version, 3);
  assert.ok(pfs.isValid(v2));
  assert.deepEqual(tree(v2), tree(v1));
  assert.equal(pfs.freeSectors(v2), pfs.freeSectors(v1) - 5);
  for (let s = 21; s < 26; s++) {
    assert.equal(dv(v2).getInt32(FAT(s), true), -1, `el sector ${s} queda reservado`);
    assert.ok(v2.subarray(s * 512, (s + 1) * 512).every((b) => b === 0));
  }
  // Las entradas no cambian de lugar: las carpetas se nombran por su número.
  assert.deepEqual(v2.subarray(DIR_AT + 28, DIR_AT + 32), v1.subarray(DIR_AT + 28, DIR_AT + 32));
  for (let i = 0; i < 64; i++) {
    const at = DIR_AT + i * 32;
    assert.deepEqual(v2.subarray(at, at + 24), v1.subarray(at, at + 24));
    assert.deepEqual(v2.subarray(at + 28, at + 32), v1.subarray(at + 28, at + 32));
  }
  // Convertir de nuevo no cambia nada.
  assert.deepEqual(pfs.upgrade(v2), v2);

  // Y el disco convertido arranca, se lee y se sigue llenando hasta 128.
  const m = await machine({ disk: v2 });
  assert.match(m.run('hola'), /Hola desde/);
  assert.equal(m.file('docs/nota'), 'una nota\n');
  m.run('cd docs/sub/fondo');
  assert.equal(m.where(), '/docs/sub/fondo');
  assert.equal(m.run('ls'), 'largo               5000 bytes\n');
  m.run('cd /');
  assert.deepEqual(pfs.read(m.settled(), 'docs/sub/fondo/largo'), pattern(5000, 3));
  assert.deepEqual(pfs.read(m.disk, 'primero'), pattern(1300, 1));
  const used = Object.keys(tree(m.disk)).length;
  assert.ok(used < 64);
  for (let i = used; i < 70; i++) assert.equal(m.run(`escribir n${i} x`), '', `n${i}`);
  assert.equal(Object.keys(tree(m.settled())).length, 70);
});

test('la conversión de un disco escrito por el kernel, con archivos vacíos y agregados', async () => {
  const start = pfs.format(PFS.MAX_SECTORS, 1);
  pfs.write(start, 'hueco', pattern(4 * 512, 1)); // sectores 21 a 24
  const m = await machine({ disk: start });
  m.run('rm hueco');
  // Lo que se cree ahora cae en los sectores que el directorio nuevo necesita.
  assert.equal(m.run('escribir vacio'), '');
  m.run('ayuda > largo');
  m.run('hola > crece');
  for (let i = 0; i < 30; i++) m.run('hola >> crece');
  m.run('ayuda >> largo');
  m.run('mkdir docs');
  m.run('ls > docs/lista');
  m.run('rm vacio');
  m.run('ps > vacio2');
  m.run('escribir nada');
  const v1 = m.settled().slice();
  assert.equal(pfs.layout(v1).version, 1);
  assert.ok(pfs.read(v1, 'crece').length > 1024);
  let enZona = 0;
  for (let s = 21; s < 25; s++) if (dv(v1).getInt32(FAT(s), true) !== 0) enZona++;
  assert.ok(enZona > 0, 'el kernel dejó datos en los sectores 21 a 24');

  const v2 = pfs.upgrade(v1);
  assert.deepEqual(tree(v2), tree(v1));
  assert.equal(pfs.freeSectors(v2), pfs.freeSectors(v1) - 5);
  const again = await machine({ disk: v2 });
  assert.equal(again.file('crece'), text(pfs.read(v1, 'crece')));
  again.run('hola >> crece');
  assert.equal(again.file('crece').length, pfs.read(v1, 'crece').length + pfs.read(v1, 'crece').length / 31);
  assert.equal(again.run('ls docs'), `lista               ${pfs.read(v1, 'docs/lista').length} bytes\n`);
});

test('la conversión con cadenas que cruzan la zona y con el disco justo', () => {
  // 40 sectores: en el formato anterior, datos del 21 al 39.
  const small = () => pfs.format(40, 1);

  // Un archivo que entra y sale de los sectores 21 a 25 (los cuatro del
  // directorio nuevo y el de las fechas).
  let d = small();
  pfs.write(d, 'x', pattern(1024, 1)); // 21 y 22
  pfs.write(d, 'y', pattern(100, 2)); // 23
  pfs.remove(d, 'x');
  pfs.write(d, 'z', pattern(3000, 3)); // 21, 22, 24, 25, 26 y 27
  let up = pfs.upgrade(d);
  assert.deepEqual(tree(up), tree(d));
  assert.equal(pfs.freeSectors(up), pfs.freeSectors(d) - 5);

  // Los cinco sectores ocupados y justo cinco libres: entra.
  d = small();
  pfs.write(d, 'zona', pattern(5 * 512, 4)); // 21 a 25
  pfs.write(d, 'resto', pattern(9 * 512, 5)); // 26 a 34: quedan 35 a 39
  assert.equal(pfs.freeSectors(d), 5);
  up = pfs.upgrade(d);
  assert.deepEqual(tree(up), tree(d));
  assert.equal(pfs.freeSectors(up), 0);

  // Con cuatro libres no entra, y el disco queda como estaba.
  for (let libres = 0; libres < 5; libres++) {
    d = small();
    pfs.write(d, 'zona', pattern(5 * 512, 4));
    pfs.write(d, 'resto', pattern((14 - libres) * 512, 5));
    assert.equal(pfs.freeSectors(d), libres);
    const copy = d.slice();
    assert.throws(() => pfs.upgrade(d), /no hay lugar/);
    assert.deepEqual(d, copy);
  }

  // Disco lleno, pero con la zona libre: no hay nada que mudar.
  d = small();
  pfs.write(d, 'zona', pattern(5 * 512, 4));
  pfs.write(d, 'resto', pattern(14 * 512, 5));
  pfs.remove(d, 'zona');
  up = pfs.upgrade(d);
  assert.deepEqual(tree(up), tree(d));
  assert.equal(pfs.freeSectors(up), 0);

  // Un disco que no pasa del sector 26 no se puede convertir.
  assert.throws(() => pfs.upgrade(pfs.format(25, 1)), /demasiado chico/);
  assert.throws(() => pfs.upgrade(pfs.format(26, 2)), /demasiado chico/);
  assert.throws(() => pfs.upgrade(new Uint8Array(40 * 512)), /no tiene un PFS/);
});

test('un disco dañado no se convierte: queda en el formato anterior', () => {
  const base = () => {
    const d = pfs.format(60, 1);
    pfs.write(d, 'a', pattern(1024, 1)); // 21 y 22
    pfs.write(d, 'b', pattern(1024, 2)); // 23 y 24
    pfs.write(d, 'c', pattern(1024, 3)); // 25 y 26
    return d;
  };
  const entry = (d, name) => {
    for (let i = 0; i < 64; i++) if (d[DIR_AT + i * 32] === name.charCodeAt(0) && d[DIR_AT + i * 32 + 28] === 1) return DIR_AT + i * 32;
    throw new Error(name);
  };
  const damaged = [
    // Un sector ocupado que no es de nadie.
    (d) => { pfs.remove(d, 'a'); dv(d).setInt32(FAT(22), -1, true); },
    // Dos archivos que empiezan en el mismo sector.
    (d) => dv(d).setInt32(entry(d, 'c') + 24, 23, true),
    // Dos cadenas que llegan al mismo sector.
    (d) => dv(d).setInt32(FAT(25), 24, true),
    // Una cadena que se sale del disco.
    (d) => dv(d).setInt32(FAT(21), 5000, true),
    // Un archivo que dice ser más largo que su cadena.
    (d) => dv(d).setInt32(entry(d, 'b') + 20, 4000, true),
  ];
  damaged.forEach((hurt, i) => {
    const d = base();
    hurt(d);
    const copy = d.slice();
    assert.throws(() => pfs.upgrade(d), undefined, `caso ${i}`);
    assert.deepEqual(d, copy, `caso ${i}`);
  });
  assert.doesNotThrow(() => pfs.upgrade(base()));
});

test('al abrir un disco guardado se lo convierte y se guarda aparte como estaba', async () => {
  const system = await buildSystem(read, {});
  const stored = oldDisk(system.programs);
  const copy = stored.slice();
  const opened = openStored(stored, system.programs);
  assert.equal(opened.updated, true);
  assert.equal(opened.backup, stored);
  assert.equal(opened.backupKey, 'antes-de-128');
  assert.deepEqual(stored, copy);
  assert.equal(pfs.layout(opened.disk).version, 3);
  assert.deepEqual(tree(opened.disk), tree(stored));

  // Sin convertir (cuando no se pudo guardar la copia) sigue en el formato anterior.
  const kept = openStored(stored, system.programs, false);
  assert.equal(kept.backup, null);
  assert.equal(kept.backupKey, null);
  assert.equal(pfs.layout(kept.disk).version, 1);
  assert.deepEqual(tree(kept.disk), tree(stored));

  // Uno que ya es del formato nuevo no deja copia.
  const again = openStored(opened.disk, system.programs);
  assert.equal(again.backup, null);
  assert.deepEqual(again.disk, opened.disk);

  // Un disco lleno no se convierte, pero arranca igual.
  const full = oldDisk(system.programs);
  pfs.write(full, 'relleno', pattern(pfs.freeSectors(full) * 512, 9));
  const fullCopy = full.slice();
  const tight = openStored(full, system.programs);
  assert.equal(tight.backup, null);
  assert.equal(tight.updated, true);
  assert.equal(pfs.layout(tight.disk).version, 1);
  assert.deepEqual(full, fullCopy);
  const m = await machine({ disk: tight.disk });
  assert.match(m.run('hola'), /Hola desde/);
  assert.deepEqual(pfs.read(m.settled(), 'relleno'), pattern(pfs.read(full, 'relleno').length, 9));
  // Al hacer lugar, la próxima vez se convierte.
  m.run('rm relleno');
  const later = openStored(m.settled().slice(), system.programs);
  assert.equal(pfs.layout(later.disk).version, 3);
  assert.ok(later.backup);

  // Un disco dañado tampoco se convierte ni se actualiza: se entrega como está.
  const broken = oldDisk(system.programs);
  dv(broken).setInt32(FAT(21), 5000, true);
  const asIs = openStored(broken, system.programs);
  assert.equal(pfs.layout(asIs.disk).version, 1);
  assert.equal(asIs.backup, null);
});

test('una carpeta en la última entrada del directorio de 128', async () => {
  const m = await machine({
    prepare: (d) => {
      for (let i = pfs.list(d).length; i < 127; i++) pfs.write(d, `f${i}`, bytes('x'));
      pfs.mkdir(d, 'ultima');
      assert.equal(d[DIR_AT + 127 * 32 + 29], 1, 'la carpeta quedó en la entrada 127');
    },
  });
  assert.equal(m.names().length, 128);
  assert.match(m.run('escribir ultima/nota x'), /no se pudo crear/);
  m.run('rm f100');
  assert.equal(m.run('escribir ultima/nota adentro'), '');
  m.run('cd ultima');
  assert.equal(m.where(), '/ultima');
  assert.equal(m.run('ls'), 'nota                8 bytes\n');
  assert.equal(m.run('ls ..').split('\n').length - 1, 127);
  m.run('cd /');
  assert.equal(m.file('ultima/nota'), 'adentro\n');
  assert.equal(m.run('mv ultima/nota ultima/otra'), '');
  assert.deepEqual(m.names('ultima'), ['otra']);
  m.run('rm ultima/otra');
  assert.equal(m.run('rm ultima'), '');
  assert.equal(m.names().length, 126);

  const again = await machine({ disk: m.settled().slice() });
  assert.equal(again.names().length, 126);
  assert.match(again.run('hola'), /Hola desde/);
});
