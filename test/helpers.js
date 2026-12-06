import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildSystem, installPrograms, makeDisk } from '../src/build.js';
import { CPU } from '../src/cpu.js';

const root = new URL('..', import.meta.url);
export const read = (path) => readFile(fileURLToPath(new URL(path, root)), 'utf8');

// Arranca una máquina completa y da utilidades para manejarla desde una prueba.
// options.extra agrega programas; options.disk reutiliza un disco ya usado
// (como al reiniciar la máquina) en vez de crear uno nuevo.
// options.prepare(disco) permite dejar archivos en el disco antes de arrancar
// (después no: el kernel trabaja con su copia de la tabla y del directorio).
export async function boot({ disk, prepare, ...options } = {}) {
  const system = await buildSystem(read, options);
  const m = { out: '', system };
  m.disk = disk ? installPrograms(disk, system.programs) : makeDisk(system.programs);
  if (prepare) prepare(m.disk);
  m.cpu = new CPU({ onConsole: (c) => { m.out += String.fromCharCode(c); } });
  m.cpu.attachDisk(m.disk);
  m.cpu.loadImage(system.image);

  // Cómo avanza el tiempo. Una prueba con varias máquinas en red lo cambia
  // para que avancen todas a la par.
  m.step = (cycles) => m.cpu.run(cycles);

  // Corre hasta que la salida nueva cumpla la condición.
  m.until = (test, maxCycles = 50_000_000) => {
    const from = m.mark ?? 0;
    const limit = m.cpu.cycles + maxCycles;
    const ok = () => (typeof test === 'string' ? m.out.slice(from).includes(test) : test(m.out.slice(from)));
    while (!ok()) {
      if (m.cpu.halted) throw new Error(`la máquina se detuvo: ${m.cpu.panic}\n${m.out}`);
      if (m.cpu.cycles >= limit) throw new Error(`no se cumplió la condición esperada. Salida:\n${m.out.slice(from)}`);
      m.step(10_000);
    }
    return m.out.slice(from);
  };

  // Escribe una línea en el teclado y espera a que vuelva el prompt.
  m.command = (line, maxCycles) => {
    m.mark = m.out.length;
    for (const ch of line + '\n') m.cpu.pushKey(ch.charCodeAt(0));
    return m.until((s) => s.endsWith('pampa> '), maxCycles);
  };

  m.until((s) => s.endsWith('pampa> '));
  return m;
}
