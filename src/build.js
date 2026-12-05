// Arma el sistema: la imagen del kernel y los programas que van al disco.
//
// El kernel se carga en la dirección 0 de la memoria. Los programas se
// ensamblan por separado con origen 0 (cada proceso ve su propia memoria
// desde la dirección 0) y se guardan como archivos en el disco PFS, de donde
// el kernel los carga.

import { assemble } from './asm.js';
import * as pfs from './pfs.js';

export const PROGRAMS = [
  'idle', 'sh',
  'ls', 'cat', 'escribir', 'cp', 'rm', 'df',
  'hola', 'contar', 'primos', 'crash', 'bucle',
];

// Archivos fuente que hacen falta para armar el sistema.
export const SOURCES = [
  'os/kernel.asm', 'os/lib/sys.inc', 'os/lib/ulib.inc',
  ...PROGRAMS.map((name) => `os/programs/${name}.asm`),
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

// read(ruta) devuelve el texto de un archivo del proyecto.
// extra permite agregar programas desde código fuente: { nombre: fuente }.
// Devuelve { image, symbols, programs }: la imagen del kernel, sus símbolos
// y los programas ensamblados como { nombre: bytes }.
export async function buildSystem(read, { extra = {} } = {}) {
  const sources = {};
  for (const name of PROGRAMS) sources[name] = await expand(`os/programs/${name}.asm`, read);
  for (const [name, source] of Object.entries(extra)) {
    sources[name] = await expand(`extra:${name}`, async (p) => (p === `extra:${name}` ? source : read(p)));
  }

  const programs = {};
  for (const [name, source] of Object.entries(sources)) {
    const { bytes } = assembleNamed(name, source);
    if (bytes.length > MAX_PROGRAM_SIZE) {
      throw new Error(`${name}: ocupa ${bytes.length} bytes y el máximo es ${MAX_PROGRAM_SIZE}`);
    }
    programs[name] = bytes;
  }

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
