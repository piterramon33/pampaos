// Interfaz web: ensambla el sistema, crea la máquina y conecta la terminal.

import { buildHypervisor, buildSystem, compileProgram, HYPER, joinDisks, loadHypervisor, makeDisk, openStored, SOURCES, withLibs } from '../src/build.js';
import { CPU } from '../src/cpu.js';
import { PAD, STATUS, VIDEO } from '../src/isa.js';
import { Hub } from '../src/net.js';
import * as pfs from '../src/pfs.js';
import { toImage } from '../src/video.js';

const $ = (id) => document.getElementById(id);
const term = $('term');
const screen = $('screen');
const keys = $('keys');

// --- Terminal -------------------------------------------------------------

const MAX_CHARS = 40_000;
let text = '';
let back = 0;   // cuántas letras antes del final está el cursor (el shell lo mueve con 17 y 18)
let dirty = true;

// Lo que queda del último renglón: hasta ahí puede ir el cursor.
const lastLine = () => text.length - 1 - text.lastIndexOf('\n');

function putChar(code) {
  if (code === 17) {
    if (back < lastLine()) back++;
  } else if (code === 18) {
    if (back > 0) back--;
  } else if (code === 8) {
    back = 0; // el texto solo cambia al final
    if (text.length && text[text.length - 1] !== '\n') text = text.slice(0, -1);
  } else if (code === 10 || code >= 32) {
    back = 0;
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
  const at = text.length - back;
  cursor.textContent = back ? text[at] : ' ';
  term.replaceChildren(document.createTextNode(text.slice(0, at)), cursor, document.createTextNode(back ? text.slice(at + 1) : ''));
  term.scrollTop = term.scrollHeight;
}

// --- Máquina --------------------------------------------------------------

// La maquina 1 lleva el reloj de verdad: un juego anda a la misma velocidad
// en cualquier computadora.
// La fecha que ven las máquinas: segundos desde 1970 en la hora de este
// navegador (el sistema no sabe de husos horarios).
const wallDate = () => Math.floor(Date.now() / 1000) - new Date().getTimezoneOffset() * 60;

const cpu = new CPU({ onConsole: putChar, clock: () => Math.floor(performance.now()), date: wallDate });
let system = null;
let readSource = null; // lee un fuente del sistema (para las partes de #usar)
let paused = false;

// --- Red --------------------------------------------------------------------
//
// Al lado de la máquina del visitante (la 1) corre otra igual (la 2), con el
// mismo sistema y un disco propio que no se guarda. Las une un concentrador.
// La 2 no tiene teclado: cada vez que su shell queda esperando se le escribe
// la orden que sigue. Arranca el servidor web y mina dos bloques de su cadena.

const term2 = $('term2');
const hub = new Hub();
let text2 = '';
let dirty2 = true;
const ORDERS2 = ['bg servidor', 'cadena agregar Primer bloque de la maquina 2', 'cadena agregar Segundo bloque de la maquina 2'];
let order2 = 0;

const cpu2 = new CPU({
  date: wallDate,
  onConsole: (code) => {
    if (code !== 10 && code < 32) return;
    text2 += String.fromCharCode(code);
    if (text2.length > 4000) text2 = text2.slice(text2.indexOf('\n', text2.length - 2000) + 1);
    dirty2 = true;
  },
});

function reset2() {
  cpu2.reset();
  cpu2.attachDisk(makeDisk(system.programs));
  cpu2.loadImage(system.image);
  hub.attach(cpu2, 2);
  text2 = '';
  dirty2 = true;
  order2 = 0;
  reset2.reported = false;
}

function tick2() {
  // Cada orden espera a que el shell haya vuelto a mostrar su indicador. No
  // alcanza con mirar el final: el servidor escribe después del indicador.
  if (order2 < ORDERS2.length && text2.split('pampa> ').length - 1 > order2) {
    for (const ch of `${ORDERS2[order2++]}\n`) cpu2.pushKey(ch.charCodeAt(0));
  }
  if (cpu2.halted && !reset2.reported) {
    reset2.reported = true;
    text2 += `\n*** La máquina 2 se detuvo${cpu2.panic ? `: ${cpu2.panic}` : ''} ***\n`;
    dirty2 = true;
  }
  if (!dirty2) return;
  dirty2 = false;
  term2.textContent = text2;
  term2.scrollTop = term2.scrollHeight;
}

// --- Hipervisor -------------------------------------------------------------
//
// Una tercera máquina, más grande, donde arranca el hipervisor con dos PampaOS
// invitados. Se enciende a pedido (ocupa 12 MB) y sus discos no se guardan.
// No tiene pantalla: solo la consola del invitado que se ve.

const term3 = $('term3');
const keys3 = $('keys3');
const btnHyper = $('btn-hyper');
const btnSwap = $('btn-swap');
let cpu3 = null;
let hyper = null;
let text3 = '';
let dirty3 = false;

async function hyperOn() {
  btnHyper.disabled = true;
  try {
    hyper ??= await buildHypervisor(readSource);
    const machine = new CPU({
      memSize: HYPER.MEM,
      clock: () => Math.floor(performance.now()),
      date: wallDate,
      onConsole: (code) => {
        if (code === 8) {
          if (text3.length && text3[text3.length - 1] !== '\n') text3 = text3.slice(0, -1);
        } else if (code === 10 || code >= 32) {
          text3 += String.fromCharCode(code);
          if (text3.length > 8000) text3 = text3.slice(text3.indexOf('\n', text3.length - 4000) + 1);
        }
        dirty3 = true;
      },
    });
    machine.attachDisk(joinDisks(Array.from({ length: HYPER.GUESTS }, () => makeDisk(system.programs))));
    loadHypervisor(machine, hyper.image, system.image);
    text3 = '';
    dirty3 = true;
    hyperOn.reported = false;
    cpu3 = machine;
  } catch (e) {
    text3 = `No se pudo encender: ${e.message}\n`;
    dirty3 = true;
  }
  btnHyper.disabled = false;
  hyperButtons();
}

function hyperOff() {
  cpu3 = null; // la memoria de la máquina se libera
  text3 += '\nApagada.\n';
  dirty3 = true;
  hyperButtons();
}

function hyperButtons() {
  btnHyper.textContent = cpu3 ? 'Apagar' : 'Encender';
  btnSwap.disabled = !cpu3;
  keys3.disabled = !cpu3;
}

function tick3() {
  if (cpu3 && !paused && !cpu3.halted) {
    const deadline = performance.now() + 4;
    do {
      cpu3.run(SLICE);
    } while (!cpu3.waiting && !cpu3.halted && performance.now() < deadline);
  }
  if (cpu3 && cpu3.halted && !hyperOn.reported) {
    hyperOn.reported = true;
    text3 += `\n*** El hipervisor se detuvo${cpu3.panic ? `: ${cpu3.panic}` : ''} ***\n`;
    dirty3 = true;
  }
  if (!dirty3) return;
  dirty3 = false;
  term3.textContent = text3;
  term3.scrollTop = term3.scrollHeight;
}

btnHyper.addEventListener('click', () => {
  if (!system) return;
  if (cpu3) hyperOff();
  else hyperOn().then(() => keys3.focus({ preventScroll: true }));
});

btnSwap.addEventListener('click', () => {
  if (cpu3) cpu3.pushKey(HYPER.SWITCH_KEY);
  keys3.focus({ preventScroll: true });
});

// La orden se manda entera al apretar Enter; Ctrl+C corta lo que esté corriendo.
keys3.addEventListener('keydown', (e) => {
  if (!cpu3) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    for (const ch of keys3.value) {
      const code = ch.charCodeAt(0);
      if (code >= 32 && code < 127) cpu3.pushKey(code);
    }
    cpu3.pushKey(10);
    keys3.value = '';
  } else if (e.ctrlKey && e.key.toLowerCase() === 'c' && keys3.selectionStart === keys3.selectionEnd) {
    e.preventDefault();
    cpu3.pushKey(3);
  }
});

// --- Disco ----------------------------------------------------------------
//
// El disco de la máquina se guarda en el navegador (IndexedDB), así los
// archivos siguen ahí al volver a la página. Si el navegador no lo permite,
// el disco vive solo en memoria y se avisa.

const DB_NAME = 'pampaos';
const DB_STORE = 'disco';
let disk = null;
let persistent = true;
let diskDirty = false;
let lastSave = 0;

function notify(message) {
  $('notice').textContent = message;
  $('notice').hidden = !message;
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(DB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function dbRequest(mode, make) {
  const db = await openDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, mode);
      const req = make(tx.objectStore(DB_STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () => reject(tx.error ?? req.error);
    });
  } finally {
    db.close();
  }
}

function saveDisk() {
  diskDirty = false;
  lastSave = performance.now();
  if (!persistent) return;
  dbRequest('readwrite', (store) => store.put(disk, 'principal')).catch(() => {
    persistent = false;
    notify('No se pudo guardar el disco en este navegador: los archivos se pierden al cerrar la página.');
  });
}

// Deja listo el disco: el guardado si sirve, o uno nuevo.
async function loadDisk() {
  let stored = null;
  try {
    stored = await dbRequest('readonly', (store) => store.get('principal'));
  } catch {
    persistent = false;
    notify('Este navegador no deja guardar el disco: los archivos se pierden al cerrar la página.');
  }
  if (stored instanceof Uint8Array && pfs.isValid(stored)) {
    // Los programas del sistema se reinstalan en cada arranque, y un disco de
    // un formato anterior (64 entradas, o sin fechas) se pasa al nuevo. Antes de usar el
    // convertido se guarda aparte el disco como estaba; si eso no se puede,
    // se sigue con el formato anterior, que el kernel también entiende.
    // La copia se guarda una sola vez: si una página vieja que quedó en la
    // memoria del navegador formatea el disco nuevo (no lo entiende), la
    // conversión siguiente no tiene que pisar la copia buena con ese vacío.
    let opened = openStored(stored, system.programs);
    if (opened.backup) {
      try {
        const key = opened.backupKey;
        const had = await dbRequest('readonly', (store) => store.getKey(key));
        if (had === undefined) await dbRequest('readwrite', (store) => store.put(opened.backup, key));
      } catch {
        opened = openStored(stored, system.programs, false);
      }
    }
    disk = opened.disk;
    if (!opened.updated) {
      notify('No se pudieron actualizar los programas del sistema en el disco guardado (está lleno o dañado). Borrá archivos o usá "Formatear disco".');
    }
  } else {
    if (stored) notify('El disco guardado era de una versión anterior y se formateó de nuevo.');
    disk = makeDisk(system.programs);
  }
  cpu.attachDisk(disk);
  saveDisk();
}

cpu.onDiskWrite = () => { diskDirty = true; };

// Guarda solo cuando el kernel no está a mitad de una operación de disco.
function saveIfNeeded(now, force) {
  if (!diskDirty || (!force && now - lastSave < 400)) return;
  // Pasos de un largo primo: con pasos redondos, un programa que cede el
  // procesador sin parar puede dejar al kernel siempre en el mismo punto.
  for (let i = 0; i < 100 && !cpu.diskSettled; i++) cpu.run(997);
  if (cpu.diskSettled) saveDisk();
}

addEventListener('pagehide', () => saveIfNeeded(0, true));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveIfNeeded(0, true);
});

function fetchText(path) {
  return fetch(path).then((res) => {
    if (!res.ok) throw new Error(`no se pudo leer ${path} (${res.status})`);
    return res.text();
  });
}

async function start() {
  // Pide todos los fuentes a la vez en lugar de uno atrás de otro.
  const cache = new Map(SOURCES.map((path) => [path, fetchText(path)]));
  const read = (path) => cache.get(path) ?? fetchText(path);
  readSource = read;
  const t0 = performance.now();
  system = await buildSystem(read);
  const ms = performance.now() - t0;
  $('st-image').textContent = `${system.image.length} bytes, ${ms.toFixed(0)} ms`;
  await loadDisk();
  reset();
  reset2();
  requestAnimationFrame(frame);
}

function reset() {
  cpu.reset();
  cpu.loadImage(system.image);
  hub.attach(cpu, 1); // con la cola de la placa vacía
  text = '';
  back = 0;
  dirty = true;
}

const SLICE = 50_000;   // ciclos por tanda
const FRAME_MS = 10;    // tiempo de CPU real por cuadro
let lastInstr = 0;
let lastTime = performance.now();
let mips = 0;
let mouseRelease = null; // [x, y, botones] a aplicar cuando termine el cuadro

function frame(now) {
  if (!paused && !cpu.halted) {
    const deadline = performance.now() + FRAME_MS;
    // Las dos máquinas avanzan a la par, para que el tiempo les pase igual.
    do {
      hub.run(SLICE);
    } while (!(cpu.waiting && (cpu2.waiting || cpu2.halted)) && !cpu.halted && performance.now() < deadline);
    if (mouseRelease) {
      cpu.setMouse(...mouseRelease);
      mouseRelease = null;
    }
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
  saveIfNeeded(now, false);
  showPad();
  renderDisplay();
  render();
  tick2();
  tick3();
  requestAnimationFrame(frame);
}

// --- Pantalla gráfica y ratón -----------------------------------------------

const display = $('display');
const displayCtx = display.getContext('2d');
const displayImage = displayCtx.createImageData(VIDEO.WIDTH, VIDEO.HEIGHT);

// La pantalla aparece cuando un programa la enciende y se va cuando la apaga.
function renderDisplay() {
  const pixels = cpu.screen;
  if (display.hidden !== !pixels) {
    display.hidden = !pixels;
    screen.classList.toggle('gfx', !!pixels);
    if (!pixels) {
      // Al apagarse la pantalla ya no llegan los avisos del ratón: se sueltan
      // los botones para que no queden apretados para el programa siguiente.
      mouseRelease = null;
      cpu.setMouse(cpu.mouseX, cpu.mouseY, 0);
    }
    dirty = true; // para que la terminal vuelva a acomodar su desplazamiento
  }
  if (!pixels) return;
  toImage(pixels, displayImage);
  displayCtx.putImageData(displayImage, 0, 0);
}

function onPointer(e) {
  const box = display.getBoundingClientRect();
  if (!box.width || !box.height) return; // la pantalla ya se apagó
  const x = Math.floor(((e.clientX - box.left) * VIDEO.WIDTH) / box.width);
  const y = Math.floor(((e.clientY - box.top) * VIDEO.HEIGHT) / box.height);
  if (e.type === 'pointerdown') mouseRelease = null;
  if (e.type === 'pointerup' || mouseRelease) {
    // Soltar el botón se demora hasta que la máquina haya corrido un cuadro:
    // así un clic muy corto no se pierde entre dos cuadros.
    mouseRelease = [x, y, e.buttons];
    cpu.setMouse(x, y, cpu.mouseButtons);
  } else {
    cpu.setMouse(x, y, e.buttons);
  }
}
for (const type of ['pointermove', 'pointerdown', 'pointerup', 'pointercancel']) display.addEventListener(type, onPointer);
display.addEventListener('pointerdown', (e) => display.setPointerCapture(e.pointerId));
// El clic en la pantalla no le saca el teclado a la máquina.
display.addEventListener('mousedown', (e) => {
  e.preventDefault();
  keys.focus({ preventScroll: true });
});
// El botón derecho es de la máquina. Si el programa apaga la pantalla con el
// botón todavía apretado, el menú saldría sobre la terminal: también se evita.
let menuPending = false;
document.addEventListener('pointerdown', (e) => { menuPending = e.target === display && e.button === 2; }, true);
display.addEventListener('contextmenu', (e) => e.preventDefault());
screen.addEventListener('contextmenu', (e) => {
  if (menuPending) e.preventDefault();
  menuPending = false;
});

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

function readString(addr) {
  let s = '';
  for (let a = addr; cpu.m8[a] && s.length < 20; a++) s += String.fromCharCode(cpu.m8[a]);
  return s;
}

function renderPanel() {
  $('st-state').textContent = cpu.halted ? 'detenida' : paused ? 'en pausa' : cpu.waiting ? 'esperando' : 'ejecutando';
  $('st-mips').textContent = `${mips.toFixed(1)} MIPS`;
  $('st-instr').textContent = cpu.instructions.toLocaleString('es');
  $('st-mode').textContent = cpu.status & STATUS.USER ? 'usuario' : 'kernel';
  $('st-pc').textContent = hex(cpu.pc);
  regCells.forEach((cell, i) => { cell.textContent = hex(cpu.r[i]); });

  const kb = Math.floor(pfs.freeSectors(disk) / 2);
  $('st-disk').textContent = `${kb} KB libres${persistent ? '' : ' (sin guardar)'}`;
  $('st-kbd').textContent = keyboardOwner() ? 'una ventana (Esc lo devuelve)' : 'la terminal';
  const { sent, delivered } = hub.stats;
  $('st-net').textContent = `${sent.toLocaleString('es')} tramas enviadas, ${delivered.toLocaleString('es')} entregadas`;

  // La forma de la tabla de procesos sale de los símbolos del kernel.
  const rows = [];
  const { proc_table: table, P_SIZE, P_STATE, P_NAME, NPROC } = system.symbols;
  const current = cpu.dv.getInt32(system.symbols.cur_pcb, true);
  for (let pid = 0; pid < NPROC; pid++) {
    const pcb = table + pid * P_SIZE;
    const state = cpu.dv.getInt32(pcb + P_STATE, true);
    if (state === 0) continue;
    const tr = document.createElement('tr');
    const label = pcb === current ? 'en CPU' : state === 1 ? 'listo' : 'bloqueado';
    for (const v of [pid, readString(pcb + P_NAME), label]) {
      const td = document.createElement('td');
      td.textContent = v;
      tr.append(td);
    }
    rows.push(tr);
  }
  $('procs').replaceChildren(...rows);
}

// --- Teclado --------------------------------------------------------------

// La ventana de PampaOS que tiene el teclado, o 0 si lo tiene la terminal.
function keyboardOwner() {
  return system ? cpu.dv.getInt32(system.symbols.wm_focus, true) : 0;
}

screen.addEventListener('click', (e) => {
  // Un clic en la terminal le devuelve el teclado: el kernel solo ve los
  // clics de la pantalla gráfica, así que se le avisa con Esc.
  if (padBox.contains(e.target)) return; // los botones del mando no piden el teclado
  if (e.target !== display && keyboardOwner()) cpu.pushKey(27);
  if (!String(getSelection())) keys.focus({ preventScroll: true });
});

const SPECIAL_KEYS = { Enter: 10, Backspace: 8, Delete: 127, ArrowLeft: 17, ArrowRight: 18, ArrowUp: 19, ArrowDown: 20 };

keys.addEventListener('keydown', (e) => {
  // Tab completa un nombre en el shell en lugar de saltar al control que
  // sigue; con Shift, Ctrl o Alt sigue siendo del navegador, para poder salir.
  if (e.key === 'Tab') { if (e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return; cpu.pushKey(9); }
  else if (Object.hasOwn(SPECIAL_KEYS, e.key)) cpu.pushKey(SPECIAL_KEYS[e.key]);
  else if (e.key === 'Escape' && keyboardOwner()) cpu.pushKey(27);
  else if (e.key.toLowerCase() === 'c' && e.ctrlKey) cpu.pushKey(3);
  else return;
  e.preventDefault();
});

// --- Mando ------------------------------------------------------------------
//
// Para los juegos el teclado es un mando: lo que importa es que boton esta
// apretado en cada momento, no que tecla se escribio. Las teclas igual siguen
// su camino de siempre; el kernel las descarta mientras un juego tiene el mando.

const PAD_KEYS = {
  ArrowLeft: PAD.LEFT, ArrowRight: PAD.RIGHT, ArrowUp: PAD.UP, ArrowDown: PAD.DOWN,
  a: PAD.LEFT, d: PAD.RIGHT, w: PAD.UP, s: PAD.DOWN,
  ' ': PAD.A, x: PAD.B, Enter: PAD.START, Escape: PAD.QUIT,
};
const padKey = (e) => PAD_KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key] ?? 0;
let padKeys = 0;  // lo apretado en el teclado
let padTouch = 0; // y en los botones de la pantalla
function padSet(keysMask, touchMask) {
  padKeys = keysMask;
  padTouch = touchMask;
  cpu.setPad(keysMask | touchMask);
}
keys.addEventListener('keydown', (e) => { if (!e.ctrlKey && !e.altKey && !e.metaKey) padSet(padKeys | padKey(e), padTouch); });
keys.addEventListener('keyup', (e) => padSet(padKeys & ~padKey(e), padTouch));
// Si la pagina pierde el teclado no llega el aviso de que soltaron la tecla.
keys.addEventListener('blur', () => padSet(0, padTouch));
addEventListener('pagehide', () => padSet(0, 0));
document.addEventListener('visibilitychange', () => { if (document.hidden) padSet(0, 0); });

// Los botones en pantalla, para jugar sin teclado. Se ven solo mientras un
// programa tiene el mando.
const padBox = $('pad');
for (const btn of padBox.querySelectorAll('button')) {
  const bit = Number(btn.dataset.b);
  const up = () => padSet(padKeys, padTouch & ~bit);
  btn.addEventListener('pointerdown', (e) => { e.preventDefault(); padSet(padKeys, padTouch | bit); });
  btn.addEventListener('mousedown', (e) => e.preventDefault()); // que no le saque el teclado a la terminal
  btn.addEventListener('pointerup', up);
  btn.addEventListener('pointercancel', up);
  btn.addEventListener('pointerleave', up);
  btn.addEventListener('contextmenu', (e) => e.preventDefault());
}
function showPad() {
  const playing = Boolean(system) && cpu.dv.getInt32(system.symbols.pad_owner, true) !== 0;
  if (padBox.hidden === playing) padBox.hidden = !playing;
  if (!playing && padTouch) padSet(padKeys, 0);
}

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

$('btn-reset2').addEventListener('click', () => {
  if (system) reset2();
  keys.focus({ preventScroll: true });
});

// Formatear pide un segundo clic para confirmar: borra los archivos del usuario.
let formatArmed = 0;
$('btn-format').addEventListener('click', () => {
  const btn = $('btn-format');
  if (!system) return;
  if (!formatArmed) {
    btn.textContent = '¿Borrar tus archivos? Confirmar';
    formatArmed = setTimeout(() => { formatArmed = 0; btn.textContent = 'Formatear disco'; }, 4000);
    return;
  }
  clearTimeout(formatArmed);
  formatArmed = 0;
  btn.textContent = 'Formatear disco';
  disk = makeDisk(system.programs);
  cpu.attachDisk(disk);
  saveDisk();
  if (persistent) notify('');
  frame.reported = false;
  reset();
  keys.focus({ preventScroll: true });
});

// --- Programar en Pampa -----------------------------------------------------

const SAMPLE = `// Tabla de multiplicar. Probalo: miprog 7
func numero(texto) {
  var n = 0;
  var i = 0;
  var c = byte(texto, 0);
  mientras (c >= '0' && c <= '9') {
    n = n * 10 + c - '0';
    i = i + 1;
    c = byte(texto, i);
  }
  devolver n;
}

func principal(args) {
  var n = numero(args);
  si (n == 0) { n = 3; }
  var i = 1;
  mientras (i <= 10) {
    escribir_num(n);
    escribir(" x ");
    escribir_num(i);
    escribir(" = ");
    escribir_num(n * i);
    escribir("\\n");
    i = i + 1;
  }
}
`;
// Nombres que no se pueden pisar: los comandos de la shell (nunca llegarían
// a ejecutarse) y los programas del sistema (se reinstalan en cada arranque).
const SHELL_COMMANDS = ['ayuda', 'ps', 'mem', 'tics', 'bg', 'matar', 'cd', 'vars', 'correr'];
const SOURCE_KEY = 'pampaos-fuente';

const codeSrc = $('code-src');
const codeName = $('code-name');

function storage(action) {
  try { return action(localStorage); } catch { return null; }
}

codeSrc.value = storage((s) => s.getItem(SOURCE_KEY)) ?? SAMPLE;
codeName.value = storage((s) => s.getItem(`${SOURCE_KEY}-nombre`)) ?? 'miprog';

function codeStatus(message, isError) {
  $('code-status').textContent = message;
  $('code-status').classList.toggle('error', Boolean(isError));
}

// Tab escribe dos espacios en lugar de saltar al control siguiente.
codeSrc.addEventListener('keydown', (e) => {
  if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
  e.preventDefault();
  codeSrc.setRangeText('  ', codeSrc.selectionStart, codeSrc.selectionEnd, 'end');
});

// El disco se puede leer o cambiar desde afuera solo cuando el kernel no lo
// está usando.
function diskReady() {
  for (let i = 0; i < 1000 && !cpu.diskSettled; i++) cpu.run(997);
  if (!cpu.diskSettled) codeStatus('La máquina está ocupada con el disco. Probá de nuevo en un momento.', true);
  return cpu.diskSettled;
}

// El fuente de un programa se guarda en el disco como NOMBRE.pampa, para
// poder abrirlo con el editor de PampaOS. Devuelve ese nombre, o null si no
// se puede (el nombre no entra, o el texto no es ASCII).
function sourceFile(name, source) {
  const file = `${name}.pampa`;
  return file.length <= 19 && /^[\n\x20-\x7e]*$/.test(source) ? file : null;
}

// Los límites de os/programs/editor.pampa.
function editorCanOpen(source) {
  return source.length <= 4000 && source.split('\n').every((line) => line.length <= 48);
}

let loadArmed = 0;

$('btn-load').addEventListener('click', () => {
  if (!system) return;
  const name = codeName.value.trim();
  const file = `${name}.pampa`;
  if (!/^[a-z][a-z0-9_]{0,12}$/.test(name)) {
    codeStatus('Para abrir del disco, el nombre tiene que tener hasta 13 caracteres: se busca el archivo NOMBRE.pampa.', true);
    return;
  }
  if (!diskReady()) return;
  const data = pfs.read(disk, file);
  if (!data) {
    codeStatus(`No hay un archivo "${file}" en el disco. Se crea al compilar, o con: bg editor ${file}`, true);
    return;
  }
  const text = String.fromCharCode(...data);
  // No pisa sin avisar lo que hay escrito en el cuadro.
  const btn = $('btn-load');
  const current = codeSrc.value.replace(/\r\n?/g, '\n');
  if (current.trim() && current !== text && current !== SAMPLE && !loadArmed) {
    btn.textContent = 'Reemplaza lo escrito. Confirmar';
    loadArmed = setTimeout(() => { loadArmed = 0; btn.textContent = 'Abrir del disco'; }, 4000);
    return;
  }
  clearTimeout(loadArmed);
  loadArmed = 0;
  btn.textContent = 'Abrir del disco';
  codeSrc.value = text;
  codeStatus(`Abierto "${file}" del disco (${data.length} bytes).`, false);
});

let compileArmed = 0;

$('btn-compile').addEventListener('click', async () => {
  if (!system) return;
  const name = codeName.value.trim();
  storage((s) => { s.setItem(SOURCE_KEY, codeSrc.value); s.setItem(`${SOURCE_KEY}-nombre`, name); });
  if (!/^[a-z][a-z0-9_]{0,18}$/.test(name)) {
    codeStatus('El nombre tiene que empezar con una letra y usar solo minúsculas, números y guion bajo (hasta 19 caracteres).', true);
    return;
  }
  if (SHELL_COMMANDS.includes(name) || Object.hasOwn(system.programs, name)) {
    codeStatus(`"${name}" ya es un comando o un programa del sistema. Elegí otro nombre.`, true);
    return;
  }
  let bytes;
  try {
    bytes = compileProgram(name, await withLibs(codeSrc.value, readSource));
  } catch (e) {
    codeStatus(`No compila. ${e.message}`, true);
    return;
  }
  // Compilar reinicia la máquina. Si hay ventanas abiertas (un editor con
  // cambios sin guardar, por ejemplo) se pide confirmar con otro clic.
  const btn = $('btn-compile');
  if (cpu.dv.getInt32(system.symbols.zcount, true) > 0 && !compileArmed) {
    btn.textContent = 'Se cierran las ventanas. Confirmar';
    compileArmed = setTimeout(() => { compileArmed = 0; btn.textContent = 'Compilar y guardar'; }, 4000);
    return;
  }
  clearTimeout(compileArmed);
  compileArmed = 0;
  btn.textContent = 'Compilar y guardar';
  // El kernel trabaja con su propia copia de la tabla del disco: para agregar
  // un archivo desde afuera hay que esperar a que termine lo que esté
  // haciendo, escribir, y reiniciar la máquina para que lo vuelva a leer.
  if (!diskReady()) return;
  const source = codeSrc.value.replace(/\r\n?/g, '\n');
  const file = sourceFile(name, source);
  const copy = disk.slice();
  try {
    const date = wallDate();
    pfs.write(copy, name, bytes, { date });
    if (file) pfs.write(copy, file, Uint8Array.from(source, (c) => c.charCodeAt(0)), { date });
  } catch (e) {
    codeStatus(/solo lectura/.test(e.message) ? `No se pudo guardar: ${e.message}.` : `No se pudo guardar: ${e.message}. Borrá archivos con rm o usá "Formatear disco".`, true);
    return;
  }
  disk = copy;
  cpu.attachDisk(disk);
  saveDisk();
  frame.reported = false;
  reset();
  let saved = ' El fuente no se guardó en el disco (nombre de más de 13 caracteres, o letras con acento u otros signos fuera de ASCII).';
  if (file) {
    saved = ` El fuente quedó en "${file}"`;
    saved += editorCanOpen(source) ? '.' : ', pero el editor de PampaOS no lo va a abrir: tiene líneas de más de 48 letras o más de 4000 bytes.';
  }
  codeStatus(`Listo: "${name}" ocupa ${bytes.length} bytes y está en el disco.${saved} La máquina se reinició; escribí ${name} en la terminal.`, false);
});

// --- Hoja de ruta ---------------------------------------------------------

const ROADMAP = [
  ['done', 'Emulador de CPU (P32)'],
  ['done', 'Ensamblador'],
  ['done', 'Kernel en ensamblador'],
  ['done', 'Planificador de procesos'],
  ['done', 'Asignador de memoria'],
  ['partial', 'Shell (comandos, tuberías, redirección, variables, códigos de salida y guiones con condiciones, bucles y argumentos, historial, variables heredadas, cuentas, edición del renglón, guiones que corren otros y Tab que completa nombres; faltan funciones)'],
  ['partial', 'Máquina virtual (CPU, memoria, consola, temporizador, disco, pantalla, ratón)'],
  ['partial', 'Sistema de archivos (con carpetas, agregar al final, escribir en el medio, achicar, solo lectura, fechas, más de un nombre por archivo, huecos, usuarios con dueño y permiso por archivo, enlaces por ruta, grupos, y claves con inicio de sesión; un solo grupo por usuario)'],
  ['partial', 'Lenguaje Pampa y compilador (el compilador corre en el navegador)'],
  ['partial', 'Gestor de ventanas (mover, traer al frente, cerrar; sin cambiar de tamaño)'],
  ['partial', 'Kit de interfaz gráfica (botones, texto y eventos de clic)'],
  ['partial', 'Editor de texto (con ventana; archivos chicos, sin copiar ni pegar)'],
  ['partial', 'IDE (se edita adentro; el compilador corre en la página)'],
  ['partial', 'Control de versiones (por archivo, con copias enteras; sin ramas)'],
  ['partial', 'Gestor de paquetes (instala del disco, con dependencias; sin red)'],
  ['partial', 'Base de datos (tablas con filtros; sin índices, tipos ni uniones)'],
  ['partial', 'Protocolo de red (propio, entre máquinas P32; no es TCP/IP ni sale a Internet)'],
  ['partial', 'Servidor web (archivos del disco, un pedido por vez; no habla HTTP)'],
  ['partial', 'Navegador (de texto, con enlaces; sin imágenes, estilos ni formularios)'],
  ['partial', 'Algoritmo de cifrado (propio, con resumen y sello; para aprender, no protege secretos reales)'],
  ['partial', 'Blockchain (bloques enganchados, prueba de trabajo y copia entre máquinas; sin firmas ni monedas)'],
  ['partial', 'Motor de videojuegos'],
  ['partial', 'Hipervisor (dos PampaOS invitados fijos, por trampa y emulación; sin red ni reinicio de un invitado)'],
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
