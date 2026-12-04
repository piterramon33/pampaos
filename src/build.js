// Arma la imagen de arranque: el kernel seguido de los programas de usuario.
//
// Todavía no hay disco, así que los programas viajan dentro de la imagen del
// kernel. Cada uno se ensambla por separado con origen 0 (cada proceso ve su
// propia memoria desde la dirección 0) y se agrega a una tabla que el kernel
// recorre para crear procesos.

import { assemble } from './asm.js';

export const PROGRAMS = ['idle', 'sh', 'hola', 'contar', 'primos', 'crash', 'bucle'];

// El proceso tiene 16 KB; se reservan 4 KB para la pila.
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

function assembleNamed(name, source, options) {
  try {
    return assemble(source, options);
  } catch (e) {
    e.message = `${name}: ${e.message}`;
    throw e;
  }
}

// read(ruta) devuelve el texto de un archivo del proyecto.
// extra permite agregar programas desde código fuente: { nombre: fuente }.
export async function buildSystem(read, { extra = {} } = {}) {
  const sources = {};
  for (const name of PROGRAMS) sources[name] = await expand(`os/programs/${name}.asm`, read);
  Object.assign(sources, extra);

  const programs = {};
  const table = ['', '; --- tabla de programas (generada por build.js) ---', '    .align 4', 'prog_table:'];
  const blobs = [];
  Object.entries(sources).forEach(([name, source], i) => {
    const { bytes } = assembleNamed(name, source);
    if (bytes.length > MAX_PROGRAM_SIZE) {
      throw new Error(`${name}: ocupa ${bytes.length} bytes y el máximo es ${MAX_PROGRAM_SIZE}`);
    }
    programs[name] = bytes.length;
    table.push(`    .word prog_name_${i}, prog_start_${i}, prog_end_${i}`);
    blobs.push(`prog_name_${i}: .asciz "${name}"`, '    .align 4', `prog_start_${i}:`);
    for (let k = 0; k < bytes.length; k += 16) {
      blobs.push(`    .byte ${Array.from(bytes.subarray(k, k + 16)).join(',')}`);
    }
    blobs.push(`prog_end_${i}:`);
  });
  table.push('    .word 0', ...blobs, '    .align 4', 'kernel_end:');

  const kernelSource = (await expand('os/kernel.asm', read)) + '\n' + table.join('\n') + '\n';
  const { bytes: image, symbols } = assembleNamed('kernel', kernelSource);
  return { image, symbols, programs };
}
