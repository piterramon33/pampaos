import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boot } from './helpers.js';

const W = 320;
const H = 200;
const TICK = 20_000;
const DESK = 23;

// Una ventana de 100 por 50 con un botón, que cuenta por consola cada evento.
const APP = `func principal(args) {
  var e[3];
  var t;
  var v = ventana(100, 50, "Prueba");
  escribir_num(v);
  escribir_num(boton(v, 10, 30, 40, 12, "Hola", 7));
  vrect(v, 90, 40, 500, 500, 4);
  vrect(v, 0 - 50, 0 - 50, 55, 55, 2);
  vtexto(v, 96, 2, 0, "WWW");
  escribir(" listo\\n");
  mientras (1) {
    e[0] = 0; e[1] = 0; e[2] = 0;
    t = evento(v, e, 1);
    escribir("ev "); escribir_num(t); escribir(" "); escribir_num(e[1]); escribir(" "); escribir_num(e[2]); escribir("\\n");
    si (t < 0) { romper; }
  }
  escribir("fin\\n");
}`;

async function machine(pampa = { app: APP }) {
  const m = await boot({ pampa });
  const fb = m.system.symbols.FB_ADDR;
  m.px = (x, y) => m.cpu.m8[fb + y * W + x];
  m.guardsClean = () => m.cpu.m8.subarray(fb + W * H).every((b) => b === 0);
  m.ticks = (n) => m.cpu.run(n * TICK);
  m.click = (x, y) => {
    m.cpu.setMouse(x, y, 1);
    m.ticks(2);
    m.cpu.setMouse(x, y, 0);
    m.ticks(2);
  };
  m.mem = () => Number(/(\d+) bytes libres/.exec(m.command('mem'))[1]);
  // Lanza un programa en segundo plano y espera a que avise que está listo.
  m.start = (name = 'app') => {
    m.mark = m.out.length;
    for (const ch of `bg ${name}\n`) m.cpu.pushKey(ch.charCodeAt(0));
    m.until(' listo\n', 400_000_000);
    m.ticks(12); // un redibujo seguro
  };
  m.expect = (text) => {
    m.until(text);
    m.mark = m.out.length;
  };
  return m;
}

test('una ventana enciende la pantalla, muestra marco, título y contenido', async () => {
  const m = await machine();
  const before = m.mem();
  m.start();
  assert.match(m.out, /00 listo\n/);
  assert.ok(m.cpu.screen);
  assert.equal(m.px(0, 0), DESK);
  assert.equal(m.px(8, 16), 2);     // rectángulo que empezaba fuera de la ventana
  assert.equal(m.px(12, 16), 2);
  assert.equal(m.px(13, 16), 7);
  assert.equal(m.px(60, 30), 7);    // fondo del contenido
  assert.equal(m.px(107, 65), 4);   // rectángulo que se pasaba por abajo a la derecha
  assert.equal(m.px(108, 30), 1);   // borde derecho (ventana activa: azul)
  assert.equal(m.px(109, 30), DESK);
  assert.equal(m.px(60, 66), 1);    // borde de abajo
  assert.equal(m.px(60, 67), DESK);
  assert.equal(m.px(7, 5), 1);      // esquina del marco
  assert.equal(m.px(6, 5), DESK);
  assert.equal(m.px(60, 4), DESK);
  assert.equal(m.px(100, 8), 12);   // botón de cierre
  assert.equal(m.px(18, 46), 0);    // borde del botón "Hola"
  assert.equal(m.px(19, 47), 15);   // su cara
  // El título "Prueba" deja puntos blancos en la barra.
  let white = 0;
  for (let x = 10; x < 60; x++) for (let y = 7; y < 14; y++) white += m.px(x, y) === 15;
  assert.ok(white > 30, `título: ${white} puntos`);
  // El texto que se sale por la derecha de la ventana no pisa el marco.
  for (let y = 16; y < 28; y++) assert.equal(m.px(108, y), 1);
  assert.ok(m.guardsClean());
  m.command('matar 2');
  assert.equal(m.cpu.screen, null);
  assert.equal(m.mem(), before);
});

test('los clics llegan como eventos: en el contenido y en un botón', async () => {
  const m = await machine();
  m.start();
  m.mark = m.out.length;
  m.click(58, 26);
  m.expect('ev 1 50 10\n');
  m.click(28, 51);
  m.expect('ev 2 7 0\n');
  m.click(57, 57);                  // última fila y columna del botón
  m.expect('ev 2 7 0\n');
  m.click(58, 57);                  // un punto más allá ya es un clic común
  m.expect('ev 1 50 41\n');
  m.click(200, 150);                // afuera de toda ventana: nada
  m.click(7, 30);                   // en el borde: nada
  m.ticks(20);
  assert.equal(m.out.slice(m.mark), '');
  // Mantener apretado no repite el evento.
  m.cpu.setMouse(58, 26, 1);
  m.ticks(30);
  m.cpu.setMouse(58, 26, 0);
  m.ticks(2);
  m.expect('ev 1 50 10\n');
  m.ticks(20);
  assert.equal(m.out.slice(m.mark), '');
});

test('la ventana se arrastra por el título y no se puede perder de vista', async () => {
  const m = await machine();
  m.start();
  m.cpu.setMouse(20, 10, 1);        // agarra el título
  m.ticks(2);
  m.cpu.setMouse(120, 100, 1);
  m.ticks(12);
  assert.equal(m.px(108, 106), 2);  // la esquina del contenido se mudó
  assert.equal(m.px(60, 30), DESK);
  m.cpu.setMouse(319, 199, 1);      // la lleva contra la esquina
  m.ticks(12);
  m.cpu.setMouse(0, 0, 1);          // y contra la otra
  m.ticks(12);
  assert.ok(m.guardsClean());
  assert.equal(m.px(0, 0), 1);      // el título sigue a la vista
  m.cpu.setMouse(0, 0, 0);
  m.ticks(2);
  m.cpu.setMouse(150, 150, 0);      // suelta: mover el ratón ya no la arrastra
  m.ticks(12);
  assert.equal(m.px(0, 0), 1);
  // Sigue viva y recibe clics en su lugar nuevo (quedó en x = -12, y = 11).
  m.mark = m.out.length;
  m.click(20, 20);
  m.expect('ev 1 32 9\n');
});

test('el botón de cierre cierra la ventana aunque el programa no colabore', async () => {
  const m = await machine();
  const before = m.mem();
  m.start();
  m.mark = m.out.length;
  m.click(103, 10);
  m.expect('ev -1 0 0\nfin\n');
  m.ticks(5);
  assert.ok(!m.command('ps').includes('app'));
  assert.equal(m.cpu.screen, null);
  assert.equal(m.mem(), before);
});

test('matar al dueño mientras arrastra su ventana no deja nada colgado', async () => {
  const m = await machine();
  const before = m.mem();
  m.start();
  m.cpu.setMouse(20, 10, 1);
  m.ticks(2);
  m.cpu.setMouse(60, 60, 1);
  m.ticks(3);
  m.command('matar 2');
  assert.equal(m.cpu.screen, null);
  m.cpu.setMouse(200, 100, 1);
  m.ticks(20);
  m.cpu.setMouse(200, 100, 0);
  m.ticks(20);
  assert.equal(m.mem(), before);
  assert.ok(m.guardsClean());
  // Y se puede abrir otra enseguida.
  m.start();
  assert.equal(m.px(60, 30), 7);
});

test('dos ventanas: la de arriba tapa, y un clic trae la otra al frente', async () => {
  const m = await machine();
  m.start();                        // ventana 0 en (8, 16)
  m.start();                        // ventana 1 en (42, 38), arriba
  assert.equal(m.px(7, 30), 8);     // la primera pasó a tener marco gris
  assert.equal(m.px(142, 40), 1);   // borde derecho de la segunda, activa
  assert.equal(m.px(44, 40), 2);    // contenido de la segunda sobre la primera
  m.mark = m.out.length;
  m.click(12, 40);                  // parte visible de la primera
  m.expect('ev 1 4 24\n');
  m.ticks(12);
  assert.equal(m.px(7, 30), 1);     // ahora la activa es la primera
  assert.equal(m.px(142, 40), 8);
  assert.equal(m.px(44, 40), 7);    // y tapa a la segunda
  // Cerrar una deja la otra y la pantalla encendida.
  m.click(103, 10);
  m.expect('fin\n');
  m.ticks(12);
  assert.ok(m.cpu.screen);
  assert.equal(m.px(12, 20), DESK);
  assert.equal(m.px(142, 40), 1);
});

test('las llamadas de ventana revisan número, dueño, tamaños y punteros', async () => {
  const src = `func principal() {
    var e[3];
    var v;
    escribir_num(ventana(23, 50, "a")); escribir_num(ventana(301, 50, "a"));
    escribir_num(ventana(50, 7, "a")); escribir_num(ventana(50, 171, "a"));
    escribir_num(ventana(0 - 5, 0 - 5, "a")); escribir_num(ventana(50, 50, 0x7FFFFFF0));
    escribir_num(ventana(50, 50, "un titulo demasiado largo"));
    escribir(" ");
    escribir_num(vrect(0, 0, 0, 5, 5, 1)); escribir_num(vrect(1, 0, 0, 5, 5, 1));
    escribir_num(vrect(6, 0, 0, 5, 5, 1)); escribir_num(vrect(0 - 1, 0, 0, 5, 5, 1));
    escribir_num(vtexto(1, 0, 0, 1, "x")); escribir_num(boton(1, 0, 0, 20, 10, "x", 1));
    escribir_num(evento(1, e, 0)); escribir_num(cerrar_ventana(1)); escribir_num(cerrar_ventana(0));
    escribir(" ");
    v = ventana(60, 40, "mia");
    escribir_num(v);
    escribir_num(boton(v, 0, 0, 7, 10, "x", 1)); escribir_num(boton(v, 0, 0, 20, 8, "x", 1));
    escribir_num(boton(v, 41, 0, 20, 10, "x", 1)); escribir_num(boton(v, 0, 31, 20, 10, "x", 1));
    escribir_num(boton(v, 0 - 1, 0, 20, 10, "x", 1)); escribir_num(boton(v, 0, 0, 61, 10, "x", 1));
    escribir_num(boton(v, 40, 30, 20, 10, "x", 1));
    escribir_num(evento(v, 0x7FFFFFF0, 0)); escribir_num(evento(v, e, 0));
    escribir_num(vtexto(v, 0, 0, 1, 0x7FFFFFF0));
    escribir_num(pantalla(1));
    escribir_num(cerrar_ventana(v)); escribir_num(cerrar_ventana(v)); escribir_num(vrect(v, 0, 0, 5, 5, 1));
    escribir_num(pantalla(1)); escribir_num(ventana(60, 40, "no")); escribir_num(pantalla(0));
    escribir("\\n");
  }`;
  const m = await machine({ app: APP, prog: src });
  const before = m.mem();
  m.start();                        // la ventana 0 es de otro proceso
  const out = m.command('prog', 400_000_000);
  assert.match(out, /\n-1-1-1-1-1-1-1 -1-1-1-1-1-1-1-1-1 1-1-1-1-1-1-10-10-1-10-1-1-11-1\n/); // al final: con la ventana ajena abierta se pueden abrir más, pero no pedir la pantalla
  m.command('matar 2');
  assert.equal(m.mem(), before);
});

test('hasta 6 ventanas y 8 botones por ventana; al terminar se devuelve todo', async () => {
  const src = `func principal() {
    var i = 0;
    var v;
    mientras (i < 7) { v = ventana(300, 170, "w"); escribir_num(v); i = i + 1; }
    i = 0;
    mientras (i < 9) { escribir_num(boton(0, i * 20, 0, 18, 10, "b", i)); i = i + 1; }
    escribir("\\n");
  }`;
  const m = await machine({ prog: src });
  const before = m.mem();
  assert.match(m.command('prog', 400_000_000), /\n012345-100000000-1\n/);
  assert.equal(m.cpu.screen, null);
  assert.equal(m.mem(), before);
  assert.ok(m.guardsClean());
});

test('con una ventana abierta, dibujo no puede tomar la pantalla', async () => {
  const m = await machine();
  m.start();
  assert.match(m.command('dibujo'), /la pantalla esta ocupada/);
  assert.equal(m.px(60, 30), 7);
});

test('rearmar la pantalla entera con seis ventanas cuesta un tiempo acotado', async () => {
  const src = `func principal() {
    var i = 0;
    var e[3];
    mientras (i < 6) { ventana(300, 170, "w"); i = i + 1; }
    escribir(" listo\\n");
    evento(0, e, 1);
  }`;
  const m = await machine({ prog: src });
  m.start('prog');
  m.cpu.setMouse(200, 120, 1);      // agarra el título de la de arriba, que está en (178, 126)
  m.ticks(2);
  m.cpu.setMouse(210, 130, 1);      // arrastrar obliga a rearmar todo
  const from = m.cpu.instructions;
  m.ticks(200);                     // mientras tanto todos los procesos esperan
  const cost = m.cpu.instructions - from;
  assert.equal(m.px(187, 150), 1);   // se movió: ahí está ahora su borde izquierdo
  assert.ok(cost < 450_000, `rearmar costó ${cost} instrucciones`);
  assert.ok(m.guardsClean());
});

test('contador: los botones cambian el número y Cero lo vuelve al principio', async () => {
  const m = await machine({});
  const fb = m.system.symbols.FB_ADDR;
  // El cartel del número: contenido en (8, 16), cartel de 112 por 16 desde (4, 4).
  const label = () => {
    let s = '';
    for (let y = 20; y < 36; y++) s += Array.from(m.cpu.m8.subarray(fb + y * W + 12, fb + y * W + 124)).join('');
    return s;
  };
  m.command('bg contador');
  m.ticks(40);
  const zero = label();
  assert.ok(zero.includes('0') && zero.includes('15'));
  m.click(8 + 50, 16 + 30);         // "+"
  m.ticks(40);
  const one = label();
  assert.notEqual(one, zero);
  m.click(8 + 50, 16 + 30);
  m.ticks(40);
  assert.notEqual(label(), one);
  m.click(8 + 10, 16 + 30);         // "-": vuelve a 1
  m.ticks(40);
  assert.equal(label(), one);
  m.click(8 + 90, 16 + 30);         // "Cero"
  m.ticks(40);
  assert.equal(label(), zero);
  m.click(8 + 115, 10);             // cierre
  m.ticks(10);
  assert.ok(!m.command('ps').includes('contador'));
  assert.equal(m.cpu.screen, null);
});

test('reloj: se actualiza solo y termina cuando le cierran la ventana', async () => {
  const m = await machine({});
  const fb = m.system.symbols.FB_ADDR;
  const shot = () => Array.from(m.cpu.m8.subarray(fb + 30 * W, fb + 40 * W)).join('');
  m.command('bg reloj');
  m.ticks(40);
  const a = shot();
  m.ticks(150);
  assert.notEqual(shot(), a);
  m.click(8 + 50, 16 + 30);         // un clic deja un punto rojo
  m.ticks(40);
  assert.equal(m.cpu.m8[fb + 46 * W + 58], 4);
  m.click(8 + 91, 10);
  m.ticks(10);
  assert.ok(!m.command('ps').includes('reloj'));
  assert.equal(m.cpu.screen, null);
});

test('Ctrl+C sobre un programa con ventana en primer plano la cierra y devuelve la memoria', async () => {
  const m = await machine({});
  const before = m.mem();
  for (const ch of 'contador\n') m.cpu.pushKey(ch.charCodeAt(0));
  m.ticks(60);
  assert.ok(m.cpu.screen);
  m.mark = m.out.length;
  m.cpu.pushKey(3);
  m.until((s) => s.endsWith('pampa> '));
  assert.equal(m.cpu.screen, null);
  assert.equal(m.mem(), before);
});
