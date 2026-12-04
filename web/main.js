// Interfaz web: ensambla el sistema, crea la máquina y conecta la terminal.

import { buildSystem } from '../src/build.js';
import { CPU } from '../src/cpu.js';
import { STATUS } from '../src/isa.js';

const $ = (id) => document.getElementById(id);
const term = $('term');
const screen = $('screen');
const keys = $('keys');

// --- Terminal -------------------------------------------------------------

const MAX_CHARS = 40_000;
let text = '';
let dirty = true;

function putChar(code) {
  if (code === 8) {
    if (text.length && text[text.length - 1] !== '\n') text = text.slice(0, -1);
  } else if (code === 10 || code >= 32) {
    text += String.fromCharCode(code);
    if (text.length > MAX_CHARS) text = text.slice(text.indexOf('\n', text.length - MAX_CHARS / 2) + 1);
  }
  dirty = true;
}

function render() {
  if (!dirty) return;
  dirty = false;
  const cursor = document.createElement('span');
  cursor.className = 'cursor';
  cursor.textContent = ' ';
  term.replaceChildren(document.createTextNode(text), cursor);
  screen.scrollTop = screen.scrollHeight;
}

// --- Máquina --------------------------------------------------------------

const cpu = new CPU({ onConsole: putChar });
let system = null;
let paused = false;

async function start() {
  const read = async (path) => {
    const res = await fetch(path);
    if (!res.ok) throw new Error(`no se pudo leer ${path} (${res.status})`);
    return res.text();
  };
  const t0 = performance.now();
  system = await buildSystem(read);
  const ms = performance.now() - t0;
  $('st-image').textContent = `${system.image.length} bytes, ${ms.toFixed(0)} ms`;
  reset();
  requestAnimationFrame(frame);
}

function reset() {
  cpu.reset();
  cpu.loadImage(system.image);
  text = '';
  dirty = true;
}

const SLICE = 50_000;   // ciclos por tanda
const FRAME_MS = 10;    // tiempo de CPU real por cuadro
let lastInstr = 0;
let lastTime = performance.now();
let mips = 0;

function frame(now) {
  if (!paused && !cpu.halted) {
    const deadline = performance.now() + FRAME_MS;
    do {
      cpu.run(SLICE);
    } while (!cpu.waiting && !cpu.halted && performance.now() < deadline);
  }
  if (cpu.halted && cpu.panic && !frame.reported) {
    frame.reported = true;
    for (const ch of `\n*** PANICO DEL KERNEL: ${cpu.panic} ***\n`) putChar(ch.charCodeAt(0) & 0xff);
  }
  if (now - lastTime >= 500) {
    mips = (cpu.instructions - lastInstr) / ((now - lastTime) / 1000) / 1e6;
    lastInstr = cpu.instructions;
    lastTime = now;
    renderPanel();
  }
  render();
  requestAnimationFrame(frame);
}

// --- Panel ----------------------------------------------------------------

const hex = (v) => (v >>> 0).toString(16).padStart(8, '0');
const regCells = [];
for (let i = 0; i < 16; i++) {
  const row = document.createElement('span');
  const name = document.createElement('b');
  name.textContent = i === 14 ? 'sp' : `r${i}`;
  const value = document.createElement('i');
  value.style.fontStyle = 'normal';
  row.append(name, value);
  $('regs').append(row);
  regCells.push(value);
}

const P_SIZE = 96, P_STATE = 0, P_NAME = 84, NPROC = 8;

function readString(addr) {
  let s = '';
  for (let a = addr; cpu.m8[a] && s.length < 16; a++) s += String.fromCharCode(cpu.m8[a]);
  return s;
}

function renderPanel() {
  $('st-state').textContent = cpu.halted ? 'detenida' : paused ? 'en pausa' : cpu.waiting ? 'esperando' : 'ejecutando';
  $('st-mips').textContent = `${mips.toFixed(1)} MIPS`;
  $('st-instr').textContent = cpu.instructions.toLocaleString('es');
  $('st-mode').textContent = cpu.status & STATUS.USER ? 'usuario' : 'kernel';
  $('st-pc').textContent = hex(cpu.pc);
  regCells.forEach((cell, i) => { cell.textContent = hex(cpu.r[i]); });

  const rows = [];
  const table = system.symbols.proc_table;
  const current = cpu.dv.getInt32(system.symbols.cur_pcb, true);
  for (let pid = 0; pid < NPROC; pid++) {
    const pcb = table + pid * P_SIZE;
    const state = cpu.dv.getInt32(pcb + P_STATE, true);
    if (state === 0) continue;
    const tr = document.createElement('tr');
    const label = pcb === current ? 'en CPU' : state === 1 ? 'listo' : 'bloqueado';
    for (const v of [pid, readString(cpu.dv.getInt32(pcb + P_NAME, true)), label]) {
      const td = document.createElement('td');
      td.textContent = v;
      tr.append(td);
    }
    rows.push(tr);
  }
  $('procs').replaceChildren(...rows);
}

// --- Teclado --------------------------------------------------------------

screen.addEventListener('click', () => {
  if (!String(getSelection())) keys.focus({ preventScroll: true });
});

keys.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') cpu.pushKey(10);
  else if (e.key === 'Backspace') cpu.pushKey(8);
  else if (e.key.toLowerCase() === 'c' && e.ctrlKey) cpu.pushKey(3);
  else return;
  e.preventDefault();
});

keys.addEventListener('input', () => {
  for (const ch of keys.value) {
    const code = ch.charCodeAt(0);
    if (code >= 32 && code < 127) cpu.pushKey(code);
  }
  keys.value = '';
});

$('btn-pause').addEventListener('click', () => {
  paused = !paused;
  $('btn-pause').textContent = paused ? 'Reanudar' : 'Pausar';
  renderPanel();
  keys.focus({ preventScroll: true });
});

$('btn-reset').addEventListener('click', () => {
  frame.reported = false;
  reset();
  keys.focus({ preventScroll: true });
});

// --- Hoja de ruta ---------------------------------------------------------

const ROADMAP = [
  ['done', 'Emulador de CPU (P32)'],
  ['done', 'Ensamblador'],
  ['done', 'Kernel en ensamblador'],
  ['done', 'Planificador de procesos'],
  ['done', 'Asignador de memoria'],
  ['partial', 'Shell (comandos básicos)'],
  ['partial', 'Máquina virtual (CPU, memoria, consola, temporizador)'],
  ['pending', 'Sistema de archivos'],
  ['pending', 'Lenguaje y compilador'],
  ['pending', 'Gestor de ventanas'],
  ['pending', 'Kit de interfaz gráfica'],
  ['pending', 'Editor de texto'],
  ['pending', 'IDE'],
  ['pending', 'Control de versiones'],
  ['pending', 'Gestor de paquetes'],
  ['pending', 'Base de datos'],
  ['pending', 'Protocolo de red'],
  ['pending', 'Servidor web'],
  ['pending', 'Navegador'],
  ['pending', 'Algoritmo de cifrado'],
  ['pending', 'Blockchain'],
  ['pending', 'Motor de videojuegos'],
  ['pending', 'Hipervisor'],
];
const TAGS = { done: 'hecho', partial: 'en parte', pending: 'pendiente' };
for (const [status, name] of ROADMAP) {
  const li = document.createElement('li');
  li.className = status;
  const tag = document.createElement('span');
  tag.className = 'tag';
  tag.textContent = TAGS[status];
  li.append(tag, name);
  $('roadmap').append(li);
}

start().catch((e) => {
  term.textContent = `No se pudo arrancar:\n${e.message}`;
});
keys.focus({ preventScroll: true });
