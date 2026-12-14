// Lo que hace falta para un juego: dibujos (sprites), mando, reloj, cuadro
// retenido, el motor (os/lib/motor.pampa) y el juego de muestra (tero).

import test from 'node:test';
import assert from 'node:assert/strict';
import { boot } from './helpers.js';
import { CYCLES_PER_MS, PAD } from '../src/isa.js';

const W = 320;
const H = 200;

// El juego saca su azar del reloj al empezar, asi que cada instante de arranque
// es otra partida, y cualquier cambio en lo que tarda el arranque la cambia.
// Las pruebas que juegan con un jugador simple no ganan todas las partidas:
// alcanza con que salga bien una de varias.
async function anySeed(play) {
  const errors = [];
  for (const delay of [0, 1, 2, 3, 5, 8, 13, 21]) {
    try {
      await play(delay);
      return;
    } catch (e) {
      if (!(e instanceof assert.AssertionError)) throw e;
      errors.push(delay + ' ms: ' + e.message);
    }
  }
  assert.fail('ninguna partida salio bien:\n' + errors.join('\n'));
}

// Escribe una orden sin esperar a que vuelva el prompt.
const type = (m, line) => {
  m.mark = m.out.length;
  for (const ch of line + '\n') m.cpu.pushKey(ch.charCodeAt(0));
};
const ms = (m, n) => m.step(n * CYCLES_PER_MS);
// Lanza un programa con bg y espera a que el programa escriba "wait" (que
// puede salir antes o despues del prompt). Devuelve su pid.
const background = (m, name, wait) => {
  type(m, `bg ${name}`);
  const out = m.until((s) => s.includes('pampa> ') && s.includes(wait));
  return /pid (\d+)/.exec(out)[1];
};
const colors = (screen, from = 0, to = screen.length) => {
  const seen = new Set();
  for (let i = from; i < to; i++) seen.add(screen[i]);
  return [...seen].sort((a, b) => a - b);
};

// ---------------------------------------------------------------
// sprite
// ---------------------------------------------------------------

// x, y, ancho, alto, escala. Hay de todo: enteros en la pantalla, cortados
// por cada borde, afuera del todo, y uno que entra justo.
const CASES = [
  [10, 10, 8, 8, 1], [40, 20, 8, 8, 2], [100, 30, 7, 5, 3], [200, 40, 32, 32, 4],
  [-5, 60, 8, 8, 2], [310, 100, 8, 8, 2], [150, -7, 16, 9, 3], [300, 190, 32, 32, 1],
  [250, 180, 13, 11, 4], [-200, -200, 8, 8, 1], [0, 0, 1, 1, 1], [192, 72, 32, 32, 4],
  [-3, -3, 5, 5, 4], [60, 120, 32, 1, 2], [20, 130, 1, 32, 2],
];
const pixel = (i) => { const v = (i * 37 + 11) % 251; return v % 4 === 0 ? 0 : v; };

test('sprite: escalas, puntos transparentes y recorte, igual que el dibujo hecho a mano', async () => {
  const source = String.raw`
    var d[256];
    func principal() {
      var i = 0;
      var v;
      pantalla(1);
      rect(0, 0, 320, 200, 5);
      mientras (i < 1024) {
        v = (i * 37 + 11) % 251;
        si (v % 4 == 0) { v = 0; }
        ponerbyte(d, i, v);
        i = i + 1;
      }
      ${CASES.map((c) => `escribir_num(sprite(${c[0]}, ${c[1]}, ${c[2]}, ${c[3]}, d, ${c[4]}));`).join('\n')}
      escribir(" listo\n");
      mientras (1) { dormir(1000); }
    }`;
  const m = await boot({ pampa: { prog: source } });
  type(m, 'prog');
  const out = m.until('listo');
  assert.match(out, new RegExp(`${'0'.repeat(CASES.length)} listo`));

  const want = new Uint8Array(W * H).fill(5);
  for (const [x, y, w, h, s] of CASES) {
    for (let r = 0; r < h; r++) {
      for (let c = 0; c < w; c++) {
        const v = pixel(r * w + c);
        if (!v) continue;
        for (let dy = 0; dy < s; dy++) {
          for (let dx = 0; dx < s; dx++) {
            const px = x + c * s + dx;
            const py = y + r * s + dy;
            if (px >= 0 && px < W && py >= 0 && py < H) want[py * W + px] = v;
          }
        }
      }
    }
  }
  assert.deepEqual(Buffer.from(m.cpu.screen), Buffer.from(want));
});

test('sprite, mando, presentar y dormir rechazan lo que no corresponde y la máquina sigue', async () => {
  const source = String.raw`
    var d[256];
    func n(v) { escribir_num(v); escribir(" "); }
    func principal() {
      n(sprite(0, 0, 8, 8, d, 1));       // sin la pantalla
      n(presentar(1));
      n(mando(0));                       // no lo tiene
      n(mando(2));
      pantalla(1);
      n(sprite(0, 0, 0, 8, d, 1));
      n(sprite(0, 0, 33, 8, d, 1));
      n(sprite(0, 0, 8, 0, d, 1));
      n(sprite(0, 0, 8, 33, d, 1));
      n(sprite(0, 0, 8, -1, d, 1));
      n(sprite(0, 0, 8, 8, d, 0));
      n(sprite(0, 0, 8, 8, d, 5));
      n(sprite(40000, 0, 8, 8, d, 1));
      n(sprite(0, -40000, 8, 8, d, 1));
      n(sprite(0x7fffffff, 0x7fffffff, 8, 8, d, 4));
      n(sprite(0, 0, 8, 8, 0x7ffffff0, 1));
      n(sprite(0, 0, 8, 8, 0 - 4, 1));
      n(sprite(0, 0, 32, 32, 32760, 1)); // se pasa del final de su memoria
      n(sprite(0, 0, 8, 8, 0x100000, 1));
      n(presentar(2));
      n(presentar(0 - 1));
      n(dormir(0));
      n(dormir(0 - 5));
      n(sprite(0, 0, 8, 8, d, 1));       // y una que si
      n(presentar(1));
      n(presentar(0));
      escribir("fin\n");
    }`;
  const m = await boot({ pampa: { prog: source } });
  const out = m.command('prog');
  assert.match(out, new RegExp(`${'-1 '.repeat(20)}0 0 0 0 0 fin`));
  assert.match(m.command('hola'), /Hola/i);
});

// ---------------------------------------------------------------
// presentar: el cuadro retenido
// ---------------------------------------------------------------

test('presentar retiene el cuadro: lo que se dibuja después no se ve hasta el siguiente', async () => {
  const source = String.raw`
    func principal() {
      pantalla(1);
      rect(0, 0, 320, 200, 4);
      presentar(1);
      rect(0, 0, 320, 200, 2);
      escribir("a\n");
      leer_tecla();
      presentar(1);
      rect(0, 0, 320, 200, 9);
      escribir("b\n");
      leer_tecla();
      presentar(0);
      escribir("c\n");
      leer_tecla();
    }`;
  const m = await boot({ pampa: { prog: source } });
  type(m, 'prog');
  m.until('a\n');
  assert.deepEqual(colors(m.cpu.screen), [4]);
  assert.equal(m.cpu.frames, 1);
  m.cpu.pushKey(32);
  m.until('b\n');
  assert.deepEqual(colors(m.cpu.screen), [2]);
  assert.equal(m.cpu.frames, 2);
  m.cpu.pushKey(32);
  m.until('c\n');
  assert.deepEqual(colors(m.cpu.screen), [9]);
  assert.equal(m.cpu.videoSync, false);
  m.cpu.pushKey(32);
  m.until((s) => s.endsWith('pampa> '));
});

test('el cuadro retenido se suelta cuando el programa termina, lo matan o se rompe, y al reiniciar', async () => {
  const sale = 'func principal() { pantalla(1); rect(0, 0, 320, 200, 4); presentar(1); }';
  const queda = String.raw`func principal() { pantalla(1); presentar(1); escribir("ya\n"); mientras (1) { dormir(1000); } }`;
  const rompe = 'func principal() { pantalla(1); presentar(1); ponerbyte(0x100000, 0, 1); }';
  const m = await boot({ pampa: { sale, queda, rompe } });

  m.command('sale');
  assert.equal(m.cpu.videoSync, false);

  const pid = background(m, 'queda', 'ya\n');
  assert.equal(m.cpu.videoSync, true);
  m.command(`matar ${pid}`);
  assert.equal(m.cpu.videoSync, false);

  m.command('rompe');
  assert.equal(m.cpu.videoSync, false);
  assert.doesNotMatch(m.command('ps'), /rompe|queda|sale/);

  background(m, 'queda', 'ya\n');
  assert.equal(m.cpu.videoSync, true);
  m.cpu.reset();
  assert.equal(m.cpu.videoSync, false);
});

// ---------------------------------------------------------------
// mando
// ---------------------------------------------------------------

const MIRA = String.raw`
  func principal() {
    var a = 0 - 1;
    var b;
    mientras (1) {
      b = mando(1);
      si (b != a) { escribir_num(b); escribir(" "); a = b; }
      si (b & 128) { romper; }
      dormir(5);
    }
    mando(0);
    escribir("fin\n");
  }`;

test('mando: el programa ve los botones, y mientras lo tiene las teclas no llegan a la terminal', async () => {
  const m = await boot({ pampa: { mira: MIRA } });
  type(m, 'mira');
  m.until('0 ');
  m.cpu.setPad(PAD.LEFT | PAD.A);
  m.until('17 ');
  m.cpu.setPad(PAD.RIGHT | PAD.UP | PAD.DOWN | PAD.B | PAD.START);
  m.until('110 ');
  for (const ch of 'ls\n') m.cpu.pushKey(ch.charCodeAt(0));
  ms(m, 100);
  m.cpu.setPad(PAD.QUIT);
  const out = m.until((s) => s.endsWith('pampa> '));
  m.cpu.setPad(0);
  assert.match(out, /128 fin/);
  assert.doesNotMatch(out, /hola|ls\n/);
  ms(m, 100);
  assert.match(m.command('tics'), /tics desde/);
  assert.doesNotMatch(m.out, /fib/, 'el "ls" escrito durante el juego no se tiene que ejecutar');
});

test('mando: es de un solo programa a la vez', async () => {
  const otro = String.raw`func principal() { dormir(300); escribir_num(mando(1)); escribir(" otro\n"); }`;
  const m = await boot({ pampa: { mira: MIRA, otro } });
  m.command('bg otro');
  type(m, 'mira');
  m.until('-1 otro');
  m.cpu.setPad(PAD.QUIT);
  m.until((s) => s.endsWith('pampa> '));
  m.cpu.setPad(0);
});

test('mando: Ctrl+C corta al programa que lo tiene, en primer plano o con bg, y si se rompe queda libre', async () => {
  const cuelga = String.raw`func principal() { mando(1); escribir("ya\n"); mientras (1) { } }`;
  const rompe = 'func principal() { mando(1); ponerbyte(0x100000, 0, 1); }';
  const uno = String.raw`func principal() { escribir_num(mando(1)); escribir(" uno\n"); }`;
  const m = await boot({ pampa: { cuelga, rompe, uno } });

  type(m, 'cuelga');
  m.until('ya\n');
  for (const ch of 'hola\n') m.cpu.pushKey(ch.charCodeAt(0));
  ms(m, 50);
  m.cpu.pushKey(3);
  m.until((s) => s.endsWith('pampa> '));
  assert.doesNotMatch(m.command('ps'), /cuelga/);

  background(m, 'cuelga', 'ya\n');
  m.cpu.pushKey(3);
  ms(m, 50);
  assert.doesNotMatch(m.command('ps'), /cuelga/);

  m.command('rompe');
  assert.match(m.command('uno'), /0 uno/);
  assert.match(m.command('uno'), /0 uno/); // y al terminar sin devolverlo, tambien
});

// ---------------------------------------------------------------
// milis y dormir
// ---------------------------------------------------------------

const DUERME = String.raw`
  func numero(p) {
    var v = 0;
    var i = 0;
    var menos = 0;
    si (byte(p, 0) == '-') { menos = 1; i = 1; }
    mientras (byte(p, i) >= '0' && byte(p, i) <= '9') { v = v * 10 + byte(p, i) - '0'; i = i + 1; }
    si (menos) { v = 0 - v; }
    devolver v;
  }
  func principal(arg) {
    var t = milis();
    escribir("va\n");
    dormir(numero(arg));
    escribir_num(milis() - t);
    escribir(" ms\n");
  }`;
const slept = (out) => Number(/(\d+) ms/.exec(out)[1]);

test('dormir espera lo pedido, ni menos ni mucho más; con 0 o menos vuelve enseguida', async () => {
  const m = await boot({ pampa: { duerme: DUERME } });
  for (const n of [1, 20, 500, 3000]) {
    const t = slept(m.command(`duerme ${n}`));
    assert.ok(t >= n && t <= n + 4, `dormir(${n}) tardó ${t}`);
  }
  assert.ok(slept(m.command('duerme 0')) <= 2);
  assert.ok(slept(m.command('duerme -700')) <= 2);
});

test('dormir no gasta procesador, una tecla no lo corta y el máximo es un minuto', async () => {
  const m = await boot({ pampa: { duerme: DUERME } });
  type(m, 'duerme 2000');
  m.until('va\n');
  ms(m, 100);
  const before = m.cpu.instructions;
  ms(m, 1000);
  const used = m.cpu.instructions - before;
  assert.ok(used < 1000 * CYCLES_PER_MS / 10, `durmiendo usó ${used} instrucciones en un segundo`);
  m.cpu.pushKey(120);
  const t = slept(m.until((s) => /ms\n/.test(s)));
  assert.ok(t >= 2000 && t <= 2004, `tardó ${t}`);
  m.until((s) => s.endsWith('pampa> x'));
  m.cpu.pushKey(8);

  const long = slept(m.command('duerme 9999999', 2_000_000_000));
  assert.ok(long >= 60000 && long <= 60004, `tardó ${long}`);
});

test('varios programas duermen a la vez y cada uno despierta a su hora', async () => {
  const source = String.raw`
    func principal(arg) {
      var n = (byte(arg, 0) - '0') * 100;
      dormir(n);
      escribir_car(byte(arg, 0));
    }`;
  const m = await boot({ pampa: { d: source } });
  m.command('bg d 5');
  m.command('bg d 2');
  m.command('bg d 8');
  m.command('bg d 3');
  m.mark = m.out.length;
  ms(m, 1000);
  assert.equal(m.out.slice(m.mark).replace(/[^0-9]/g, ''), '2358');
});

// ---------------------------------------------------------------
// El motor
// ---------------------------------------------------------------

const PASTO = '..........a...........................a..........a..............';
const MURO = '66666666600000066000000660000006600000066000000660000006666666666';
const BICHO = '..cccc...cccccc.ccfccfccccccccccc0cccc0ccc0000cc.cccccc...cccc..';
const OTRO = 'e......e.e....e...e..e.....ee......ee.....e..e...e....e.e......e';

test('motor: choques con las baldosas, toques entre personajes, azar y límites', async () => {
  const source = String.raw`
    #usar motor
    var d[16];
    func n(v) { escribir_num(v); escribir(" "); }
    func principal() {
      var a;
      var b;
      var i = 0;
      var pasos = 0;
      var visto = 0;
      var mal = 0;
      var v;
      m_iniciar(20);
      m_dibujo(d, "${BICHO}");
      m_baldosa(0, "${PASTO}", 2, 0);
      m_baldosa(1, "${MURO.slice(0, 64)}", 6, 1);
      m_poner(5, 5, 1);
      n(m_que(5, 5)); n(m_que(4, 5)); n(m_que(20, 0)); n(m_que(0, 0 - 1));
      // Camina hacia la derecha de a 4 hasta que la baldosa dura lo frena.
      a = m_crear(d, 48, 80);
      p_vx[a] = 4;
      mientras (m_mover(a) == 0) { pasos = pasos + 1; }
      n(pasos); n(p_x[a]); n(m_mover(a));
      // En diagonal contra el piso del mapa: frena solo en vertical.
      p_x[a] = 100; p_y[a] = 170; p_vx[a] = 2; p_vy[a] = 3;
      m_mover(a); m_mover(a); m_mover(a);
      n(m_mover(a)); n(p_x[a]); n(p_y[a]);
      // Y contra el rincon de arriba a la izquierda: las dos.
      p_x[a] = 0; p_y[a] = 0; p_vx[a] = 0 - 5; p_vy[a] = 0 - 5;
      n(m_mover(a)); n(p_x[a]); n(p_y[a]);
      // Dos personajes se tocan a menos de 12 puntos.
      b = m_crear(d, 11, 0);
      n(m_tocan(a, b));
      p_x[b] = 12; n(m_tocan(a, b));
      p_x[b] = 0; p_y[b] = 0 - 11; n(m_tocan(a, b));
      p_y[b] = 12; n(m_tocan(a, b));
      p_y[b] = 0; m_quitar(b); n(m_tocan(a, b));
      // Entran 16 y ni uno mas.
      mientras (i < 20) { v = m_crear(d, 0, 0); i = i + 1; }
      n(v);
      // El azar no se sale de lo pedido y da todos los valores.
      i = 0;
      mientras (i < 2000) {
        v = m_azar(6);
        si (v < 0 || v > 5) { mal = mal + 1; }
        visto = visto | (1 << v);
        i = i + 1;
      }
      n(mal); n(visto); n(m_azar(0)); n(m_azar(1));
      m_terminar();
      escribir("fin\n");
    }`;
  const m = await boot({ pampa: { prog: source } });
  const out = m.command('prog');
  assert.match(out, /^prog\n1 0 -1 -1 4 64 1 2 108 176 3 0 0 1 0 1 0 0 -1 0 63 0 0 fin/);
});

// Un programa que mueve de todo durante 120 cuadros. Con "t" repinta el mapa
// entero en cada cuadro; sin nada, solo lo que cambio. Tienen que dar igual.
const RASTROS = String.raw`
  #usar motor
  var d1[16];
  var d2[16];
  func principal(arg) {
    var todo = byte(arg, 0) == 't';
    var n = 0;
    var i;
    var r;
    m_iniciar(20);
    m_dibujo(d1, "${BICHO}");
    m_dibujo(d2, "${OTRO}");
    m_baldosa(0, "${PASTO}", 2, 0);
    m_baldosa(1, "${MURO.slice(0, 64)}", 6, 1);
    m_baldosa(2, "${OTRO}", 1, 0);
    i = 0;
    mientras (i < 240) {
      si (i % 7 == 3) { m_poner(i % 20, i / 20, 2); }
      si (i < 20 || i >= 220 || i % 20 == 0 || i % 20 == 19) { m_poner(i % 20, i / 20, 1); }
      i = i + 1;
    }
    m_poner(8, 6, 1); m_poner(12, 4, 1); m_poner(3, 9, 1);
    i = 0;
    mientras (i < 10) {
      r = m_crear(d1, 24 + i * 28, 20 + (i % 4) * 40);
      p_vx[r] = (i % 5) - 2;
      p_vy[r] = (i % 3) * 2 - 2;
      si (i % 2) { p_dib[r] = d2; }
      i = i + 1;
    }
    mientras (n < 120) {
      i = 0;
      mientras (i < 10) {
        si (p_usa[i]) {
          r = m_mover(i);
          si (r & 1) { p_vx[i] = 0 - p_vx[i]; }
          si (r & 2) { p_vy[i] = 0 - p_vy[i]; }
        }
        i = i + 1;
      }
      si (n == 30) { m_quitar(3); }
      si (n == 40) { p_ve[2] = 0; }
      si (n == 55) { p_ve[2] = 1; p_dib[1] = d1; }
      si (n == 60) { m_poner(5, 5, 1); m_poner(6, 5, 0); }
      si (n == 70) { p_x[4] = 200; p_y[4] = 100; }
      si (n == 80) { r = m_crear(d2, 150, 150); p_vx[r] = 3; }
      si (todo) { m_repintar(); }
      m_cuadro();
      n = n + 1;
    }
    escribir("listo\n");
    mientras (1) { dormir(1000); }
  }`;

test('motor: repintar solo lo que cambió no deja rastros (da igual que repintar todo)', async () => {
  const screens = [];
  for (const arg of ['', ' t']) {
    const m = await boot({ pampa: { prog: RASTROS } });
    type(m, `prog${arg}`);
    m.until('listo', 400_000_000);
    assert.equal(m.cpu.frames, 120);
    screens.push(Buffer.from(m.cpu.screen));
  }
  assert.deepEqual(screens[0], screens[1]);
  const seen = colors(screens[0], 0, W * 192);
  for (const c of [1, 2, 6, 10, 12, 14]) assert.ok(seen.includes(c), `falta el color ${c}`);
});

test('motor: m_recien cuenta una vez cada apretada, y Esc termina el bucle', async () => {
  const source = String.raw`
    #usar motor
    func principal() {
      var veces = 0;
      var tenido = 0;
      m_iniciar(20);
      escribir("ya\n");
      mientras (m_cuadro()) {
        veces = veces + m_recien(16);
        tenido = tenido + m_apretado(16);
      }
      m_terminar();
      escribir_num(veces);
      escribir(" ");
      escribir_num(tenido > 20);
      escribir(" fin\n");
    }`;
  const m = await boot({ pampa: { prog: source } });
  type(m, 'prog');
  m.until('ya\n');
  for (let i = 0; i < 3; i++) {
    m.cpu.setPad(PAD.A);
    ms(m, 300);
    m.cpu.setPad(0);
    ms(m, 200);
  }
  m.cpu.setPad(PAD.QUIT);
  const out = m.until((s) => s.endsWith('pampa> '));
  m.cpu.setPad(0);
  assert.match(out, /3 1 fin/);
  assert.equal(m.cpu.videoSync, false);
});

// ---------------------------------------------------------------
// tero, el juego de muestra
// ---------------------------------------------------------------

// Avanza como la pagina: en cada cuadro del navegador el reloj salta "paso"
// milisegundos y la maquina corre hasta quedar esperando o gastar su parte.
function browser(m, { paso = 1000 / 60, budget = 150_000 } = {}) {
  let now = m.cpu.clock();
  m.cpu.clock = () => Math.floor(now);
  return (frames) => {
    for (let f = 0; f < frames; f++) {
      now += paso;
      const from = m.cpu.instructions;
      do m.cpu.run(50_000); while (!m.cpu.waiting && m.cpu.instructions - from < budget);
    }
  };
}

test('tero: entra en el disco con lugar de sobra y cada cuadro cuesta poco', async () => {
  const m = await boot();
  assert.ok(m.system.programs.tero.length < 24_000, `tero ocupa ${m.system.programs.tero.length} bytes`);
  type(m, 'tero');
  const start = m.cpu.instructions;
  while (m.cpu.frames < 1) m.step(10_000);
  assert.ok(m.cpu.instructions - start < 1_500_000, 'el arranque es demasiado caro');
  const pads = [PAD.RIGHT, PAD.DOWN, PAD.LEFT, PAD.UP, PAD.RIGHT | PAD.A, PAD.DOWN | PAD.LEFT, 0];
  let worst = 0;
  for (let k = 0; k < 900; k++) {
    m.cpu.setPad(pads[Math.floor(k / 40) % pads.length]);
    const frame = m.cpu.frames;
    const from = m.cpu.instructions;
    while (m.cpu.frames === frame) m.step(2_000);
    worst = Math.max(worst, m.cpu.instructions - from);
  }
  // La pagina le da a la maquina unas 150 mil instrucciones por cuadro del navegador.
  assert.ok(worst < 120_000, `un cuadro costó ${worst} instrucciones`);
  // 900 cuadros de 33 ms.
  const t = m.cpu.clock();
  assert.ok(t > 29_000 && t < 31_000, `900 cuadros tardaron ${t} ms`);
});

test('tero: en la página va a 30 cuadros por segundo', async () => {
  const m = await boot();
  const advance = browser(m);
  type(m, 'tero');
  advance(60);
  const from = m.cpu.frames;
  advance(600); // diez segundos
  const shown = m.cpu.frames - from;
  assert.ok(shown >= 290 && shown <= 310, `mostró ${shown} cuadros en diez segundos`);
});

test('tero: si la máquina anfitriona es lenta o el reloj salta, el juego sigue y Esc lo termina', async () => {
  const m = await boot();
  let paso = 100;
  let now = 0;
  m.cpu.clock = () => Math.floor(now);
  const advance = (frames) => {
    for (let f = 0; f < frames; f++) {
      now += paso;
      const from = m.cpu.instructions;
      do m.cpu.run(20_000); while (!m.cpu.waiting && m.cpu.instructions - from < 60_000);
    }
  };
  type(m, 'tero');
  advance(100);
  const a = m.cpu.frames;
  assert.ok(a > 20, `con el anfitrión lento mostró ${a} cuadros`);
  advance(100);
  assert.ok(m.cpu.frames - a > 50);

  now += 3_600_000; // la pagina estuvo una hora en pausa
  paso = 1000 / 60;
  const b = m.cpu.frames;
  advance(120);
  assert.ok(m.cpu.frames - b >= 55 && m.cpu.frames - b <= 65, `después de la pausa mostró ${m.cpu.frames - b} cuadros en dos segundos`);

  m.cpu.setPad(PAD.QUIT);
  advance(30);
  m.cpu.setPad(0);
  advance(30);
  assert.match(m.out, /tero: juntaste \d+ huevos\npampa> $/);
  assert.equal(m.cpu.videoSync, false);
});

test('tero: los zorros lo alcanzan si se queda quieto, el juego termina y espacio lo empieza otra vez', async () => {
  const m = await boot();
  type(m, 'tero');
  m.until('Esc sale\n');
  const hud = () => colors(m.cpu.screen, W * 192);
  const over = () => hud().includes(12);
  let seconds = 0;
  while (!over() && seconds < 600) { ms(m, 1000); seconds++; }
  assert.ok(over(), 'en diez minutos sin moverse no perdió');
  // El campo sigue dibujado y sin basura: solo los colores del juego.
  const field = colors(m.cpu.screen, 0, W * 192);
  assert.deepEqual(field.filter((c) => ![2, 6, 7, 8, 10, 12, 14, 15, 16].includes(c)), []);

  m.cpu.setPad(PAD.A);
  ms(m, 200);
  m.cpu.setPad(0);
  ms(m, 200);
  assert.ok(!over(), 'espacio no empezó otra partida');

  m.cpu.pushKey(3); // Ctrl+C tambien lo corta
  m.until((s) => s.endsWith('pampa> '));
  assert.equal(m.cpu.videoSync, false);
  assert.match(m.command('hola'), /Hola/i);
});

test('tero: jugando con el mando el tero llega hasta los huevos y los junta', () => anySeed(async (delay) => {
  const m = await boot();
  m.cpu.run(delay * CYCLES_PER_MS);
  type(m, 'tero');
  m.until('Esc sale\n');
  // Un jugador que mira la pantalla: el unico gris del campo es el tero y
  // el unico amarillo es la pinta del huevo. Camina derecho hacia el huevo.
  const find = (color) => {
    const i = m.cpu.screen.indexOf(color);
    return i < 0 || i >= W * 192 ? null : [i % W, Math.floor(i / W)];
  };
  const over = () => colors(m.cpu.screen, W * 192).includes(12);
  for (let k = 0; k < 2400 && !over(); k++) {
    const me = find(7);
    const egg = find(14);
    let pad = 0;
    if (me && egg) {
      const dx = (egg[0] - 8) - (me[0] - 6);
      const dy = (egg[1] - 4) - (me[1] - 2);
      if (dx > 2) pad |= PAD.RIGHT;
      if (dx < -2) pad |= PAD.LEFT;
      if (dy > 2) pad |= PAD.DOWN;
      if (dy < -2) pad |= PAD.UP;
    }
    m.cpu.setPad(pad);
    ms(m, 33);
  }
  m.cpu.setPad(PAD.QUIT);
  const out = m.until((s) => s.endsWith('pampa> '));
  m.cpu.setPad(0);
  const eggs = Number(/juntaste (\d+) huevos/.exec(out)[1]);
  assert.ok(eggs >= 3, `junto ${eggs} huevos`);
}));

// ---------------------------------------------------------------
// Con la carga maxima
// ---------------------------------------------------------------

const CARGA = String.raw`
  #usar motor
  var d[16];
  func principal() {
    var i = 0;
    var r;
    var n = 0;
    m_iniciar(33);
    m_dibujo(d, "${BICHO}");
    m_baldosa(0, "${PASTO}", 2, 0);
    mientras (i < 16) {
      r = m_crear(d, 8 + i * 18, 10 + (i % 5) * 30);
      p_vx[r] = 1 + i % 3;
      p_vy[r] = 1 + i % 2;
      i = i + 1;
    }
    mientras (m_cuadro()) {
      i = 0;
      mientras (i < 16) {
        r = m_mover(i);
        si (r & 1) { p_vx[i] = 0 - p_vx[i]; }
        si (r & 2) { p_vy[i] = 0 - p_vy[i]; }
        i = i + 1;
      }
      rect(0, 192, 320, 8, 0);
      texto(2, 192, 14, "CUADRO");
      m_num(44, 192, 15, n);
      n = n + 1;
    }
    m_terminar();
  }`;

// Cuanto cuesta cada cuadro, en instrucciones.
function frameCosts(m, frames, pad = () => 0) {
  const costs = [];
  for (let k = 0; k < frames; k++) {
    m.cpu.setPad(pad(k));
    const frame = m.cpu.frames;
    const from = m.cpu.instructions;
    while (m.cpu.frames === frame) m.step(2_000);
    costs.push(m.cpu.instructions - from);
  }
  return costs;
}

test('motor: con los 16 personajes moviéndose a la vez entra en un cuadro y mantiene el ritmo', async () => {
  let m = await boot({ pampa: { carga: CARGA } });
  type(m, 'carga');
  while (m.cpu.frames < 2) m.step(10_000);
  const worst = Math.max(...frameCosts(m, 300));
  // Un cuadro de 33 ms son dos cuadros del navegador: unas 300 mil instrucciones.
  assert.ok(worst < 260_000, `un cuadro costó ${worst} instrucciones`);
  // Y ningun personaje pisa la franja del marcador.
  const strip = colors(m.cpu.screen, W * 192);
  assert.ok(!strip.includes(12) && !strip.includes(2), 'un personaje o una baldosa pisó el marcador');

  m = await boot({ pampa: { carga: CARGA } });
  const advance = browser(m);
  type(m, 'carga');
  advance(60);
  const from = m.cpu.frames;
  advance(600);
  const shown = m.cpu.frames - from;
  assert.ok(shown >= 290 && shown <= 310, `mostró ${shown} cuadros en diez segundos`);
});

test('tero dificil: con los seis zorros cada cuadro sigue costando poco, y el cartel del final entra en la pantalla', () => anySeed(async (delay) => {
  let m = await boot();
  m.cpu.run(delay * CYCLES_PER_MS);
  type(m, 'tero dificil');
  while (m.cpu.frames < 2) m.step(10_000);
  const over = () => colors(m.cpu.screen, W * 192).includes(12);
  const pads = [PAD.RIGHT, PAD.DOWN, PAD.LEFT, PAD.UP];
  // Juega (y vuela cada tanto) hasta perder.
  const costs = [];
  for (let k = 0; k < 3000 && !over(); k++) {
    costs.push(...frameCosts(m, 1, () => pads[Math.floor(k / 20) % 4] | (k % 30 < 3 ? PAD.A : 0)));
  }
  m.cpu.setPad(0);
  assert.ok(over(), 'con seis zorros no perdió en cien segundos');
  assert.ok(costs.length > 60, 'la partida duró demasiado poco para medir');
  const worst = Math.max(...costs);
  assert.ok(worst < 150_000, `un cuadro costó ${worst} instrucciones`);

  // El cartel: en rojo claro, y sin salirse por la derecha.
  const s = m.cpu.screen;
  let last = 0;
  for (let y = 192; y < H; y++) {
    for (let x = 0; x < W; x++) if (s[y * W + x] === 12) last = Math.max(last, x);
  }
  assert.ok(last > 280 && last < 316, `el cartel llega hasta la columna ${last}`);

  // Empezar otra partida rearma todo el campo: es el cuadro mas caro del juego.
  const restart = Math.max(...frameCosts(m, 6, (k) => (k < 3 ? PAD.A : 0)));
  assert.ok(!over());
  assert.ok(restart < 800_000, `rearmar la partida costó ${restart} instrucciones`);

  m = await boot();
  const advance = browser(m);
  type(m, 'tero dificil');
  advance(60);
  const from = m.cpu.frames;
  advance(600);
  const shown = m.cpu.frames - from;
  assert.ok(shown >= 290 && shown <= 310, `mostró ${shown} cuadros en diez segundos`);
}));
