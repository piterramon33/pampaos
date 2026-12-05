import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseFont } from '../src/build.js';
import { boot, read } from './helpers.js';

const W = 320;
const H = 200;

// Arranca un programa que dibuja, avisa "listo" por consola y espera una
// tecla. Mientras espera se revisa la pantalla con check(m).
async function draw(body, check, options = {}) {
  const source = `func principal() {\n${body}\n escribir("listo\\n"); leer_tecla(); }`;
  const m = await boot({ pampa: { prog: source }, ...options });
  const fb = m.system.symbols.FB_ADDR;
  m.px = (x, y) => m.cpu.m8[fb + y * W + x];
  m.count = (color) => m.cpu.m8.subarray(fb, fb + W * H).reduce((n, c) => n + (c === color), 0);
  // La memoria pegada a la pantalla, de los dos lados: nadie tiene que tocarla.
  m.guardsClean = () => m.cpu.m8.subarray(fb - 8192, fb).every((b) => b === 0)
    && m.cpu.m8.subarray(fb + W * H).every((b) => b === 0);
  m.mark = m.out.length;
  for (const ch of 'prog\n') m.cpu.pushKey(ch.charCodeAt(0));
  m.until('listo\n', 400_000_000);
  await check(m);
  assert.ok(m.guardsClean(), 'se escribió fuera de la pantalla');
  m.cpu.pushKey(32);
  m.until((s) => s.endsWith('pampa> '));
  return m;
}

test('la pantalla arranca apagada y un programa la enciende y la devuelve', async () => {
  const m = await boot();
  assert.equal(m.cpu.screen, null);
  const m2 = await draw('escribir_num(pantalla(1)); escribir_num(pantalla(1)); escribir_num(pantalla(7));', (mm) => {
    assert.match(mm.out, /00-1listo\n$/);
    assert.equal(mm.cpu.screen.length, W * H);
    assert.equal(mm.count(0), W * H);
  });
  assert.equal(m2.cpu.screen, null); // al terminar el programa se apaga sola
});

test('rect pinta exactamente el rectángulo pedido', async () => {
  await draw('pantalla(1); escribir_num(rect(10, 20, 30, 40, 5));', (m) => {
    assert.match(m.out, /0listo\n$/);
    assert.equal(m.count(5), 30 * 40);
    assert.equal(m.count(0), W * H - 30 * 40);
    for (const [x, y, c] of [[10, 20, 5], [39, 59, 5], [9, 20, 0], [10, 19, 0], [40, 59, 0], [39, 60, 0], [25, 40, 5]]) {
      assert.equal(m.px(x, y), c, `pixel ${x},${y}`);
    }
  });
});

test('punto pinta un solo píxel y los colores usan el byte bajo', async () => {
  await draw('pantalla(1); punto(0, 0, 9); punto(319, 199, 10); punto(100, 50, 0x1FF); punto(320, 0, 4); punto(0, 200, 4); punto(-1, 5, 4);', (m) => {
    assert.equal(m.px(0, 0), 9);
    assert.equal(m.px(319, 199), 10);
    assert.equal(m.px(100, 50), 255);
    assert.equal(m.count(0), W * H - 3);
  });
});

test('los rectángulos se recortan contra la pantalla, también con valores absurdos', async () => {
  const body = `
    pantalla(1);
    rect(-10, -10, 20, 20, 1);                 // esquina de arriba a la izquierda: queda 10x10
    rect(310, 190, 100, 100, 2);               // esquina de abajo a la derecha: queda 10x10
    rect(0, 100, 0x7FFFFFFF, 1, 3);            // ancho enorme: una fila entera
    rect(0x7FFFFFFF, 5, 0x7FFFFFFF, 5, 4);     // la suma desborda: nada
    rect(5, 0x80000000, 5, 0x7FFFFFFF, 4);     // nada
    rect(50, 50, -5, 10, 4);                   // ancho negativo: nada
    rect(50, 50, 10, 0, 4);                    // alto cero: nada
    rect(0x80000000, 0x80000000, 0x7FFFFFFF, 0x7FFFFFFF, 4);
    rect(-0x7000, 150, 0x7000 + 3, 2, 6);      // empieza lejisimo y llega a 3 pixeles
    rect(400, 10, 10, 10, 4);                  // todo afuera
    rect(10, 300, 10, 10, 4);`;
  await draw(body, (m) => {
    assert.equal(m.count(1), 100);
    assert.equal(m.count(2), 100);
    assert.equal(m.count(3), 320);
    assert.equal(m.count(4), 0);
    assert.equal(m.count(6), 6);
    assert.equal(m.px(9, 9), 1);
    assert.equal(m.px(10, 10), 0);
    assert.equal(m.px(310, 190), 2);
    assert.equal(m.px(2, 151), 6);
    assert.equal(m.px(3, 150), 0);
  });
});

test('pantalla completa: se pinta entera y en un tiempo razonable', async () => {
  // El programa espera una tecla antes de pintar, para medir solo el pintado.
  const m2 = await boot({ pampa: { prog: 'func principal() { pantalla(1); leer_tecla(); rect(0, 0, 320, 200, 7); escribir("ya\\n"); leer_tecla(); }' } });
  for (const ch of 'prog\n') m2.cpu.pushKey(ch.charCodeAt(0));
  m2.cpu.run(2_000_000);
  const before = m2.cpu.instructions;
  m2.mark = m2.out.length;
  m2.cpu.pushKey(32);
  m2.until('ya\n');
  const used = m2.cpu.instructions - before;
  const fb = m2.system.symbols.FB_ADDR;
  assert.ok(m2.cpu.m8.subarray(fb, fb + W * H).every((b) => b === 7));
  assert.ok(used < 500_000, `llenar la pantalla costó ${used} instrucciones`);
});

// Convierte un texto en un literal de Pampa.
const literal = (s) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

test('la letra del kernel dibuja cada carácter igual que su dibujo de origen', async () => {
  const glyphs = parseFont(await read('os/lib/font.txt'));
  const chars = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i));
  const rows = [chars.slice(0, 32), chars.slice(32, 64), chars.slice(64)];
  const body = `pantalla(1);\n${rows.map((r, i) => `texto(4, ${10 + 10 * i}, 15, ${literal(r.join(''))});`).join('\n')}`;
  await draw(body, (m) => {
    rows.forEach((row, ri) => row.forEach((ch, ci) => {
      const glyph = glyphs[ch.charCodeAt(0) - 32];
      for (let y = 0; y < 8; y++) {
        for (let x = 0; x < 6; x++) {
          const on = y < 7 && x < 5 && (glyph[y] >> (4 - x)) & 1;
          assert.equal(m.px(4 + ci * 6 + x, 10 + 10 * ri + y), on ? 15 : 0, `"${ch}" punto ${x},${y}`);
        }
      }
    }));
  });
});

test('el texto no pinta el fondo y se recorta en los bordes', async () => {
  const body = `
    pantalla(1);
    rect(0, 0, 320, 200, 1);
    texto(317, 196, 14, "W");        // se sale por la derecha y por abajo
    texto(-3, -3, 14, "W");          // se sale por arriba y por la izquierda
    texto(0x7FFFFFF0, 5, 14, "W");   // nada
    texto(5, 0x80000000, 14, "W");   // nada
    escribir_num(texto(10, 10, 14, 0x7FFFFFF0));   // el puntero no es del programa
    escribir_num(texto(10, 20, 14, "0123456789012345678901234567890123456789012345678901234567890123456789"));`;
  await draw(body, (m) => {
    assert.match(m.out, /-1-1listo\n$/);
    assert.equal(m.count(1) + m.count(14), W * H);
    // Abajo a la derecha entran las columnas 0 a 2 y las filas 0 a 3 de la W:
    // la columna 0 entera y el punto del medio de la fila 3 ("#.#.#").
    assert.equal(m.px(317, 196), 14);
    assert.equal(m.px(318, 196), 1);
    assert.equal(m.px(317, 199), 14);
    assert.equal(m.px(319, 199), 14);
    // Arriba a la izquierda entran las columnas 3 y 4 y las filas 3 a 6.
    assert.equal(m.px(1, 0), 14);
    assert.equal(m.px(0, 0), 1);
    assert.equal(m.px(0, 2), 14);
    assert.equal(m.px(1, 3), 14);
    assert.equal(m.count(14), 10);
  });
});

test('solo el dueño de la pantalla puede dibujar, y la pantalla se libera si lo matan', async () => {
  const m = await boot({
    pampa: {
      duenio: 'func principal() { pantalla(1); rect(0, 0, 10, 10, 3); mientras (1) { ceder(); } }',
      otro: 'func principal() { escribir_num(pantalla(1)); escribir_num(rect(0, 0, 50, 50, 9)); escribir_num(texto(0, 0, 9, "x")); escribir_num(pantalla(0)); }',
    },
  });
  const fb = m.system.symbols.FB_ADDR;
  const count = (c) => m.cpu.m8.subarray(fb, fb + W * H).reduce((n, v) => n + (v === c), 0);
  m.command('bg duenio');
  m.cpu.run(2_000_000);
  assert.ok(m.cpu.screen);
  assert.match(m.command('otro'), /\n-1-1-1-1pampa> $/);
  assert.equal(count(9), 0);
  assert.equal(count(3), 100);
  m.command('matar 2');
  assert.equal(m.cpu.screen, null);
  // Ya sin dueño, otro programa la puede pedir: pinta y la devuelve.
  assert.match(m.command('otro'), /\n0000pampa> $/);
  assert.equal(m.cpu.screen, null);
  assert.equal(count(9), 2500);
});

test('Ctrl+C sobre un programa gráfico apaga la pantalla', async () => {
  const m = await boot({ pampa: { prog: 'func principal() { pantalla(1); mientras (1) { } }' } });
  for (const ch of 'prog\n') m.cpu.pushKey(ch.charCodeAt(0));
  m.cpu.run(3_000_000);
  assert.ok(m.cpu.screen);
  m.mark = m.out.length;
  m.cpu.pushKey(3);
  m.until((s) => s.endsWith('pampa> '));
  assert.equal(m.cpu.screen, null);
});

test('el ratón se lee desde un programa', async () => {
  const src = `func principal() {
    var r[3];
    escribir_num(raton(r)); escribir(" ");
    escribir_num(r[0]); escribir(" "); escribir_num(r[1]); escribir(" "); escribir_num(r[2]); escribir(" ");
    escribir_num(raton(0x7FFFFFF0)); escribir_num(raton(0x3FF8)); escribir_num(raton(0 - 4));
  }`;
  const m = await boot({ pampa: { prog: src } });
  m.cpu.setMouse(123, 45, 1);
  assert.match(m.command('prog'), /\n0 123 45 1 -1-1-1pampa> $/);
  m.cpu.setMouse(5000, -20, 0xff); // el dispositivo no deja salir al ratón de la pantalla
  assert.match(m.command('prog'), /\n0 319 0 3 /);
});

test('un puntero inválido en las llamadas de dibujo devuelve error sin romper nada', async () => {
  const asm = `
.include "os/lib/sys.inc"
    LI r1, 1
    LI r0, SYS_GFX
    SYSCALL
    LI r8, casos
sig:
    LW r1, [r8]
    CMPI r1, 1
    JEQ fin
    LI r0, SYS_RECT
    SYSCALL
    CMPI r0, -1
    JNE mal
    LW r1, [r8]
    LI r0, SYS_TEXT
    SYSCALL
    CMPI r0, -1
    JNE mal
    ADDI r8, r8, 4
    JMP sig
mal:
    LI r1, s_mal
    LI r0, SYS_PUTS
    SYSCALL
fin:
    LI r1, s_fin
    LI r0, SYS_PUTS
    SYSCALL
    LI r0, SYS_EXIT
    SYSCALL
casos: .word 0x3FF4, 0x4000, 0x7FFFFFF0, 0x80000000, -4, -20, 0xFFFF0040, 0x3F0000, 1
s_mal: .asciz "MAL\\n"
s_fin: .asciz "fin\\n"
`;
  const m = await boot({ extra: { hostil: asm } });
  const fb = m.system.symbols.FB_ADDR;
  const out = m.command('hostil');
  assert.doesNotMatch(out, /MAL/);
  assert.match(out, /\nfin\n/);
  assert.ok(m.cpu.m8.subarray(fb, fb + W * H).every((b) => b === 0));
  assert.match(m.command('hola'), /Hola desde/);
});

test('el montículo del kernel termina donde empieza la pantalla', async () => {
  const m = await boot();
  const { free_head: head, FB_ADDR: fb } = m.system.symbols;
  // Recorre la lista de bloques libres: ninguno puede pasar de FB_ADDR.
  let block = m.cpu.dv.getInt32(head, true);
  let seen = 0;
  while (block) {
    const size = m.cpu.dv.getInt32(block, true);
    assert.ok(block + size <= fb, `bloque libre ${block}+${size} pisa la pantalla`);
    block = m.cpu.dv.getInt32(block + 4, true);
    assert.ok(++seen < 100);
  }
  assert.ok(seen >= 1);
});

test('dibujo: se pinta con el botón izquierdo, se elige color y el derecho termina', async () => {
  const m = await boot();
  const fb = m.system.symbols.FB_ADDR;
  const px = (x, y) => m.cpu.m8[fb + y * W + x];
  for (const ch of 'dibujo\n') m.cpu.pushKey(ch.charCodeAt(0));
  m.cpu.run(3_000_000);
  assert.ok(m.cpu.screen);
  assert.equal(px(45, 5), 2);    // la barra de colores
  assert.equal(px(50, 190), 14); // el color elegido al empezar
  m.cpu.setMouse(100, 100, 1);
  m.cpu.run(300_000);
  for (const [x, y, c] of [[99, 99, 14], [101, 101, 14], [98, 100, 0], [102, 100, 0]]) assert.equal(px(x, y), c, `pixel ${x},${y}`);
  m.cpu.setMouse(65, 5, 1);      // tercer cuadro de la barra: color 3
  m.cpu.run(300_000);
  assert.equal(px(50, 190), 3);
  m.cpu.setMouse(200, 150, 1);
  m.cpu.run(300_000);
  assert.equal(px(200, 150), 3);
  m.cpu.setMouse(200, 190, 1);   // la franja de abajo no se pinta
  m.cpu.run(300_000);
  assert.equal(px(200, 190), 0);
  m.mark = m.out.length;
  m.cpu.setMouse(200, 150, 2);
  m.until((s) => s.endsWith('pampa> '));
  assert.equal(m.cpu.screen, null);
});
