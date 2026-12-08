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
//   sectores 17-20  directorio: 64 entradas de 32 bytes
//                   nombre[20] terminado en 0, tamaño, primer sector y tres
//                   bytes: en uso (1), tipo (0 archivo, 1 carpeta) y la
//                   carpeta donde está (0 la raíz, o número de entrada + 1)
//   sectores 21...  datos
//
// Las carpetas son entradas de la misma tabla: organizan, pero no agregan
// lugar (siguen siendo 64 entradas en total). Un disco de antes de las
// carpetas tiene esos dos bytes en 0: todo en la raíz, y sigue sirviendo.
//
// Donde va un nombre puede ir una ruta desde la raíz ("docs/nota").

import { SECTOR_SIZE } from './isa.js';

export const PFS = {
  MAGIC: 0x31534650, // "PFS1"
  VERSION: 1,
  FAT_START: 1,
  FAT_SECTORS: 16,
  DIR_START: 17,
  DIR_SECTORS: 4,
  DATA_START: 21,
  DIR_ENTRIES: 64,
  ENTRY_SIZE: 32,
  NAME_SIZE: 20, // 19 caracteres más el 0 final
  MAX_SECTORS: 2048,
  MAX_DEPTH: 3, // carpetas una adentro de otra
};

const FAT_AT = PFS.FAT_START * SECTOR_SIZE;
const DIR_AT = PFS.DIR_START * SECTOR_SIZE;
const END = -1;

const view = (disk) => new DataView(disk.buffer, disk.byteOffset, disk.byteLength);

// Crea un disco vacío ya formateado.
export function format(sectors = PFS.MAX_SECTORS) {
  if (sectors <= PFS.DATA_START || sectors > PFS.MAX_SECTORS) throw new Error('tamaño de disco no admitido');
  const disk = new Uint8Array(sectors * SECTOR_SIZE);
  const v = view(disk);
  v.setInt32(0, PFS.MAGIC, true);
  v.setInt32(4, PFS.VERSION, true);
  v.setInt32(8, sectors, true);
  for (let s = 0; s < PFS.DATA_START; s++) v.setInt32(FAT_AT + 4 * s, END, true);
  return disk;
}

// Dice si el disco tiene un PFS de la versión que entiende este código.
export function isValid(disk) {
  if (!disk || disk.length < (PFS.DATA_START + 1) * SECTOR_SIZE || disk.length % SECTOR_SIZE) return false;
  const v = view(disk);
  const sectors = v.getInt32(8, true);
  return v.getInt32(0, true) === PFS.MAGIC && v.getInt32(4, true) === PFS.VERSION
    && sectors === disk.length / SECTOR_SIZE && sectors <= PFS.MAX_SECTORS;
}

function entryName(disk, at) {
  let name = '';
  for (let i = 0; i < PFS.NAME_SIZE && disk[at + i]; i++) name += String.fromCharCode(disk[at + i]);
  return name;
}

function entries(disk) {
  const v = view(disk);
  const out = [];
  for (let i = 0; i < PFS.DIR_ENTRIES; i++) {
    const at = DIR_AT + i * PFS.ENTRY_SIZE;
    if (disk[at + 28] !== 1) continue;
    out.push({
      at, id: i + 1, name: entryName(disk, at), size: v.getInt32(at + 20, true), first: v.getInt32(at + 24, true),
      dir: disk[at + 29] === 1, parent: disk[at + 30],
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

// Lo que hay en una carpeta (sin argumento, la raíz).
export function list(disk, path = '') {
  let parent = 0;
  if (String(path).split('/').some(Boolean)) {
    const e = find(disk, path);
    if (!e || !e.dir) return [];
    parent = e.id;
  }
  return entries(disk).filter((x) => x.parent === parent)
    .map(({ name, size, dir }) => (dir ? { name, size, dir } : { name, size }));
}

// Crea una carpeta. Devuelve false si ya hay algo con ese nombre.
export function mkdir(disk, path) {
  const at = locate(disk, path);
  if (!at) throw new Error(`no existe la carpeta de "${path}"`);
  if (!NAME.test(at.name) || at.name === '.' || at.name === '..') throw new Error(`nombre de carpeta no admitido: "${path}"`);
  if (at.all.some((x) => x.parent === at.parent && x.name === at.name)) return false;
  let depth = 1;
  for (let up = at.parent; up; up = at.all.find((x) => x.id === up)?.parent ?? 0) depth++;
  if (depth > PFS.MAX_DEPTH) throw new Error('demasiadas carpetas una adentro de otra');
  let slot = -1;
  for (let i = 0; i < PFS.DIR_ENTRIES && slot < 0; i++) if (disk[DIR_AT + i * PFS.ENTRY_SIZE + 28] !== 1) slot = DIR_AT + i * PFS.ENTRY_SIZE;
  if (slot < 0) throw new Error('el directorio está lleno');
  disk.fill(0, slot, slot + PFS.ENTRY_SIZE);
  for (let i = 0; i < at.name.length; i++) disk[slot + i] = at.name.charCodeAt(i);
  disk[slot + 28] = 1;
  disk[slot + 29] = 1;
  disk[slot + 30] = at.parent;
  return true;
}

// Sectores de un archivo, en orden. Falla si la cadena está rota.
function chain(disk, first, size) {
  const v = view(disk);
  const total = disk.length / SECTOR_SIZE;
  const need = Math.ceil(size / SECTOR_SIZE);
  const out = [];
  let s = first;
  while (out.length < need) {
    if (s < PFS.DATA_START || s >= total) throw new Error('cadena de sectores rota');
    out.push(s);
    s = v.getInt32(FAT_AT + 4 * s, true);
  }
  return out;
}

export function read(disk, name) {
  const e = find(disk, name);
  if (!e || e.dir) return null;
  const out = new Uint8Array(e.size);
  chain(disk, e.first, e.size).forEach((s, i) => {
    const n = Math.min(SECTOR_SIZE, e.size - i * SECTOR_SIZE);
    out.set(disk.subarray(s * SECTOR_SIZE, s * SECTOR_SIZE + n), i * SECTOR_SIZE);
  });
  return out;
}

// Borra un archivo, o una carpeta vacía.
export function remove(disk, name) {
  const e = find(disk, name);
  if (!e) return false;
  if (e.dir && entries(disk).some((x) => x.parent === e.id)) return false;
  const v = view(disk);
  for (const s of chain(disk, e.first, e.size)) v.setInt32(FAT_AT + 4 * s, 0, true);
  disk.fill(0, e.at, e.at + PFS.ENTRY_SIZE);
  return true;
}

export function freeSectors(disk) {
  const v = view(disk);
  let n = 0;
  for (let s = PFS.DATA_START; s < disk.length / SECTOR_SIZE; s++) if (v.getInt32(FAT_AT + 4 * s, true) === 0) n++;
  return n;
}

// Crea o reemplaza un archivo. La carpeta de la ruta tiene que existir.
export function write(disk, path, bytes) {
  const where = locate(disk, path);
  if (!where) throw new Error(`no existe la carpeta de "${path}"`);
  const { name, parent } = where;
  if (!NAME.test(name) || name === '.' || name === '..') throw new Error(`nombre de archivo no admitido: "${path}"`);
  if (find(disk, path)?.dir) throw new Error(`"${path}" es una carpeta`);
  remove(disk, path);
  const v = view(disk);
  const need = Math.ceil(bytes.length / SECTOR_SIZE);
  if (need > freeSectors(disk)) throw new Error(`no hay lugar en el disco para "${name}"`);

  let at = -1;
  for (let i = 0; i < PFS.DIR_ENTRIES && at < 0; i++) {
    const a = DIR_AT + i * PFS.ENTRY_SIZE;
    if (disk[a + 28] !== 1) at = a;
  }
  if (at < 0) throw new Error('el directorio está lleno');

  const sectors = [];
  for (let s = PFS.DATA_START; sectors.length < need; s++) {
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
}
