// Fechas de los archivos (formato 3 del disco): un sector con la fecha de
// cada entrada del directorio, el reloj de fecha de la máquina, SYS_NOW,
// SYS_FDATE y SYS_DATESTR, `fecha` y `ls`, y la conversión de los discos
// que no las tenían.

import test from 'node:test';
import assert from 'node:assert/strict';
import { backupKeyOf, buildSystem, openStored } from '../src/build.js';
import * as pfs from '../src/pfs.js';
import { boot, bootHyper, read } from './helpers.js';

const LONG = 900_000_000;
const { PFS } = pfs;
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const text = (data) => data && String.fromCharCode(...data);
const pattern = (n, seed = 0) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed * 13) & 0xff);
const dv = (d) => new DataView(d.buffer, d.byteOffset, d.byteLength);
const FAT = (s) => 512 + 4 * s;
const DIR_AT = PFS.DIR_START * 512;
const DATES_AT = PFS.DATES_START * 512;
const at = (...parts) => Date.UTC(...parts) / 1000;
const shown = (t) => new Date(t * 1000).toISOString().slice(0, 16).replace('T', ' ');
const N = 'func n(v) { escribir_num(v); escribir(" "); }';

const T1 = at(2026, 11, 10, 14, 5, 30);
const T2 = at(2026, 11, 11, 9, 0, 0);
const T3 = at(2027, 0, 1, 0, 0, 59);
const T4 = at(2027, 1, 28, 23, 59, 0);

async function machine(options = {}) {
  const m = await boot(options);
  m.settle = () => { while (!m.cpu.diskSettled) m.cpu.run(100); };
  m.file = (name) => { m.settle(); return text(pfs.read(m.disk, name)); };
  m.when = (name) => { m.settle(); return pfs.dateOf(m.disk, name); };
  m.run = (line) => m.command(line, LONG).slice(line.length + 1).replace(/(\/\S* )?pampa> $/, '');
  m.line = (name) => m.run('ls').split('\n').find((l) => l.startsWith(`${name} `) || l.startsWith(`${name}/`));
  return m;
}

function tree(disk, dir = '') {
  const out = {};
  for (const f of pfs.list(disk, dir)) {
    const path = dir ? `${dir}/${f.name}` : f.name;
    if (f.dir) { out[`${path}/`] = 'carpeta'; Object.assign(out, tree(disk, path)); } else out[path] = `${f.locked ? 'L' : ''}${Array.from(pfs.read(disk, path)).join(',')}`;
  }
  return out;
}

// Ninguna entrada libre del directorio conserva una fecha.
function noStaleDates(disk) {
  for (let i = 0; i < PFS.DIR_ENTRIES; i++) {
    if (disk[DIR_AT + i * 32 + 28] !== 1) assert.equal(dv(disk).getInt32(DATES_AT + 4 * i, true), 0, `entrada ${i}`);
  }
}

test('la fecha se anota al crear, agregar, escribir en el medio y achicar, y queda en el disco', async () => {
  const m = await machine({ date: T1 });
  assert.equal(m.run('fecha'), `${shown(T1)}\n`);
  assert.equal(m.run('escribir nota hola mundo'), '');
  assert.equal(m.when('nota'), T1);
  assert.equal(m.line('nota'), `nota                11 bytes, ${shown(T1)}`);
  assert.equal(m.run('fecha nota'), `${shown(T1)}\n`);
  // Lo que ya estaba (los programas del sistema) no tiene fecha y se ve como siempre.
  assert.match(m.line('hola'), /^hola +\d+ bytes$/);
  assert.equal(m.when('hola'), 0);
  assert.equal(m.run('fecha hola'), 'fecha: no tiene fecha guardada\n');
  assert.equal(m.run('fecha no-esta'), 'fecha: no existe\n');

  m.date = T2;
  assert.equal(m.run('hola >> nota'), '');
  assert.equal(m.when('nota'), T2);

  // Escribir en el medio no agranda el archivo: en el disco solo cambia la fecha.
  m.date = T3;
  const size = m.file('nota').length;
  assert.equal(m.run('parche nota 0 HOLA'), '');
  assert.equal(m.file('nota').length, size);
  assert.equal(m.file('nota').slice(0, 10), 'HOLA mundo');
  assert.equal(m.when('nota'), T3);
  const again = await machine({ disk: m.disk.slice(), date: T4 });
  assert.equal(again.run('fecha nota'), `${shown(T3)}\n`);
  assert.equal(again.when('nota'), T3);

  m.date = T4;
  assert.equal(m.run('cortar nota 4'), '');
  assert.equal(m.when('nota'), T4);
  assert.equal(m.line('nota'), `nota                4 bytes, ${shown(T4)}`);

  // Escribir desde cero un archivo que ya estaba también la cambia.
  m.date = T1;
  assert.equal(m.run('escribir nota de nuevo'), '');
  assert.equal(m.when('nota'), T1);

  // Leer, copiar desde él, protegerlo o cambiarle el nombre no la tocan.
  m.date = T2;
  assert.equal(m.run('cat nota'), 'de nuevo\n');
  assert.equal(m.run('cp nota copia'), '');
  assert.equal(m.run('proteger nota'), '');
  assert.equal(m.line('nota'), `nota                9 bytes, solo lectura, ${shown(T1)}`);
  assert.equal(m.run('proteger -n nota'), '');
  assert.equal(m.run('mv nota otra'), '');
  assert.equal(m.when('otra'), T1);
  assert.equal(m.when('copia'), T2);

  // Las carpetas tienen la fecha en que se crearon.
  m.date = T3;
  assert.equal(m.run('mkdir docs'), '');
  assert.equal(m.line('docs'), `docs/               carpeta, ${shown(T3)}`);
  assert.equal(m.run('fecha docs'), `${shown(T3)}\n`);
  m.date = T4;
  assert.equal(m.run('mv otra docs/otra'), '');
  assert.equal(m.when('docs'), T3);
  assert.equal(m.when('docs/otra'), T1);
  assert.equal(m.run('fecha docs/otra'), `${shown(T1)}\n`);
  assert.deepEqual(pfs.list(m.disk, 'docs'), [{ name: 'otra', size: 9, date: T1 }]);
});

test('lo que se borra no deja su fecha, y sin reloj de fecha todo se ve como antes', async () => {
  const m = await machine({ date: T1 });
  m.run('escribir a uno');
  m.run('escribir b dos');
  m.run('mkdir c');
  m.run('escribir c/d tres');
  m.run('mkdir c/e');
  m.run('escribir c/e/f cuatro');
  m.run('escribir viejo x');
  m.run('escribir nuevo y');
  assert.equal(m.run('rm a'), '');
  assert.equal(m.run('rm -r c'), '');
  assert.equal(m.run('mv nuevo viejo'), ''); // el reemplazado se va con su fecha
  m.settle();
  noStaleDates(m.disk);
  assert.equal(m.when('b'), T1);
  assert.equal(m.when('viejo'), T1);

  // Una máquina sin calendario: lo que se crea queda sin fecha, aunque use
  // una entrada que antes tuvo una.
  m.date = 0;
  assert.equal(m.run('fecha'), 'esta maquina no tiene reloj de fecha\n');
  assert.equal(m.run('escribir a otra vez'), '');
  assert.equal(m.run('mkdir c'), '');
  assert.equal(m.when('a'), 0);
  assert.equal(m.when('c'), 0);
  assert.equal(m.line('a'), 'a                   9 bytes');
  assert.equal(m.line('c'), 'c/                  carpeta');
  assert.equal(m.run('fecha a'), 'fecha: no tiene fecha guardada\n');
  // Y escribir uno que la tenía se la saca: ya no se sabe cuándo cambió.
  assert.equal(m.run('hola >> b'), '');
  assert.equal(m.when('b'), 0);
  m.settle();
  noStaleDates(m.disk);

  // Un reloj que da un número negativo cuenta como que no hay.
  m.date = -500;
  assert.equal(m.run('fecha'), 'esta maquina no tiene reloj de fecha\n');
  assert.equal(m.run('escribir neg x'), '');
  assert.equal(m.when('neg'), 0);
});

test('el texto de la fecha coincide con el calendario, bisiestos y fines de año incluidos', async () => {
  const lista = `${N}
    func principal(args) {
      var t[5];
      var malo[1];
      n(fecha_texto(0, t));
      n(fecha_texto(0 - 1, t));
      n(fecha_texto(0 - 2147483647, t));
      n(fecha_texto(86400, 0 - 4));
      n(fecha_texto(86400, 4000000));
      ponerbyte(malo, 0, 'z');
      n(byte(malo, 0));
      n(fecha_texto(2147483647, t));
      escribir(t);
      n(fecha_de("no-esta"));
      n(fecha_de(""));
      n(fecha_de("/"));
      n(fecha() == fecha_de("yo"));
    }`;
  const m = await machine({ date: T1, pampa: { lista } });
  const cases = [
    at(1970, 0, 1, 0, 0, 1), at(1999, 11, 31, 23, 59, 59), at(2000, 0, 1), at(2000, 1, 28, 12), at(2000, 1, 29), at(2000, 2, 1),
    at(2001, 1, 28, 23, 59), at(2001, 2, 1), at(2023, 11, 31, 23, 59), at(2024, 0, 1), at(2024, 1, 29, 23, 59, 59), at(2024, 2, 1),
    at(2024, 11, 31, 23, 59), at(2025, 0, 1), at(2026, 6, 4, 7, 8, 9), at(2037, 11, 31, 23, 59), 2147483647,
  ];
  for (let month = 0; month < 12; month++) cases.push(at(2026, month, 1), at(2027, month + 1, 0, 23, 59)); // primer y último día de cada mes
  for (const t of cases) {
    m.date = t;
    assert.equal(m.run('fecha'), `${shown(t)}\n`, String(t));
  }
  assert.equal(shown(2147483647), '2038-01-19 03:14');

  m.date = T2;
  m.run('escribir yo x');
  assert.equal(m.run('lista'), '-1 -1 -1 -1 -1 122 0 2038-01-19 03:14-1 -1 -1 1 ');
});

test('desde el anfitrión: las fechas se ponen al escribir, se van al borrar y un valor dañado no cuenta', async () => {
  const d = pfs.format();
  pfs.write(d, 'a', bytes('uno'), { date: T1 });
  pfs.write(d, 'b', bytes('dos'));
  pfs.mkdir(d, 'c', { date: T2 });
  pfs.mkdir(d, 'sin');
  assert.deepEqual(pfs.list(d), [
    { name: 'a', size: 3, date: T1 }, { name: 'b', size: 3 }, { name: 'c', size: 0, dir: true, date: T2 }, { name: 'sin', size: 0, dir: true },
  ]);
  assert.equal(pfs.dateOf(d, 'a'), T1);
  assert.equal(pfs.dateOf(d, 'b'), 0);
  assert.equal(pfs.dateOf(d, 'no-esta'), null);
  pfs.write(d, 'a', bytes('otra vez')); // sin fecha: no hereda la anterior
  assert.equal(pfs.dateOf(d, 'a'), 0);
  pfs.write(d, 'a', bytes('otra vez'), { date: T3 });
  pfs.remove(d, 'a');
  pfs.remove(d, 'c');
  noStaleDates(d);

  // Un disco sin sector de fechas las ignora, y sus datos no se pisan.
  const v2 = pfs.format(PFS.MAX_SECTORS, 2);
  pfs.write(v2, 'x', pattern(700, 1), { date: T1 }); // sectores 25 y 26
  pfs.mkdir(v2, 'y', { date: T1 });
  assert.equal(pfs.dateOf(v2, 'x'), 0);
  assert.deepEqual(pfs.list(v2), [{ name: 'x', size: 700 }, { name: 'y', size: 0, dir: true }]);
  assert.deepEqual(pfs.read(v2, 'x'), pattern(700, 1));

  // Una fecha negativa en el disco (dañado) es "sin fecha" para todos.
  const m = await machine({
    date: T1,
    prepare: (disk) => {
      pfs.write(disk, 'rota', bytes('hola\n'), { date: T2 });
      const i = pfs.list(disk).findIndex((f) => f.name === 'rota');
      let slot = -1;
      for (let k = 0, seen = -1; k < PFS.DIR_ENTRIES; k++) if (disk[DIR_AT + k * 32 + 28] === 1 && ++seen === i) slot = k;
      assert.equal(dv(disk).getInt32(DATES_AT + 4 * slot, true), T2);
      dv(disk).setInt32(DATES_AT + 4 * slot, -77, true);
    },
  });
  assert.equal(m.when('rota'), 0);
  assert.equal(m.line('rota'), 'rota                5 bytes');
  assert.equal(m.run('fecha rota'), 'fecha: no tiene fecha guardada\n');
  assert.equal(m.run('cat rota'), 'hola\n');
});

test('un disco de formato 2 se sigue usando sin fechas, y al convertirlo no pierde nada', async () => {
  const system = await buildSystem(read, {});
  // El sector 25, que pasa a ser el de las fechas, como primero, del medio y
  // último de un archivo.
  const wirings = {
    primero: [25, 26, 27],
    medio: [26, 25, 27],
    ultimo: [26, 27, 25],
  };
  for (const [caso, order] of Object.entries(wirings)) {
    const v2 = pfs.format(PFS.MAX_SECTORS, 2);
    pfs.write(v2, 'cruza', pattern(1300, 4)); // 25, 26 y 27
    for (let i = 0; i < 3; i++) {
      v2.set(pattern(1300, 4).subarray(i * 512, (i + 1) * 512), order[i] * 512);
      dv(v2).setInt32(FAT(order[i]), i < 2 ? order[i + 1] : -1, true);
    }
    for (let k = 0; k < 128; k++) if (v2[DIR_AT + k * 32 + 28] === 1) dv(v2).setInt32(DIR_AT + k * 32 + 24, order[0], true);
    assert.deepEqual(pfs.read(v2, 'cruza'), pattern(1300, 4), caso);
    for (const [name, code] of Object.entries(system.programs)) pfs.write(v2, name, code);
    pfs.write(v2, 'nota', bytes('hola mundo\n'));
    pfs.protect(v2, 'nota');
    pfs.mkdir(v2, 'docs');
    pfs.mkdir(v2, 'docs/sub');
    pfs.write(v2, 'docs/sub/largo', pattern(5000, 3));
    pfs.write(v2, 'docs/vacio', new Uint8Array(0));
    const copy = v2.slice();

    const v3 = pfs.upgrade(v2);
    assert.deepEqual(v2, copy, caso);
    assert.deepEqual(pfs.layout(v3), { version: 3, dirSectors: 8, entries: 128, dates: 25, dataStart: 26 }, caso);
    assert.ok(pfs.isValid(v3), caso);
    assert.deepEqual(tree(v3), tree(v2), caso);
    assert.equal(pfs.isLocked(v3, 'nota'), true, caso);
    assert.equal(pfs.freeSectors(v3), pfs.freeSectors(v2) - 1, caso);
    assert.equal(dv(v3).getInt32(FAT(25), true), -1, caso);
    assert.ok(v3.subarray(DATES_AT, DATES_AT + 512).every((b) => b === 0), caso);
    // Las entradas no cambian de lugar: nombre, tamaño, tipo, carpeta y marca.
    const fixed = (d) => d.subarray(DIR_AT, DIR_AT + 8 * 512).filter((_, i) => i % 32 < 24 || i % 32 >= 28);
    assert.deepEqual(fixed(v3), fixed(v2), caso);
    assert.deepEqual(pfs.upgrade(v3), v3, caso);
    assert.ok(pfs.list(v3).every((f) => !f.date), caso);

    // El convertido arranca, conserva la marca y empieza a anotar fechas.
    const m = await machine({ disk: v3, date: T1 });
    assert.deepEqual(pfs.read(m.disk, 'cruza'), pattern(1300, 4), caso);
    assert.equal(m.line('nota'), 'nota                11 bytes, solo lectura', caso);
    assert.match(m.run('rm nota'), /no se pudo borrar/, caso);
    assert.equal(m.run('escribir hoy x'), '', caso);
    assert.equal(m.when('hoy'), T1, caso);
    assert.equal(m.run('hola >> cruza'), '', caso);
    assert.equal(m.when('cruza'), T1, caso);
    assert.deepEqual(pfs.read(m.disk, 'cruza').subarray(0, 1300), pattern(1300, 4), caso);
    assert.deepEqual(pfs.read(m.disk, 'docs/sub/largo'), pattern(5000, 3), caso);
  }

  // Sin convertir, el kernel lo usa igual: no anota fechas ni pisa el sector 25.
  const v2 = pfs.format(PFS.MAX_SECTORS, 2);
  pfs.write(v2, 'cruza', pattern(1300, 4));
  const m = await machine({ disk: v2, date: T1 });
  assert.equal(pfs.layout(m.disk).version, 2);
  assert.equal(m.run('fecha'), `${shown(T1)}\n`);
  assert.equal(m.run('escribir nota hola'), '');
  assert.equal(m.run('parche nota 0 HOLA'), '');
  assert.equal(m.run('cortar nota 3'), '');
  assert.equal(m.run('mkdir docs'), '');
  assert.equal(m.run('rm -r docs'), '');
  assert.equal(m.line('nota'), 'nota                3 bytes');
  assert.equal(m.run('fecha nota'), 'fecha: no tiene fecha guardada\n');
  m.settle();
  assert.equal(pfs.layout(m.disk).version, 2);
  assert.deepEqual(pfs.read(m.disk, 'cruza'), pattern(1300, 4));
  assert.equal(m.file('nota'), 'HOL');
});

test('al abrir un disco guardado sin fechas se lo convierte, con su copia aparte; uno lleno queda como está', async () => {
  const system = await buildSystem(read, {});
  const make = (version) => {
    const d = pfs.format(PFS.MAX_SECTORS, version);
    for (const [name, code] of Object.entries(system.programs)) pfs.write(d, name, code);
    pfs.write(d, 'nota', bytes('hola mundo\n'));
    pfs.mkdir(d, 'docs');
    pfs.write(d, 'docs/largo', pattern(3000, 2));
    return d;
  };
  const stored = make(2);
  const copy = stored.slice();
  const opened = openStored(stored, system.programs);
  assert.equal(opened.updated, true);
  assert.equal(opened.backup, stored);
  assert.equal(opened.backupKey, 'antes-de-fechas');
  assert.deepEqual(stored, copy);
  assert.equal(pfs.layout(opened.disk).version, 3);
  assert.deepEqual(tree(opened.disk), tree(stored));

  // Cada formato de origen guarda su copia con otro nombre.
  assert.equal(backupKeyOf(make(1)), 'antes-de-128');
  assert.equal(backupKeyOf(stored), 'antes-de-fechas');
  assert.equal(openStored(make(1), system.programs).backupKey, 'antes-de-128');

  // Sin convertir (no se pudo guardar la copia) y el que ya es del formato nuevo.
  const kept = openStored(stored, system.programs, false);
  assert.equal(kept.backup, null);
  assert.equal(kept.backupKey, null);
  assert.equal(pfs.layout(kept.disk).version, 2);
  const again = openStored(opened.disk, system.programs);
  assert.equal(again.backup, null);
  assert.equal(again.backupKey, null);
  assert.deepEqual(again.disk, opened.disk);

  // Lleno: no hay dónde mudar el sector 25. Se usa como está, sin fechas.
  const full = make(2);
  pfs.write(full, 'relleno', pattern(pfs.freeSectors(full) * 512, 9));
  const tight = openStored(full, system.programs);
  assert.equal(tight.backup, null);
  assert.equal(tight.updated, true);
  assert.equal(pfs.layout(tight.disk).version, 2);
  const m = await machine({ disk: tight.disk, date: T1 });
  assert.match(m.run('hola'), /Hola desde/);
  assert.equal(m.line('nota'), 'nota                11 bytes');
  assert.equal(m.run('rm relleno'), '');
  const later = openStored(m.disk.slice(), system.programs);
  assert.equal(pfs.layout(later.disk).version, 3);
  assert.equal(later.backupKey, 'antes-de-fechas');
  assert.equal(text(pfs.read(later.disk, 'nota')), 'hola mundo\n');
});

test('un invitado del hipervisor ve el reloj de fecha y anota sus archivos', async () => {
  const m = await bootHyper({ date: T2 });
  assert.match(m.command('fecha'), new RegExp(`\\n${shown(T2)}\\n`));
  m.command('escribir nota del invitado');
  m.date = T3;
  m.command('hola >> nota');
  assert.match(m.command('fecha nota'), new RegExp(`\\n${shown(T3)}\\n`));
  assert.match(m.command('ls'), new RegExp(`\\nnota +\\d+ bytes, ${shown(T3)}\\n`));
});
