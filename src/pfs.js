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
//                   nombre[20] terminado en 0, tamaño, primer sector y cuatro
//                   bytes: en uso (1), tipo (0 archivo, 1 carpeta, 2 otro
//                   nombre de un archivo), la carpeta donde está (0 la raíz,
//                   o número de entrada + 1) y la marca de solo lectura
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
// Un archivo puede tener más de un nombre. Una entrada es la dueña (tipo 0,
// con el tamaño, el primer sector, la marca y la fecha) y cada nombre más es
// una entrada de tipo 2 que en el lugar del tamaño lleva el número de la
// dueña + 1, con el primer sector en 0. Cuál es la dueña no se nota desde
// afuera: al borrarla, otro nombre hereda todo. No cambia el formato.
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
      dir: disk[at + 29] === 1, parent: disk[at + 30],
      // Un enlace por ruta: una entrada de tipo 3 cuyo contenido es la ruta de destino.
      sym: disk[at + 29] === 3,
      // El byte de marcas: bit 0 solo lectura, bits 1 a 3 el usuario dueño, bit 4 privado, bit 5 compartido.
      flags: disk[at + 31], locked: (disk[at + 31] & 1) === 1, user: (disk[at + 31] >> 1) & 7,
      // Otro nombre de la entrada con ese número (-1 si el número no sirve: un disco dañado).
      link: disk[at + 29] === 2 ? (v.getInt32(at + 20, true) > 0 ? v.getInt32(at + 20, true) : -1) : 0,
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

// El archivo que nombra una entrada: ella misma, o la dueña si es otro
// nombre. null si el enlace está roto (un disco dañado).
function owner(all, e) {
  if (!e || !e.link) return e;
  const o = all.find((x) => x.id === e.link);
  return o && !o.dir && !o.link ? o : null;
}

// Como find, pero llega al archivo aunque se lo nombre por otro nombre.
function findFile(disk, path) {
  const at = locate(disk, path);
  if (!at) return null;
  return owner(at.all, at.all.find((x) => x.parent === at.parent && x.name === at.name) ?? null);
}

// Cuántos nombres tiene el archivo de esa ruta (1 lo normal), o 0 si no existe.
export function names(disk, path) {
  const o = findFile(disk, path);
  if (!o) return find(disk, path) ? 1 : 0;
  return o.dir ? 1 : 1 + entries(disk).filter((x) => x.link === o.id).length;
}

// Le da otro nombre a un archivo. Devuelve false si el archivo no existe o
// es una carpeta, o si ya hay algo con el nombre nuevo.
export function link(disk, existing, path) {
  const o = findFile(disk, existing);
  if (!o || o.dir || o.sym) return false;
  const at = locate(disk, path);
  if (!at) throw new Error(`no existe la carpeta de "${path}"`);
  if (!NAME.test(at.name) || at.name === '.' || at.name === '..') throw new Error(`nombre de archivo no admitido: "${path}"`);
  if (at.all.some((x) => x.parent === at.parent && x.name === at.name)) return false;
  const slot = freeEntry(disk);
  if (slot < 0) throw new Error('el directorio está lleno');
  disk.fill(0, slot, slot + PFS.ENTRY_SIZE);
  for (let i = 0; i < at.name.length; i++) disk[slot + i] = at.name.charCodeAt(i);
  view(disk).setInt32(slot + 20, o.id, true);
  disk[slot + 28] = 1;
  disk[slot + 29] = 2;
  disk[slot + 30] = at.parent;
  stamp(disk, slot, 0);
  return true;
}

// Dice si la ruta nombra una carpeta.
export function isDir(disk, path) {
  return find(disk, path)?.dir === true;
}

// Lo que hay en una carpeta (sin argumento, la raíz). `date` solo aparece en
// lo que tiene fecha y `names` en los archivos con más de un nombre (que se
// ven igual por cualquiera de ellos).
export function list(disk, path = '') {
  let parent = 0;
  if (String(path).split('/').some(Boolean)) {
    const e = find(disk, path);
    if (!e || !e.dir) return [];
    parent = e.id;
  }
  const all = entries(disk);
  return all.filter((x) => x.parent === parent)
    .map((e) => {
      const { size, dir, locked, date, id, user, flags } = owner(all, e) ?? { size: 0 };
      const { name } = e;
      const item = dir ? { name, size, dir } : locked ? { name, size, locked } : { name, size };
      const count = dir || !id ? 1 : 1 + all.filter((x) => x.link === id).length;
      if (count > 1) item.names = count;
      if (user) item.user = user;
      if (flags & 128) item.group = true;
      else if (flags & 16) item.private = true;
      if (flags & 32) item.shared = true;
      if (date) item.date = date;
      if (e.sym) item.to = String.fromCharCode(...content(disk, e));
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
  return e ? findFile(disk, path)?.date ?? 0 : null;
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

// Sectores de un archivo, en orden; un 0 es un sector de hueco, que no está
// en el disco y vale ceros. Un enlace (el primer sector de la entrada, o lo
// que la tabla dice que sigue) lleva abajo, en 16 bits, el sector que sigue
// y arriba cuántos sectores de hueco hay antes de él; con 0 abajo, el archivo
// termina en ese hueco. Falla si la cadena está rota.
function chain(disk, first, size) {
  const v = view(disk);
  const total = disk.length / SECTOR_SIZE;
  const need = Math.ceil(size / SECTOR_SIZE);
  const out = [];
  const { dataStart } = layout(disk);
  let link = first;
  while (out.length < need) {
    if (link <= 0) throw new Error('cadena de sectores rota');
    for (let hole = link >>> 16; hole > 0 && out.length < need; hole--) out.push(0);
    if (out.length >= need) break;
    const s = link & 0xffff;
    if (s < dataStart || s >= total) throw new Error('cadena de sectores rota');
    out.push(s);
    link = v.getInt32(FAT_AT + 4 * s, true);
  }
  return out;
}

// Cuántos sectores del disco ocupa un archivo (menos que su tamaño, si tiene
// huecos), o null si no existe o es una carpeta.
export function sectorsOf(disk, path) {
  const e = findFile(disk, path);
  if (!e || e.dir) return null;
  return chain(disk, e.first, e.size).filter((s) => s !== 0).length;
}

export function read(disk, name) {
  const e = findFile(disk, name);
  if (!e || e.dir) return null;
  return content(disk, e);
}

function content(disk, e) {
  const out = new Uint8Array(e.size);
  chain(disk, e.first, e.size).forEach((s, i) => {
    if (s === 0) return; // un hueco: ceros
    const n = Math.min(SECTOR_SIZE, e.size - i * SECTOR_SIZE);
    out.set(disk.subarray(s * SECTOR_SIZE, s * SECTOR_SIZE + n), i * SECTOR_SIZE);
  });
  return out;
}

// Crea un enlace por ruta: un nombre que lleva a target (una ruta de hasta 63
// letras, que no hace falta que exista). Devuelve false si ya hay algo con
// ese nombre. Acá afuera los enlaces no se siguen: read() de uno da su
// destino, write() lo reemplaza por un archivo y remove() saca el enlace.
export function symlink(disk, target, path) {
  if (!target || target.length > 63 || /[^\x20-\x7e]/.test(target)) throw new Error(`destino de enlace no admitido: "${target}"`);
  if (find(disk, path)) return false;
  write(disk, path, Uint8Array.from(target, (c) => c.charCodeAt(0)));
  disk[find(disk, path).at + 29] = 3;
  return true;
}

// El destino de un enlace por ruta, o null si ese nombre no es uno.
export function readlink(disk, path) {
  const e = find(disk, path);
  return e?.sym ? String.fromCharCode(...content(disk, e)) : null;
}

// Dice si un archivo está marcado de solo lectura.
export function isLocked(disk, path) {
  const e = findFile(disk, path);
  return !!e && !e.dir && e.locked;
}

// Pone o saca la marca de solo lectura de un archivo. Devuelve false si no
// existe o es una carpeta.
export function protect(disk, path, on = true) {
  const e = findFile(disk, path);
  if (!e || e.dir) return false;
  disk[e.at + 31] = (disk[e.at + 31] & 0xfe) | (on ? 1 : 0);
  return true;
}

// De quién es un archivo o una carpeta: { user, mode } con el número de
// usuario (0 el sistema) y 'comun', 'privado' o 'compartido'; null si no existe.
export function ownerOf(disk, path) {
  const e = find(disk, path);
  const f = e && (e.dir ? e : findFile(disk, path));
  if (!f) return null;
  return { user: f.user, mode: f.flags & 128 ? 'grupo' : f.flags & 16 ? 'privado' : f.flags & 32 ? 'compartido' : 'comun' };
}

// Le cambia el dueño (0 a 7). Lo que se escribe desde afuera de la máquina
// no pasa por los permisos: esto es para armar discos.
export function setOwner(disk, path, user) {
  const e = find(disk, path);
  const f = e && (e.dir ? e : findFile(disk, path));
  if (!f || !(user >= 0 && user <= 7)) return false;
  disk[f.at + 31] = (disk[f.at + 31] & 0xb1) | (user << 1);
  return true;
}

// El grupo de un usuario (1 a 7): 0 si no tiene. Esta en el superbloque, del
// byte 16 al 23, y solo el kernel lo escribe.
export function groupOf(disk, user) {
  const g = user >= 1 && user <= 7 ? disk[16 + user] : 0;
  return g >= 1 && g <= 7 ? g : 0;
}

// Pone a un usuario en un grupo (0 lo saca). Es para armar discos.
export function setGroup(disk, user, group) {
  if (!(user >= 1 && user <= 7) || !(group >= 0 && group <= 7)) return false;
  disk[16 + user] = group;
  return true;
}

// Dice si un archivo es un programa prestado: corre con el usuario de su
// dueño y no con el de quien lo lanza.
export function isLent(disk, path) {
  const e = findFile(disk, path);
  return !!e && !e.dir && !e.sym && (e.flags & 64) !== 0;
}

// Presta un programa o deja de prestarlo. Devuelve false si no es un archivo.
export function lend(disk, path, on = true) {
  const e = findFile(disk, path);
  if (!e || e.dir || e.sym) return false;
  disk[e.at + 31] = (disk[e.at + 31] & 0xbf) | (on ? 64 : 0);
  return true;
}

// Borra un archivo, o una carpeta vacía. Uno de solo lectura no se borra
// (salvo con force, que es para reinstalar el sistema). Si el archivo tiene
// otros nombres solo se va este: el contenido queda con los demás.
export function remove(disk, name, { force = false } = {}) {
  const e = find(disk, name);
  if (!e) return false;
  const all = entries(disk);
  const file = owner(all, e);
  if (file && !file.dir && file.locked && !force) return false;
  if (e.dir && all.some((x) => x.parent === e.id)) return false;
  const v = view(disk);
  const others = e.dir || e.link ? [] : all.filter((x) => x.link === e.id);
  if (others.length) {
    // La dueña se va: el primero de los otros nombres hereda todo.
    const [heir, ...rest] = others;
    v.setInt32(heir.at + 20, e.size, true);
    v.setInt32(heir.at + 24, e.first, true);
    disk[heir.at + 29] = 0;
    disk[heir.at + 31] = e.flags;
    stamp(disk, heir.at, e.date);
    for (const x of rest) v.setInt32(x.at + 20, heir.id, true);
  } else if (!e.dir && !e.link) {
    for (const s of chain(disk, e.first, e.size)) if (s !== 0) v.setInt32(FAT_AT + 4 * s, 0, true);
  }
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
      // Un enlace nombra al sector en sus 16 bits de abajo; lo de arriba (el
      // hueco que hay antes) se conserva.
      const first = v.getInt32(e.at + 24, true);
      if (e.dir || e.link || e.size === 0 || first <= 0 || (first & 0xffff) !== s) continue;
      v.setInt32(e.at + 24, first - s + to, true);
      owners++;
    }
    for (let p = old.dataStart; p < total; p++) {
      if (fat(p) <= 0 || (fat(p) & 0xffff) !== s) continue;
      setFat(p, fat(p) - s + to);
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
    if (n.id !== e.id || n.name !== e.name || n.size !== e.size || n.dir !== e.dir || n.parent !== e.parent || n.flags !== e.flags || n.sym !== e.sym || n.link !== e.link) {
      throw new Error('la conversión cambió el directorio');
    }
    if (e.dir || e.link) return;
    const a = content(disk, e);
    const b = content(out, n);
    if (a.some((x, k) => x !== b[k])) throw new Error(`la conversión cambió "${e.name}"`);
  });
  return out;
}

// Crea o reemplaza un archivo. La carpeta de la ruta tiene que existir.
// Uno de solo lectura no se reemplaza, salvo con force (para reinstalar el
// sistema): ahí cambia el contenido y la marca queda. `date` es la fecha que
// le queda al archivo (sin ella, ninguna). Si el nombre era uno de varios de
// un archivo, se separa: el archivo nuevo es solo de este nombre y los otros
// siguen con el contenido de antes.
export function write(disk, path, bytes, { force = false, date = 0 } = {}) {
  const where = locate(disk, path);
  if (!where) throw new Error(`no existe la carpeta de "${path}"`);
  const { name, parent } = where;
  if (!NAME.test(name) || name === '.' || name === '..') throw new Error(`nombre de archivo no admitido: "${path}"`);
  const old = find(disk, path) && (findFile(disk, path) ?? { locked: false });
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
  if (old?.flags && !old.sym) disk[at + 31] = old.flags; // la marca, el dueño y el permiso son del archivo (de un enlace por ruta no se hereda nada)
  stamp(disk, at, date);
}
