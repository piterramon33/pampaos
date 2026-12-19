// Arma el sistema: la imagen del kernel y los programas que van al disco.
//
// El kernel se carga en la dirección 0 de la memoria. Los programas se
// ensamblan por separado con origen 0 (cada proceso ve su propia memoria
// desde la dirección 0) y se guardan como archivos en el disco PFS, de donde
// el kernel los carga.

import { assemble } from './asm.js';
import { compile } from './pampa.js';
import { pack } from './paq.js';
import * as pfs from './pfs.js';

export const PROGRAMS = [
  'idle', 'sh',
  'ls', 'cat', 'escribir', 'cp', 'rm', 'df', 'mkdir', 'mv', 'proteger', 'ln',
  'hola', 'contar', 'primos', 'crash', 'bucle',
];

// Programas del sistema escritos en Pampa (os/programs/NOMBRE.pampa).
export const PAMPA_PROGRAMS = ['fib', 'wc', 'adivina', 'dibujo', 'contador', 'reloj', 'editor', 'vc', 'paq', 'bd', 'servidor', 'navegador', 'resumen', 'cifra', 'cadena', 'tero', 'guardar', 'parche', 'cola', 'cortar', 'fecha', 'usuario', 'quien', 'como', 'dueno', 'permiso', 'clave', 'entrar', 'grupo', 'entorno'];

// Partes en Pampa que comparten varios programas (os/lib/NOMBRE.pampa). Un
// programa las trae con un renglon "#usar NOMBRE".
export const PAMPA_LIBS = ['h64', 'motor', 'usuarios', 'claves'];

// Programas prestados: corren con el usuario del sistema aunque los lance
// otro, porque tocan lo que solo el sistema toca (cambiar de usuario, las
// claves). La marca se pone cada vez que se instala el sistema.
export const LENT = ['como', 'clave'];

// El sitio de ejemplo que viene en el disco (os/sitio/): lo entrega `servidor`.
export const SITE = ['index.htm', 'red.htm', 'pampa.htm'];

// Paquetes que vienen en el disco sin instalar, como archivos NOMBRE.paq.
// Sus fuentes están en os/paquetes/: los de "pampa" se compilan y los de
// "text" se copian tal cual.
export const PACKAGES = [
  { name: 'texto', version: 3, needs: [], pampa: ['cabeza', 'buscar'], text: [] },
  { name: 'juegos', version: 1, needs: [], pampa: ['piedra'], text: [] },
  { name: 'manual', version: 1, needs: ['texto'], pampa: [], text: ['manual.txt'] },
];

// Archivos fuente que hacen falta para armar el sistema.
export const SOURCES = [
  'os/kernel.asm', 'os/hiper.asm', 'os/lib/sys.inc', 'os/lib/ulib.inc', 'os/lib/font.txt',
  ...PROGRAMS.map((name) => `os/programs/${name}.asm`),
  ...PAMPA_PROGRAMS.map((name) => `os/programs/${name}.pampa`),
  ...PAMPA_LIBS.map((name) => `os/lib/${name}.pampa`),
  ...PACKAGES.flatMap((p) => [...p.pampa.map((name) => `os/paquetes/${name}.pampa`), ...p.text.map((name) => `os/paquetes/${name}`)]),
  ...SITE.map((name) => `os/sitio/${name}`),
];

// El kernel no carga programas más grandes que esto (PROG_MAX en kernel.asm).
const MAX_PROGRAM_SIZE = 0x7000;
// Y en memoria, con sus variables, tiene que dejarle lugar a la pila.
const MAX_PROGRAM_MEMORY = 0x7800;

// Reemplaza cada `.include "ruta"` por el contenido del archivo.
async function expand(path, read, stack = []) {
  if (stack.includes(path)) throw new Error(`inclusión circular: ${[...stack, path].join(' -> ')}`);
  const text = await read(path);
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*\.include\s+"([^"]+)"\s*(;.*)?$/.exec(line);
    out.push(m ? await expand(m[1], read, [...stack, path]) : line);
  }
  return out.join('\n');
}

// Reemplaza cada renglon "#usar NOMBRE" por el texto de os/lib/NOMBRE.pampa.
// Es cosa del armado del sistema, no del lenguaje: el compilador no lo conoce.
// El texto de la parte va al final (al lenguaje no le importa el orden), asi
// los renglones del programa conservan su numero en los mensajes de error.
export async function withLibs(source, read) {
  const out = [];
  const libs = [];
  for (const line of source.split(/\r?\n/)) {
    const m = /^\s*#usar ([a-z0-9_]+)\s*$/.exec(line);
    if (m && !PAMPA_LIBS.includes(m[1])) throw new Error(`no existe la parte "${m[1]}" (hay: ${PAMPA_LIBS.join(', ')})`);
    if (m && !libs.includes(m[1])) libs.push(m[1]);
    out.push(m ? '' : line);
  }
  for (const name of libs) out.push((await read(`os/lib/${name}.pampa`)).replace(/\r\n/g, '\n'));
  return out.join('\n');
}

function assembleNamed(name, source) {
  try {
    return assemble(source);
  } catch (e) {
    e.message = `${name}: ${e.message}`;
    throw e;
  }
}

// Lee los dibujos de las letras (os/lib/font.txt). Devuelve, para cada
// carácter del 32 al 126, sus 7 filas como números de 5 bits (el bit más alto
// es el punto de la izquierda).
export function parseFont(text) {
  const glyphs = Array.from({ length: 95 }, () => null);
  glyphs[0] = [0, 0, 0, 0, 0, 0, 0]; // el espacio
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === '' || line.startsWith('//')) continue;
    const code = line.charCodeAt(0);
    if (line.length !== 1 || code < 33 || code > 126) throw new Error(`font.txt línea ${i + 1}: se esperaba un carácter solo`);
    if (glyphs[code - 32]) throw new Error(`font.txt línea ${i + 1}: el carácter "${line}" está repetido`);
    const rows = lines.slice(i + 1, i + 8);
    if (rows.length !== 7 || rows.some((r) => !/^[#.]{5}$/.test(r))) throw new Error(`font.txt línea ${i + 1}: el dibujo de "${line}" tiene que ser de 7 filas de 5 puntos`);
    glyphs[code - 32] = rows.map((r) => parseInt(r.replace(/#/g, '1').replace(/\./g, '0'), 2));
    i += 7;
  }
  const missing = glyphs.findIndex((g) => !g);
  if (missing >= 0) throw new Error(`font.txt: falta el dibujo de "${String.fromCharCode(missing + 32)}"`);
  return glyphs;
}

function fontAsm(glyphs) {
  return `font_data:\n${glyphs.map((rows) => `    .byte ${rows.join(', ')}`).join('\n')}\n`;
}

// Ensambla un programa de usuario y controla que entre en un proceso.
function assembleProgram(name, source) {
  const { bytes } = assembleNamed(name, source);
  if (bytes.length > MAX_PROGRAM_MEMORY) {
    throw new Error(`${name}: ocupa ${bytes.length} bytes en memoria y el máximo es ${MAX_PROGRAM_MEMORY}`);
  }
  // Los ceros del final (variables y arreglos sin valor inicial) no se
  // guardan: el kernel entrega la memoria del proceso ya en cero.
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  if (end > MAX_PROGRAM_SIZE) {
    throw new Error(`${name}: ocupa ${end} bytes y el máximo es ${MAX_PROGRAM_SIZE}`);
  }
  return bytes.slice(0, end);
}

// Compila un programa escrito en Pampa. Devuelve los bytes listos para
// guardar en el disco.
export function compileProgram(name, source) {
  let asm;
  try {
    asm = compile(source);
  } catch (e) {
    e.message = `${name}: ${e.message}`;
    throw e;
  }
  return assembleProgram(name, asm);
}

// read(ruta) devuelve el texto de un archivo del proyecto.
// extra permite agregar programas en ensamblador: { nombre: fuente }.
// pampa permite agregar programas en Pampa: { nombre: fuente }.
// Devuelve { image, symbols, programs }: la imagen del kernel, sus símbolos
// y los programas ensamblados como { nombre: bytes }.
export async function buildSystem(read, { extra = {}, pampa = {} } = {}) {
  const sources = {};
  for (const name of PROGRAMS) sources[name] = await expand(`os/programs/${name}.asm`, read);
  for (const [name, source] of Object.entries(extra)) {
    sources[name] = await expand(`extra:${name}`, async (p) => (p === `extra:${name}` ? source : read(p)));
  }

  const programs = {};
  for (const [name, source] of Object.entries(sources)) programs[name] = assembleProgram(name, source);
  for (const name of PAMPA_PROGRAMS) programs[name] = compileProgram(name, await withLibs(await read(`os/programs/${name}.pampa`), read));
  for (const [name, source] of Object.entries(pampa)) programs[name] = compileProgram(name, await withLibs(source, read));

  // Los paquetes van al disco como un archivo más cada uno.
  for (const { name, version, needs, pampa: sources, text } of PACKAGES) {
    const files = {};
    for (const file of sources) files[file] = compileProgram(file, await read(`os/paquetes/${file}.pampa`));
    for (const file of text) files[file] = (await read(`os/paquetes/${file}`)).replace(/\r\n/g, '\n');
    programs[`${name}.paq`] = pack({ name, version, needs, files });
  }

  for (const name of SITE) {
    const text = (await read(`os/sitio/${name}`)).replace(/\r\n/g, '\n');
    if (/[^\n\x20-\x7e]/.test(text)) throw new Error(`os/sitio/${name}: solo letras sin acentos (ASCII)`);
    programs[name] = Uint8Array.from(text, (c) => c.charCodeAt(0));
  }

  // La tabla de letras del kernel se genera a partir de los dibujos.
  const readKernel = async (path) => (path === 'os/lib/font.inc' ? fontAsm(parseFont(await read('os/lib/font.txt'))) : read(path));
  const { bytes: image, symbols } = assembleNamed('kernel', await expand('os/kernel.asm', readKernel));
  return { image, symbols, programs };
}

// Copia los programas del sistema al disco, reemplazando los que ya estén.
// Se hace en cada arranque: así el disco de un visitante recibe las versiones
// nuevas y borrar `sh` no deja la máquina inservible.
// El hipervisor (os/hiper.asm): una maquina mas grande donde corren varios
// PampaOS invitados, cada uno con su tramo de memoria y de disco.
export const HYPER = {
  GUESTS: 2,
  GUEST_MEM: 4 << 20,   // memoria de cada invitado
  GUEST_DISK: 1 << 20,  // y disco
  MEM: 12 << 20,        // memoria de la maquina: el hipervisor y los invitados
  SWITCH_KEY: 29,       // la tecla que pasa a ver el otro invitado
};

export async function buildHypervisor(read) {
  const { bytes: image, symbols } = assembleNamed('hiper', await expand('os/hiper.asm', read));
  return { image, symbols };
}

// Deja en la memoria de la maquina el hipervisor y, al principio del tramo
// de cada invitado, la imagen que va a arrancar (una sola para todos, o una
// lista con la de cada uno).
export function loadHypervisor(cpu, hyper, guest) {
  cpu.loadImage(hyper, 0);
  for (let g = 0; g < HYPER.GUESTS; g++) cpu.loadImage(Array.isArray(guest) ? guest[g] : guest, (g + 1) * HYPER.GUEST_MEM);
}

// El disco de la maquina del hipervisor: los de los invitados, uno atras de otro.
export function joinDisks(disks) {
  const all = new Uint8Array(HYPER.GUESTS * HYPER.GUEST_DISK);
  disks.forEach((disk, g) => all.set(disk.subarray(0, HYPER.GUEST_DISK), g * HYPER.GUEST_DISK));
  return all;
}

// Deja en la raíz del disco los programas del sistema. Si alguien hizo una
// carpeta con el nombre de uno, la carpeta se queda y ese programa falta.
// Uno marcado de solo lectura se reinstala igual y conserva la marca.
// El que ya está igual no se toca: así conserva los otros nombres que le
// hayan dado. Si cambió, el nombre del sistema pasa al programa nuevo y los
// otros nombres se quedan con el anterior.
export function installPrograms(disk, programs) {
  for (const [name, bytes] of Object.entries(programs)) {
    if (pfs.isDir(disk, name)) continue;
    const have = pfs.read(disk, name);
    if (have && have.length === bytes.length && have.every((b, i) => b === bytes[i])) continue;
    pfs.write(disk, name, bytes, { force: true });
  }
  for (const name of LENT) {
    if (!Object.hasOwn(programs, name) || pfs.isDir(disk, name)) continue;
    pfs.setOwner(disk, name, 0);
    pfs.lend(disk, name, true);
  }
  return disk;
}

// Deja listo para arrancar un disco que estaba guardado. Si es del formato
// anterior se lo pasa al nuevo (salvo que `convert` sea false), y en
// `backup` va el disco tal como estaba, para guardarlo aparte. Los programas
// del sistema se reinstalan siempre sobre una copia: si no entran,
// `updated` es false y el disco queda como estaba. El guardado no se toca.
// `backupKey` es el nombre con el que va esa copia: uno por formato de
// origen, así la de un disco de 64 entradas y la de uno sin fechas no se pisan.
export function openStored(stored, programs, convert = true) {
  const tries = [];
  if (convert && pfs.layout(stored).version !== pfs.PFS.VERSION) {
    try {
      tries.push({ base: pfs.upgrade(stored), backup: stored });
    } catch { /* no se pudo convertir: sigue en el formato anterior */ }
  }
  tries.push({ base: stored, backup: null });
  for (const { base, backup } of tries) {
    try {
      const disk = installPrograms(base.slice(), programs);
      return { disk, backup, backupKey: backup ? backupKeyOf(backup) : null, updated: true };
    } catch { /* lleno o dañado: se prueba lo que sigue */ }
  }
  return { disk: stored, backup: null, backupKey: null, updated: false };
}

// Con qué nombre se guarda aparte un disco de un formato anterior.
export function backupKeyOf(disk) {
  return pfs.layout(disk).version === 1 ? 'antes-de-128' : 'antes-de-fechas';
}

// Crea un disco nuevo con los programas del sistema.
export function makeDisk(programs) {
  return installPrograms(pfs.format(), programs);
}
