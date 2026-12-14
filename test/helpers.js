import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildHypervisor, buildSystem, HYPER, installPrograms, joinDisks, loadHypervisor, makeDisk } from '../src/build.js';
import { CPU } from '../src/cpu.js';

const root = new URL('..', import.meta.url);
export const read = (path) => readFile(fileURLToPath(new URL(path, root)), 'utf8');

// Las pruebas corren sin reloj de fecha, para que den siempre lo mismo. Con
// PAMPA_DATE=segundos toda la suite corre con el reloj puesto (como en la
// página): ahí fallan las que fijan renglones de ls, y nada más debería.
const DATE = Number(process.env.PAMPA_DATE) || 0;

// Arranca una máquina completa y da utilidades para manejarla desde una prueba.
// options.extra agrega programas; options.disk reutiliza un disco ya usado
// (como al reiniciar la máquina) en vez de crear uno nuevo.
// options.prepare(disco) permite dejar archivos en el disco antes de arrancar
// (después no: el kernel trabaja con su copia de la tabla y del directorio).
// options.date es la fecha de la máquina (segundos desde 1970); sin ella no
// tiene calendario. Se cambia en cualquier momento con m.date = ...
// options.prompt es lo que la maquina muestra cuando termina de arrancar: con
// clave del sistema no es el indicador sino 'usuario: '.
export async function boot({ disk, prepare, date = DATE, prompt = 'pampa> ', ...options } = {}) {
  const system = await buildSystem(read, options);
  const m = { out: '', system };
  m.disk = disk ? installPrograms(disk, system.programs) : makeDisk(system.programs);
  if (prepare) prepare(m.disk);
  m.date = date;
  m.cpu = new CPU({ onConsole: (c) => { m.out += String.fromCharCode(c); }, date: () => m.date });
  m.cpu.attachDisk(m.disk);
  m.cpu.loadImage(system.image);
  drive(m);
  m.until((s) => s.endsWith(prompt));
  return m;
}

// Arranca la maquina del hipervisor con sus dos invitados. options.guests
// dice que arranca cada uno: 'pampaos' (lo comun) o una imagen propia, para
// probar con invitados hechos a mano. Lo demas es como en boot().
// m.disks son los discos de los invitados y m.swap() pasa a ver el otro.
export async function bootHyper({ guests = ['pampaos', 'pampaos'], prepare, date = DATE, ...options } = {}) {
  const system = await buildSystem(read, options);
  const hyper = await buildHypervisor(read);
  const m = { out: '', system, hyper };
  const all = joinDisks(guests.map(() => makeDisk(system.programs)));
  m.disks = guests.map((_, g) => all.subarray(g * HYPER.GUEST_DISK, (g + 1) * HYPER.GUEST_DISK));
  m.disk = m.disks[0];
  if (prepare) prepare(m.disks);
  m.date = date;
  m.cpu = new CPU({ memSize: HYPER.MEM, onConsole: (c) => { m.out += String.fromCharCode(c); }, date: () => m.date });
  m.cpu.attachDisk(all);
  loadHypervisor(m.cpu, hyper.image, guests.map((g) => (g === 'pampaos' ? system.image : g)));
  drive(m);
  m.swap = () => {
    m.mark = m.out.length;
    m.cpu.pushKey(HYPER.SWITCH_KEY);
    return m.until(/\[invitado [0-9]]\n/);
  };
  if (guests[0] === 'pampaos') m.until((s) => s.endsWith('pampa> '));
  return m;
}

function drive(m) {

  // Cómo avanza el tiempo. Una prueba con varias máquinas en red lo cambia
  // para que avancen todas a la par.
  m.step = (cycles) => m.cpu.run(cycles);

  // Corre hasta que la salida nueva cumpla la condición.
  m.until = (test, maxCycles = 50_000_000) => {
    const from = m.mark ?? 0;
    const limit = m.cpu.cycles + maxCycles;
    const ok = () => (typeof test === 'string' ? m.out.slice(from).includes(test) : test instanceof RegExp ? test.test(m.out.slice(from)) : test(m.out.slice(from)));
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
}
