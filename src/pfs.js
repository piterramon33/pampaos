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
//                   nombre[20] terminado en 0, tamaño, primer sector, en uso
//   sectores 21...  datos
//
// No hay carpetas: todos los archivos viven en un único directorio.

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
    if (v.getInt32(at + 28, true) !== 1) continue;
    out.push({ at, name: entryName(disk, at), size: v.getInt32(at + 20, true), first: v.getInt32(at + 24, true) });
  }
  return out;
}

export function list(disk) {
  return entries(disk).map(({ name, size }) => ({ name, size }));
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
  const e = entries(disk).find((x) => x.name === name);
  if (!e) return null;
  const out = new Uint8Array(e.size);
  chain(disk, e.first, e.size).forEach((s, i) => {
    const n = Math.min(SECTOR_SIZE, e.size - i * SECTOR_SIZE);
    out.set(disk.subarray(s * SECTOR_SIZE, s * SECTOR_SIZE + n), i * SECTOR_SIZE);
  });
  return out;
}

export function remove(disk, name) {
  const e = entries(disk).find((x) => x.name === name);
  if (!e) return false;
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

// Crea o reemplaza un archivo.
export function write(disk, name, bytes) {
  if (!/^[\x21-\x7e]{1,19}$/.test(name)) throw new Error(`nombre de archivo no admitido: "${name}"`);
  remove(disk, name);
  const v = view(disk);
  const need = Math.ceil(bytes.length / SECTOR_SIZE);
  if (need > freeSectors(disk)) throw new Error(`no hay lugar en el disco para "${name}"`);

  let at = -1;
  for (let i = 0; i < PFS.DIR_ENTRIES && at < 0; i++) {
    const a = DIR_AT + i * PFS.ENTRY_SIZE;
    if (v.getInt32(a + 28, true) !== 1) at = a;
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
  v.setInt32(at + 28, 1, true);
}
