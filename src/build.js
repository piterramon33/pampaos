// Arma el sistema: la imagen del kernel y los programas que van al disco.
//
// El kernel se carga en la dirección 0 de la memoria. Los programas se
// ensamblan por separado con origen 0 (cada proceso ve su propia memoria
// desde la dirección 0) y se guardan como archivos en el disco PFS, de donde
// el kernel los carga.

import { assemble } from './asm.js';
import { compile } from './pampa.js';
import * as pfs from './pfs.js';

export const PROGRAMS = [
  'idle', 'sh',
  'ls', 'cat', 'escribir', 'cp', 'rm', 'df',
  'hola', 'contar', 'primos', 'crash', 'bucle',
];

// Programas del sistema escritos en Pampa (os/programs/NOMBRE.pampa).
export const PAMPA_PROGRAMS = ['fib', 'wc', 'adivina'];

// Archivos fuente que hacen falta para armar el sistema.
export const SOURCES = [
  'os/kernel.asm', 'os/lib/sys.inc', 'os/lib/ulib.inc',
  ...PROGRAMS.map((name) => `os/programs/${name}.asm`),
  ...PAMPA_PROGRAMS.map((name) => `os/programs/${name}.pampa`),
];

// El kernel no carga programas más grandes que esto (PROG_MAX en kernel.asm).
const MAX_PROGRAM_SIZE = 0x3000;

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

function assembleNamed(name, source) {
  try {
    return assemble(source);
  } catch (e) {
    e.message = `${name}: ${e.message}`;
    throw e;
  }
}

// Ensambla un programa de usuario y controla que entre en un proceso.
function assembleProgram(name, source) {
  const { bytes } = assembleNamed(name, source);
  if (bytes.length > MAX_PROGRAM_SIZE) {
    throw new Error(`${name}: ocupa ${bytes.length} bytes y el máximo es ${MAX_PROGRAM_SIZE}`);
  }
  return bytes;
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
  for (const name of PAMPA_PROGRAMS) programs[name] = compileProgram(name, await read(`os/programs/${name}.pampa`));
  for (const [name, source] of Object.entries(pampa)) programs[name] = compileProgram(name, source);

  const { bytes: image, symbols } = assembleNamed('kernel', await expand('os/kernel.asm', read));
  return { image, symbols, programs };
}

// Copia los programas del sistema al disco, reemplazando los que ya estén.
// Se hace en cada arranque: así el disco de un visitante recibe las versiones
// nuevas y borrar `sh` no deja la máquina inservible.
export function installPrograms(disk, programs) {
  for (const [name, bytes] of Object.entries(programs)) pfs.write(disk, name, bytes);
  return disk;
}

// Crea un disco nuevo con los programas del sistema.
export function makeDisk(programs) {
  return installPrograms(pfs.format(), programs);
}
