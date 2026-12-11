// PFS: el sistema de archivos de PampaOS, visto desde el anfitrión.
//
// El kernel tiene su propia implementación en ensamblador (os/kernel.asm).
// Esta sirve para crear el disco inicial, instalar los programas del sistema
// y revisar desde las pruebas lo que el kernel escribió.
//
// Formato (sectores de 512 bytes, enteros de 32 bits little-endian):
//   sector 0        superbloque: magic, versión, total de sectores
//   sectores 1-16   tabla de asignación: una entrada de 4 bytes por sector
//                   0 = libre, -1 = último de un archivo o reservado,
//                   otro valor = sector siguiente del mismo archivo
//   sectores 17-24  directorio: 128 entradas de 32 bytes
//                   nombre[20] terminado en 0, tamaño, primer sector y tres
//                   bytes: en uso (1), tipo (0 archivo, 1 carpeta) y la
//                   carpeta donde está (0 la raíz, o número de entrada + 1)
//   sector 25       fechas: una palabra por entrada del directorio, con los
//                   segundos desde 1970 (en hora local) de la última vez que
//                   cambió; 0 = sin fecha
//   sectores 26...  datos
//
// Eso es la versión 3. La 2 no tenía el sector de fechas (datos desde el 25)
// y la 1 tenía además el directorio en los sectores 17-20 (64 entradas) y los
// datos desde el 21. Las dos se siguen leyendo y escribiendo tal cual, sin
// fechas, y `upgrade` las pasa a la 3 sin perder nada.
//
// Las carpetas son entradas de la misma tabla: organizan, pero no agregan
// lugar (siguen siendo 128 entradas en total). Un disco de antes de las
// carpetas tiene esos dos bytes en 0: todo en la raíz, y sigue sirviendo.
//
// Donde va un nombre puede ir una ruta desde la raíz ("docs/nota").

import { SECTOR_SIZE } from './isa.js';

export const PFS = {
  MAGIC: 0x31534650, // "PFS1"
  VERSION: 3,
  FAT_START: 1,
  FAT_SECTORS: 16,
  DIR_START: 17,
  DIR_SECTORS: 8, // estos tres son los de la versión 3;
  DATES_START: 25, // los de un disco dado salen de `layout`
  DATA_START: 26,
  DIR_ENTRIES: 128,
  ENTRY_SIZE: 32,
  NAME_SIZE: 20, // 19 caracteres más el 0 final
  MAX_SECTORS: 2048,
  MAX_DEPTH: 3, // carpetas una adentro de otra
};

const FAT_AT = PFS.FAT_START * SECTOR_SIZE;
const DIR_AT = PFS.DIR_START * SECTOR_SIZE;
const END = -1;

const view = (disk) => new DataView(disk.buffer, disk.byteOffset, disk.byteLength);

const VERSIONS = [1, 2, 3];
const dirSectorsOf = (version) => (version === 1 ? 4 : PFS.DIR_SECTORS);
const dateSectorsOf = (version) => (version >= 3 ? 1 : 0);

// Cómo está repartido un disco, según su versión.
export function layout(disk) {
  const version = view(disk).getInt32(4, true);
  const dirSectors = dirSectorsOf(version);
  return {
    version,
    dirSectors,
    entries: dirSectors * (SECTOR_SIZE / PFS.ENTRY_SIZE),
    dates: dateSectorsOf(version) ? PFS.DIR_START + dirSectors : 0, // el sector de fechas, o 0
    dataStart: PFS.DIR_START + dirSectors + dateSectorsOf(version),
  };
}

// Crea un disco vacío ya formateado. Las versiones 1 y 2 quedan para las pruebas.
export function format(sectors = PFS.MAX_SECTORS, version = PFS.VERSION) {
  if (!VERSIONS.includes(version)) throw new Error('versión de disco no admitida');
  const dataStart = PFS.DIR_START + dirSectorsOf(version) + dateSectorsOf(version);
  if (sectors <= dataStart || sectors > PFS.MAX_SECTORS) throw new Error('tamaño de disco no admitido');
  const disk = new Uint8Array(sectors * SECTOR_SIZE);
  const v = view(disk);
  v.setInt32(0, PFS.MAGIC, true);
  v.setInt32(4, version, true);
  v.setInt32(8, sectors, true);
  for (let s = 0; s < dataStart; s++) v.setInt32(FAT_AT + 4 * s, END, true);
  return disk;
}

// Dice si el disco tiene un PFS de una versión que entiende este código.
export function isValid(disk) {
  if (!disk || disk.length < 12 || disk.length % SECTOR_SIZE) return false;
  const v = view(disk);
  const sectors = v.getInt32(8, true);
  const version = v.getInt32(4, true);
  return v.getInt32(0, true) === PFS.MAGIC && VERSIONS.includes(version)
    && sectors === disk.length / SECTOR_SIZE && sectors <= PFS.MAX_SECTORS
    && sectors > layout(disk).dataStart;
}

function entryName(disk, at) {
  let name = '';
  for (let i = 0; i < PFS.NAME_SIZE && disk[at + i]; i++) name += String.fromCharCode(disk[at + i]);
  return name;
}

function entries(disk) {
  const v = view(disk);
  const out = [];
  const { entries: count, dates } = layout(disk);
  for (let i = 0; i < count; i++) {
    const at = DIR_AT + i * PFS.ENTRY_SIZE;
    if (disk[at + 28] !== 1) continue;
    out.push({
      at, id: i + 1, name: entryName(disk, at), size: v.getInt32(at + 20, true), first: v.getInt32(at + 24, true),
      dir: disk[at + 29] === 1, parent: disk[at + 30], locked: disk[at + 31] === 1,
      date: dates ? Math.max(0, v.getInt32(dates * SECTOR_SIZE + 4 * i, true)) : 0,
    });
  }
  return out;
}

const NAME = /^[\x21-\x2e\x30-\x7e]{1,19}$/; // sin espacios ni barras

// Recorre una ruta desde la raíz. Devuelve la carpeta donde está lo último
// que nombra (0 la raíz) y ese nombre, o null si alguna carpeta no existe.
function locate(disk, path) {
  const parts = String(path).split('/').filter(Boolean);
  const name = parts.pop() ?? '';
  const all = entries(disk);
  let parent = 0;
  for (const part of parts) {
    const e = all.find((x) => x.parent === parent && x.name === part && x.dir);
    if (!e) return null;
    parent = e.id;
  }
  return { parent, name, all };
}

function find(disk, path) {
  const at = locate(disk, path);
  return at ? at.all.find((x) => x.parent === at.parent && x.name === at.name) ?? null : null;
}

// Dice si la ruta nombra una carpeta.
export function isDir(disk, path) {
  return find(disk, path)?.dir === true;
}

// Lo que hay en una carpeta (sin argumento, la raíz). `date` solo aparece en
// lo que tiene fecha.
export function list(disk, path = '') {
  let parent = 0;
  if (String(path).split('/').some(Boolean)) {
    const e = find(disk, path);
    if (!e || !e.dir) return [];
    parent = e.id;
  }
  return entries(disk).filter((x) => x.parent === parent)
    .map(({ name, size, dir, locked, date }) => {
      const item = dir ? { name, size, dir } : locked ? { name, size, locked } : { name, size };
      if (date) item.date = date;
      return item;
    });
}

// Anota la fecha de la entrada que está en `at` (0 = sin fecha), si el disco
// las guarda.
function stamp(disk, at, date) {
  const { dates } = layout(disk);
  if (!dates) return;
  view(disk).setInt32(dates * SECTOR_SIZE + 4 * ((at - DIR_AT) / PFS.ENTRY_SIZE), date > 0 ? date : 0, true);
}

// Cuándo cambió por última vez un archivo o una carpeta: segundos desde 1970
// en hora local, 0 si no tiene fecha (o el disco no las guarda) y null si no
// existe.
export function dateOf(disk, path) {
  const e = find(disk, path);
  return e ? e.date : null;
}

// Dónde está la primera entrada libre del directorio, o -1.
function freeEntry(disk) {
  const count = layout(disk).entries;
  for (let i = 0; i < count; i++) if (disk[DIR_AT + i * PFS.ENTRY_SIZE + 28] !== 1) return DIR_AT + i * PFS.ENTRY_SIZE;
  return -1;
}

// Crea una carpeta. Devuelve false si ya hay algo con ese nombre. `date` es
// la fecha que le queda (sin ella, ninguna).
export function mkdir(disk, path, { date = 0 } = {}) {
  const at = locate(disk, path);
  if (!at) throw new Error(`no existe la carpeta de "${path}"`);
  if (!NAME.test(at.name) || at.name === '.' || at.name === '..') throw new Error(`nombre de carpeta no admitido: "${path}"`);
  if (at.all.some((x) => x.parent === at.parent && x.name === at.name)) return false;
  let depth = 1;
  for (let up = at.parent; up; up = at.all.find((x) => x.id === up)?.parent ?? 0) depth++;
  if (depth > PFS.MAX_DEPTH) throw new Error('demasiadas carpetas una adentro de otra');
  const slot = freeEntry(disk);
  if (slot < 0) throw new Error('el directorio está lleno');
  disk.fill(0, slot, slot + PFS.ENTRY_SIZE);
  for (let i = 0; i < at.name.length; i++) disk[slot + i] = at.name.charCodeAt(i);
  disk[slot + 28] = 1;
  disk[slot + 29] = 1;
  disk[slot + 30] = at.parent;
  stamp(disk, slot, date);
  return true;
}

// Sectores de un archivo, en orden. Falla si la cadena está rota.
function chain(disk, first, size) {
  const v = view(disk);
  const total = disk.length / SECTOR_SIZE;
  const need = Math.ceil(size / SECTOR_SIZE);
  const out = [];
  const { dataStart } = layout(disk);
  let s = first;
  while (out.length < need) {
    if (s < dataStart || s >= total) throw new Error('cadena de sectores rota');
    out.push(s);
    s = v.getInt32(FAT_AT + 4 * s, true);
  }
  return out;
}

export function read(disk, name) {
  const e = find(disk, name);
  if (!e || e.dir) return null;
  return content(disk, e);
}

function content(disk, e) {
  const out = new Uint8Array(e.size);
  chain(disk, e.first, e.size).forEach((s, i) => {
    const n = Math.min(SECTOR_SIZE, e.size - i * SECTOR_SIZE);
    out.set(disk.subarray(s * SECTOR_SIZE, s * SECTOR_SIZE + n), i * SECTOR_SIZE);
  });
  return out;
}

// Dice si un archivo está marcado de solo lectura.
export function isLocked(disk, path) {
  return find(disk, path)?.locked === true;
}

// Pone o saca la marca de solo lectura de un archivo. Devuelve false si no
// existe o es una carpeta.
export function protect(disk, path, on = true) {
  const e = find(disk, path);
  if (!e || e.dir) return false;
  disk[e.at + 31] = on ? 1 : 0;
  return true;
}

// Borra un archivo, o una carpeta vacía. Uno de solo lectura no se borra
// (salvo con force, que es para reinstalar el sistema).
export function remove(disk, name, { force = false } = {}) {
  const e = find(disk, name);
  if (!e) return false;
  if (e.locked && !force) return false;
  if (e.dir && entries(disk).some((x) => x.parent === e.id)) return false;
  const v = view(disk);
  for (const s of chain(disk, e.first, e.size)) v.setInt32(FAT_AT + 4 * s, 0, true);
  disk.fill(0, e.at, e.at + PFS.ENTRY_SIZE);
  stamp(disk, e.at, 0);
  return true;
}

export function freeSectors(disk) {
  const v = view(disk);
  let n = 0;
  for (let s = layout(disk).dataStart; s < disk.length / SECTOR_SIZE; s++) if (v.getInt32(FAT_AT + 4 * s, true) === 0) n++;
  return n;
}

// Pasa un disco de la versión 1 o la 2 a la 3 y devuelve la copia; el
// original no se toca. El directorio y las fechas crecen sobre los primeros
// sectores de datos (del 21 al 25 en la 1, el 25 en la 2), así que lo que
// haya ahí se muda a sectores libres y se corrige el enlace que llevaba a
// cada uno. Las entradas no cambian de número (las carpetas se nombran por
// él). Si no hay lugar, o algo del disco no cierra, falla sin devolver nada:
// el disco viejo sigue sirviendo como está.
export function upgrade(disk) {
  if (!isValid(disk)) throw new Error('el disco no tiene un PFS');
  const old = layout(disk);
  if (old.version === PFS.VERSION) return disk.slice();
  const out = disk.slice();
  const v = view(out);
  const total = out.length / SECTOR_SIZE;
  if (total <= PFS.DATA_START) throw new Error('el disco es demasiado chico para el directorio nuevo');
  const fat = (s) => v.getInt32(FAT_AT + 4 * s, true);
  const setFat = (s, to) => v.setInt32(FAT_AT + 4 * s, to, true);

  const free = [];
  for (let s = PFS.DATA_START; s < total; s++) if (fat(s) === 0) free.push(s);
  const before = entries(disk);

  for (let s = old.dataStart; s < PFS.DATA_START; s++) {
    if (fat(s) === 0) continue;
    const to = free.shift();
    if (to === undefined) throw new Error('no hay lugar en el disco para agrandar el directorio');
    let owners = 0;
    for (const e of before) {
      if (e.dir || e.size === 0 || v.getInt32(e.at + 24, true) !== s) continue;
      v.setInt32(e.at + 24, to, true);
      owners++;
    }
    for (let p = old.dataStart; p < total; p++) {
      if (fat(p) !== s) continue;
      setFat(p, to);
      owners++;
    }
    if (owners !== 1) throw new Error('hay un sector ocupado que no es de un solo archivo');
    out.copyWithin(to * SECTOR_SIZE, s * SECTOR_SIZE, (s + 1) * SECTOR_SIZE);
    setFat(to, fat(s));
    setFat(s, END); // ya no es parte de ninguna cadena
  }
  for (let s = old.dataStart; s < PFS.DATA_START; s++) setFat(s, END);
  out.fill(0, old.dataStart * SECTOR_SIZE, PFS.DATA_START * SECTOR_SIZE);
  v.setInt32(4, PFS.VERSION, true);

  // No se devuelve nada que no se haya leído de vuelta igual a lo que había.
  const after = entries(out);
  if (after.length !== before.length) throw new Error('la conversión cambió el directorio');
  before.forEach((e, i) => {
    const n = after[i];
    if (n.id !== e.id || n.name !== e.name || n.size !== e.size || n.dir !== e.dir || n.parent !== e.parent || n.locked !== e.locked) {
      throw new Error('la conversión cambió el directorio');
    }
    if (e.dir) return;
    const a = content(disk, e);
    const b = content(out, n);
    if (a.some((x, k) => x !== b[k])) throw new Error(`la conversión cambió "${e.name}"`);
  });
  return out;
}

// Crea o reemplaza un archivo. La carpeta de la ruta tiene que existir.
// Uno de solo lectura no se reemplaza, salvo con force (para reinstalar el
// sistema): ahí cambia el contenido y la marca queda. `date` es la fecha que
// le queda al archivo (sin ella, ninguna).
export function write(disk, path, bytes, { force = false, date = 0 } = {}) {
  const where = locate(disk, path);
  if (!where) throw new Error(`no existe la carpeta de "${path}"`);
  const { name, parent } = where;
  if (!NAME.test(name) || name === '.' || name === '..') throw new Error(`nombre de archivo no admitido: "${path}"`);
  const old = find(disk, path);
  if (old?.dir) throw new Error(`"${path}" es una carpeta`);
  if (old?.locked && !force) throw new Error(`"${path}" es de solo lectura (la marca se saca con proteger -n)`);
  remove(disk, path, { force });
  const v = view(disk);
  const need = Math.ceil(bytes.length / SECTOR_SIZE);
  if (need > freeSectors(disk)) throw new Error(`no hay lugar en el disco para "${name}"`);

  const at = freeEntry(disk);
  if (at < 0) throw new Error('el directorio está lleno');

  const sectors = [];
  for (let s = layout(disk).dataStart; sectors.length < need; s++) {
    if (v.getInt32(FAT_AT + 4 * s, true) === 0) sectors.push(s);
  }
  sectors.forEach((s, i) => {
    v.setInt32(FAT_AT + 4 * s, i + 1 < need ? sectors[i + 1] : END, true);
    disk.fill(0, s * SECTOR_SIZE, (s + 1) * SECTOR_SIZE);
    disk.set(bytes.subarray(i * SECTOR_SIZE, (i + 1) * SECTOR_SIZE), s * SECTOR_SIZE);
  });

  disk.fill(0, at, at + PFS.ENTRY_SIZE);
  for (let i = 0; i < name.length; i++) disk[at + i] = name.charCodeAt(i);
  v.setInt32(at + 20, bytes.length, true);
  v.setInt32(at + 24, need ? sectors[0] : 0, true);
  disk[at + 28] = 1;
  disk[at + 30] = parent;
  if (old?.locked) disk[at + 31] = 1;
  stamp(disk, at, date);
}
