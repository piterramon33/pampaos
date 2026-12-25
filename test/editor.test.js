import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import * as pfs from '../src/pfs.js';
import { boot } from './helpers.js';

const W = 320;
const TICK = 20_000;
const LEFT = '\x11';
const RIGHT = '\x12';
const UP = '\x13';
const DOWN = '\x14';
const DEL = '\x7f';
const BS = '\b';
const ESC = '\x1b';
const bytes = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const text = (data) => String.fromCharCode(...data);

async function machine(options = {}) {
  const m = await boot(options);
  const fb = m.system.symbols.FB_ADDR;
  m.px = (x, y) => m.cpu.m8[fb + y * W + x];
  m.ticks = (n) => m.cpu.run(n * TICK);
  m.keys = (s) => { for (const ch of s) m.cpu.pushKey(ch.charCodeAt(0)); };
  m.click = (x, y) => {
    m.cpu.setMouse(x, y, 1);
    m.ticks(2);
    m.cpu.setMouse(x, y, 0);
    m.ticks(2);
  };
  m.focus = () => m.cpu.m32[m.system.symbols.wm_focus >> 2];
  m.mem = () => Number(/(\d+) bytes libres/.exec(m.command('mem'))[1]);
  // Lo que hay en el disco visto desde afuera, cuando el kernel no lo está tocando.
  m.file = (name) => {
    while (!m.cpu.diskSettled) m.cpu.run(97);
    const data = pfs.read(m.disk, name);
    return data && text(data);
  };
  m.save = () => { m.click(28, 22); m.ticks(300); };
  // Escribe una línea en la terminal y espera a que aparezca un texto.
  m.say = (line, expected) => { m.mark = m.out.length; m.keys(`${line}\n`); m.until(expected); };
  m.edit = (name) => { m.command(`bg editor ${name}`); m.ticks(200); };
  return m;
}

// Una ventana que pide el teclado y escribe por consola cada tecla que recibe.
const ECO = `func principal() {
  var e[3];
  var t;
  var v = ventana(60, 30, "Eco");
  teclas(v, 1);
  escribir("listo\\n");
  mientras (1) {
    t = evento(v, e, 1);
    si (t < 0) { romper; }
    si (t == 3) { escribir_car(e[1]); }
  }
}`;

test('las teclas van a la ventana que tiene el teclado, todas y en orden', async () => {
  const m = await machine({ pampa: { eco: ECO } });
  m.say('bg eco', 'listo\n');
  m.ticks(10);
  assert.notEqual(m.focus(), 0);
  assert.equal(m.px(7, 20), 2);     // marco verde: tiene el teclado
  // 200 teclas de golpe, muchas más que las que entran en la cola de eventos.
  let sent = '';
  for (let i = 0; i < 200; i++) sent += String.fromCharCode(33 + (i * 7) % 90);
  m.mark = m.out.length;
  m.keys(sent);
  m.until((s) => s.length >= 200, 400_000_000);
  m.ticks(50);
  assert.equal(m.out.slice(m.mark), sent); // ni una de más: la shell no vio ninguna
  // Esc devuelve el teclado a la terminal.
  m.keys(ESC);
  m.ticks(12);
  assert.equal(m.focus(), 0);
  assert.equal(m.px(7, 20), 1);     // sigue arriba, pero ya no es verde
  assert.match(m.command('hola'), /hola/i);
  // Un clic en la ventana se lo vuelve a dar; uno afuera se lo saca.
  m.click(30, 30);
  assert.notEqual(m.focus(), 0);
  m.mark = m.out.length;
  m.keys('xyz');
  m.until('xyz');
  m.click(250, 180);
  assert.equal(m.focus(), 0);
  assert.match(m.command('hola'), /hola/i);
});

test('si muere el programa que tenía el teclado, la terminal lo recupera', async () => {
  const m = await machine({ pampa: { eco: ECO } });
  const before = m.mem();
  m.say('bg eco', 'listo\n');
  m.ticks(10);
  m.keys(`abc${ESC}`);
  m.ticks(10);
  m.command('matar 2');
  assert.equal(m.focus(), 0);
  assert.equal(m.mem(), before);
  // Y también si lo cierran con la x mientras tenía el teclado.
  m.say('bg eco', 'listo\n');
  m.ticks(20);
  assert.notEqual(m.focus(), 0);
  m.click(8 + 55, 10);
  m.ticks(10);
  assert.equal(m.focus(), 0);
  assert.equal(m.cpu.screen, null);
  assert.match(m.command('hola'), /hola/i);
});

test('Ctrl+C sigue siendo de la shell aunque una ventana tenga el teclado', async () => {
  const m = await machine({ pampa: { eco: ECO } });
  m.mark = m.out.length;
  m.keys('eco\n');
  m.until('listo\n');
  m.ticks(10);
  m.mark = m.out.length;
  m.cpu.pushKey(3);
  m.until((s) => s.endsWith('pampa> '));
  assert.equal(m.cpu.screen, null);
  assert.equal(m.focus(), 0);
});

test('editor: escribir un archivo nuevo y guardarlo', async () => {
  const m = await machine();
  m.edit('nota');
  assert.ok(m.cpu.screen);
  m.keys('hola mundo\nsegunda linea');
  m.ticks(300);
  assert.equal(m.file('nota'), null); // todavía no se guardó
  m.save();
  assert.equal(m.file('nota'), 'hola mundo\nsegunda linea');
  m.keys(ESC);
  m.ticks(10);
  assert.match(m.command('cat nota'), /hola mundo\nsegunda linea/);
});

test('editor: abrir y guardar sin tocar deja el archivo idéntico', async () => {
  const original = 'uno\n\n  tres con espacios  \n~!@#$%^&*()_+{}|:"<>?\nsin salto al final';
  const m = await machine({ prepare: (d) => pfs.write(d, 'texto', bytes(original)) });
  m.edit('texto');
  m.save();
  assert.equal(m.file('texto'), original);
  // Y un archivo vacío sigue vacío.
  m.click(8 + 287, 10);
  m.ticks(10);
  m.edit('vacio');
  m.save();
  assert.equal(m.file('vacio'), '');
});

test('editor: flechas, borrar, suprimir, Enter y clic', async () => {
  const m = await machine({ prepare: (d) => pfs.write(d, 't', bytes('abc\ndefgh\nij')) });
  m.edit('t');
  m.keys(`X${RIGHT}${RIGHT}Y`);                 // XabYc
  m.keys(`${DOWN}Z`);                           // misma columna de la segunda línea: defgZh
  m.keys(`${DOWN}${DOWN}!`);                    // la última es corta: ij!
  m.keys(`${UP.repeat(4)}${LEFT.repeat(7)}<`);  // al principio de todo: <XabYc
  m.keys(DEL);                                  // se come la X
  m.keys(`${DOWN}${BS}`);                       // columna 1 de la segunda línea: borra la d
  m.keys(`${RIGHT}\n`);                         // y la parte después de la e
  m.ticks(400);
  m.save();
  assert.equal(m.file('t'), '<abYc\ne\nfgZh\nij!');
  // Un clic en la tercera fila, cuarta letra, y se escribe ahí.
  m.click(8 + 2 + 3 * 6, 16 + 16 + 2 * 8 + 3);
  m.keys('#');
  m.ticks(200);
  m.save();
  assert.equal(m.file('t'), '<abYc\ne\nfgZ#h\nij!');
});

test('editor: las líneas no pasan de 48 letras ni se unen si no entran', async () => {
  const m = await machine();
  m.edit('largo');
  m.keys('a'.repeat(60));
  m.keys(`\n${'b'.repeat(10)}${BS.repeat(9)}${LEFT}${BS}`); // el último borrar uniría 48 + 1
  m.ticks(600);
  m.save();
  assert.equal(m.file('largo'), `${'a'.repeat(48)}\nb`);
});

test('editor: con más líneas que las que entran, sigue al cursor', async () => {
  const lines = Array.from({ length: 40 }, (_, i) => `linea ${i}`);
  const m = await machine({ prepare: (d) => pfs.write(d, 'muchas', bytes(lines.join('\n'))) });
  const row = (r) => {
    let dark = 0;
    for (let x = 10; x < 80; x++) for (let y = 32 + r * 8; y < 40 + r * 8; y++) dark += m.px(x, y) === 0;
    return dark;
  };
  m.edit('muchas');
  assert.ok(row(17) > 20);          // 18 filas llenas
  m.keys(`${DOWN.repeat(39)}${RIGHT.repeat(20)} fin`);
  m.ticks(600);
  assert.ok(row(17) > 20, `fila 18: ${row(17)} puntos`);
  m.save();
  assert.equal(m.file('muchas'), `${lines.join('\n')} fin`);
  m.keys(`${UP.repeat(39)}A`);      // de vuelta arriba de todo
  m.ticks(600);
  m.save();
  assert.equal(m.file('muchas').slice(0, 9), 'linea 0A\n');
});

test('editor: no abre lo que no podría guardar igual', async () => {
  const big = `${'x'.repeat(40)}\n`;
  const m = await machine({
    prepare: (d) => {
      pfs.write(d, 'ancho', bytes('a'.repeat(49)));
      pfs.write(d, 'grande', bytes(big.repeat(100)));
      pfs.write(d, 'acento', Uint8Array.from([99, 97, 109, 105, 243, 110]));
      pfs.write(d, 'justo', bytes(big.repeat(97) + 'y'.repeat(23)));
    },
  });
  for (const name of ['ancho', 'grande', 'acento', 'sh']) {
    const before = m.file(name);
    m.say(`bg editor ${name}`, '48 letras.\n');
    m.ticks(5);
    assert.equal(m.cpu.screen, null, name);
    assert.equal(m.file(name), before);
  }
  assert.match(m.command('editor'), /uso: bg editor ARCHIVO/);
  // 4000 bytes justos sí, y no se le puede agregar nada.
  const justo = m.file('justo');
  assert.equal(justo.length, 4000);
  m.edit('justo');
  m.ticks(600);
  assert.ok(m.cpu.screen);
  m.keys('zz');
  m.ticks(600);
  m.save();
  assert.equal(m.file('justo'), justo);
});

// La flecha izquierda ya no se ignora: mueve el cursor (ver shell.test.js).
test('en la shell, suprimir y la flecha derecha al final del renglon no hacen nada, ni las flechas con el historial vacio', async () => {
  const m = await machine();
  m.say(`ho${DEL}${UP}la${RIGHT}${DOWN}`, 'Hola');
});

test('el código de la página no tiene errores de sintaxis', () => {
  const run = spawnSync(process.execPath, ['--check', 'web/main.js'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr);
});

test('editor: si el disco se llena al guardar, avisa y no pierde el texto', async () => {
  const m = await machine({
    // Deja un solo sector libre: el texto va a necesitar dos.
    prepare: (d) => { pfs.write(d, 'relleno', new Uint8Array((pfs.freeSectors(d) - 1) * 512)); },
  });
  const status = () => {
    let s = '';
    for (let y = 16; y < 30; y++) for (let x = 70; x < 300; x++) s += m.px(x, y) === 0 ? '#' : '.';
    return s;
  };
  m.edit('nota');
  m.keys(`${'z'.repeat(40)}\n`.repeat(15));
  m.ticks(3000);
  const unsaved = status();
  m.save();
  const failed = status();
  assert.notEqual(failed, unsaved);           // cambió el cartel de estado
  assert.ok((m.file('nota') ?? '').length < 615); // en el disco quedó incompleto
  // Con lugar en el disco, el mismo texto se guarda entero.
  m.keys(ESC);
  m.ticks(10);
  m.command('rm relleno');
  m.save();
  assert.equal(m.file('nota'), `${'z'.repeat(40)}\n`.repeat(15));
  assert.notEqual(status(), failed);
});
