import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compile, PampaError } from '../src/pampa.js';
import { boot } from './helpers.js';

// Compila y corre un programa; devuelve lo que mostró por consola.
async function run(source, { args = '', ...options } = {}) {
  const m = await boot({ pampa: { prog: source }, ...options });
  const out = m.command(`prog${args ? ' ' + args : ''}`, 400_000_000);
  return out.slice(out.indexOf('\n') + 1).replace(/pampa> $/, '');
}

test('hola mundo', async () => {
  assert.equal(await run('func principal() { escribir("Hola, Pampa!\\n"); }'), 'Hola, Pampa!\n');
});

test('variables, cuentas y precedencia', async () => {
  const out = await run(`
    var g = 7;
    func mostrar(n) { escribir_num(n); escribir(" "); }
    func principal() {
      var a = 2 + 3 * 4;
      var b = (2 + 3) * 4;
      var c;
      mostrar(a); mostrar(b); mostrar(c);
      mostrar(a - b - 1);        // asociatividad a izquierda
      mostrar(100 / 7 % 5);
      mostrar(-a + g);
      mostrar(-7 / 2); mostrar(-7 % 2); mostrar(7 / -2);
      mostrar(1 << 10 >> 3);
      mostrar(-16 >> 2);
      mostrar(6 & 3 | 8 ^ 1);
      mostrar(~5);
      g = g * g;
      mostrar(g);
      mostrar(0x10 + 'A');
    }`);
  assert.equal(out, '14 20 0 -7 4 -7 -3 -1 -3 128 -4 11 -6 49 81 ');
});

test('escribir_num con los extremos', async () => {
  const out = await run(`
    func principal() {
      var min = 1 << 31;
      escribir_num(0); escribir(" ");
      escribir_num(min); escribir(" ");
      escribir_num(min - 1); escribir(" ");
      escribir_num(-1); escribir(" ");
      escribir_num(1000000007);
    }`);
  assert.equal(out, '0 -2147483648 2147483647 -1 1000000007');
});

test('si, sino y mientras con romper y continuar', async () => {
  const out = await run(`
    func clase(n) {
      si (n < 0) { devolver 0 - 1; } sino si (n == 0) { devolver 0; } sino { devolver 1; }
    }
    func principal() {
      var i = 0;
      mientras (1) {
        i = i + 1;
        si (i == 3) { continuar; }
        si (i > 6) { romper; }
        escribir_num(i);
      }
      escribir(" ");
      escribir_num(clase(-5)); escribir_num(clase(0)); escribir_num(clase(9));
      var j = 0;
      mientras (j < 3) {
        var k = 0;
        mientras (k < 3) { si (k == j) { romper; } k = k + 1; }
        escribir_num(k);
        j = j + 1;
      }
    }`);
  assert.equal(out, '12456 -101012');
});

test('recursión, recursión mutua y llamadas dentro de expresiones', async () => {
  const out = await run(`
    func fib(n) { si (n < 2) { devolver n; } devolver fib(n - 1) + fib(n - 2); }
    func par(n) { si (n == 0) { devolver 1; } devolver impar(n - 1); }
    func impar(n) { si (n == 0) { devolver 0; } devolver par(n - 1); }
    func resta(a, b, c) { devolver a - b - c; }
    func principal() {
      escribir_num(fib(15)); escribir(" ");
      escribir_num(par(10)); escribir_num(par(7)); escribir(" ");
      escribir_num(resta(fib(10), resta(10, 3, 2), fib(3)) * 2 - fib(4)); escribir(" ");
      escribir_num(resta(1, 2, 3) + resta(resta(9, 1, 1), resta(4, 1, 1), 1));
    }`);
  assert.equal(out, '610 10 93 0');
});

test('&& y || cortan la evaluación y valen 1 o 0', async () => {
  const out = await run(`
    var cuenta = 0;
    func t() { cuenta = cuenta + 1; devolver 5; }
    func f() { cuenta = cuenta + 10; devolver 0; }
    func principal() {
      escribir_num(f() && t()); escribir_num(cuenta); escribir(" ");
      cuenta = 0;
      escribir_num(t() || f()); escribir_num(cuenta); escribir(" ");
      cuenta = 0;
      escribir_num(t() && f() || t() && t()); escribir_num(cuenta); escribir(" ");
      escribir_num(!t()); escribir_num(!f()); escribir_num(!!7); escribir(" ");
      escribir_num((3 < 4) + (4 <= 4) + (5 > 4) + (4 >= 5) + (2 == 2) + (2 != 2)); escribir(" ");
      si (!(1 < 2 && 2 < 3) || 0) { escribir("mal"); } sino { escribir("bien"); }
      si (0 - 1 < 1) { escribir(" signo"); }
    }`);
  assert.equal(out, '010 11 113 011 4 bien signo');
});

test('arreglos globales y locales, y punteros como parámetro', async () => {
  const out = await run(`
    var tabla[5];
    func llenar(a, n) { var i = 0; mientras (i < n) { a[i] = i * i; i = i + 1; } }
    func suma(a, n) { var s = 0; var i = 0; mientras (i < n) { s = s + a[i]; i = i + 1; } devolver s; }
    func principal() {
      var antes = 111;
      var local[4];
      var despues = 222;
      llenar(tabla, 5);
      llenar(local, 4);
      local[1 + 1] = local[3] + tabla[4];
      tabla[0] = suma(local, 4);
      escribir_num(suma(tabla, 5)); escribir(" ");
      escribir_num(local[2]); escribir(" ");
      escribir_num(antes + despues);
    }`);
  assert.equal(out, '65 25 333');
});

test('textos, bytes y argumentos', async () => {
  const src = `
    func largo(s) { var n = 0; mientras (byte(s, n) != 0) { n = n + 1; } devolver n; }
    func principal(args) {
      var buf[8];
      var n = largo(args);
      var i = 0;
      mientras (i < n) { ponerbyte(buf, i, byte(args, n - 1 - i)); i = i + 1; }
      ponerbyte(buf, n, 0);
      escribir(buf);
      escribir_car('!');
      escribir_num(largo("a\\tb\\"c\\\\"));
    }`;
  assert.equal(await run(src, { args: 'hola mundo' }), 'odnum aloh!6');
  assert.equal(await run(src), '!6');
});

test('archivos desde Pampa', async () => {
  const out = await run(`
    func principal() {
      var buf[16];
      var fd = abrir("dato", 1);
      escribir_num(grabar(fd, "uno dos tres", 12));
      cerrar(fd);
      fd = abrir("dato", 0);
      var n = leer(fd, buf, 60);
      ponerbyte(buf, n, 0);
      cerrar(fd);
      escribir(" "); escribir(buf); escribir(" ");
      escribir_num(abrir("noesta", 0)); escribir(" ");
      escribir_num(borrar("dato")); escribir_num(borrar("dato"));
    }`);
  assert.equal(out, '12 uno dos tres -1 0-1');
});

test('la recursión sin fin se corta con un mensaje y el sistema sigue', async () => {
  const m = await boot({ pampa: { prog: 'func r(n) { devolver r(n + 1) + 1; } func principal() { r(0); escribir("no"); }' } });
  const out = m.command('prog', 400_000_000);
  assert.match(out, /pila agotada/);
  assert.doesNotMatch(out, /no|kernel/);
  assert.match(m.command('hola'), /Hola desde/);
});

test('un arreglo local enorme también se corta a tiempo', async () => {
  // Un arreglo de 1500 números de 2000 numeros entra tres veces en los 32 KB del proceso, pero no cuatro.
  const src = (veces) => `
    func g(n) { var a[2000]; a[0] = n; si (n < ${veces}) { devolver g(n + 1); } devolver a[0]; }
    func principal() { escribir_num(g(1)); }`;
  assert.equal(await run(src(3)), "3");
  assert.match(await run(src(4)), /^pila agotada/);
});

test('la división por cero la frena el kernel, no el compilador', async () => {
  const m = await boot({ pampa: { prog: 'func principal() { var z = 0; escribir_num(1 / 0); escribir_num(5 % z); }' } });
  assert.match(m.command('prog'), /terminado: division por cero/);
});

test('las cuentas entre constantes dan lo mismo que en el procesador', async () => {
  const exprs = ['2147483647 + 1', '65536 * 65536 + 7', '123456789 * 1000', '-7 / 2', '-7 % 3', '1 << 33', '-1 >> 40',
    '0xFFFFFFFF', '0x80000000 - 1', '(5 > 3) + (3 > 5)', '!0 + !9', '~0', '100 / 7 * 7 + 100 % 7'];
  // Cada expresión se calcula dos veces: plegada por el compilador y, con una
  // variable de por medio, por el procesador.
  const body = exprs.map((e) => `escribir_num(${e}); escribir("="); escribir_num(${e.replace(/(\d\w*)/, '(cero + $1)')}); escribir(" ");`).join('\n');
  const out = await run(`var cero = 0; func principal() { ${body} }`);
  for (const pair of out.trim().split(' ')) {
    const [a, b] = pair.split('=');
    assert.equal(a, b, out);
  }
  assert.match(out, /^-2147483648=/);
});

// Expresiones al azar comparadas con el mismo cálculo hecho en JavaScript.
test('expresiones al azar dan lo mismo que una evaluación de referencia', async () => {
  let seed = 12345;
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
  const vars = { a: 7, b: -3, c: 1000003, d: 0 };
  const OPS = {
    '+': (x, y) => (x + y) | 0, '-': (x, y) => (x - y) | 0, '*': (x, y) => Math.imul(x, y),
    '&': (x, y) => x & y, '|': (x, y) => x | y, '^': (x, y) => x ^ y,
    '<': (x, y) => +(x < y), '<=': (x, y) => +(x <= y), '>': (x, y) => +(x > y), '>=': (x, y) => +(x >= y),
    '==': (x, y) => +(x === y), '!=': (x, y) => +(x !== y),
    '&&': (x, y) => +(x !== 0 && y !== 0), '||': (x, y) => +(x !== 0 || y !== 0),
  };
  const names = Object.keys(OPS);
  function gen(depth) {
    const k = rnd(10);
    if (depth === 0 || k < 2) {
      if (rnd(2)) { const n = Object.keys(vars)[rnd(4)]; return [n, vars[n]]; }
      const v = rnd(200) - 100;
      return [v < 0 ? `(0 - ${-v})` : `${v}`, v];
    }
    if (k === 2) { const [s, v] = gen(depth - 1); return [`(-${s})`, -v | 0]; }
    if (k === 3) { const [s, v] = gen(depth - 1); return [`(!${s})`, +!v]; }
    if (k === 4) { const [s, v] = gen(depth - 1); return [`id(${s})`, v]; }
    if (k === 5) { const [s, v] = gen(depth - 1); const [t, w] = gen(depth - 1); return [`resta(${s}, ${t})`, (v - w) | 0]; }
    const op = names[rnd(names.length)];
    const [s, v] = gen(depth - 1);
    const [t, w] = gen(depth - 1);
    return [`(${s} ${op} ${t})`, OPS[op](v, w)];
  }
  const cases = Array.from({ length: 40 }, () => gen(4));
  const src = `
    var c = 1000003; var d;
    func id(x) { devolver x; }
    func resta(x, y) { devolver x - y; }
    func principal() {
      var a = 7; var b = 0 - 3;
      ${cases.map(([s]) => `escribir_num(${s}); escribir(" ");`).join('\n      ')}
    }`;
  const out = await run(src);
  assert.deepEqual(out.trim().split(' ').map(Number), cases.map(([, v]) => v));
});

test('los errores dicen la línea y qué pasó', () => {
  const bad = (src, line, re) => assert.throws(() => compile(src), (e) => {
    assert.ok(e instanceof PampaError, e.stack);
    assert.equal(e.line, line, e.message);
    assert.match(e.message, re);
    return true;
  });
  bad('func principal() {\n  x = 1;\n}', 2, /"x" no está definida/);
  bad('func principal() {\n  var a = 1\n  a = 2;\n}', 3, /se esperaba ";"/);
  bad('func f(a) { devolver a; }\nfunc principal() {\n  f(1, 2);\n}', 3, /lleva 1 argumento y se le pasaron 2/);
  bad('func principal() {\n  nada();\n}', 2, /"nada" no está definida/);
  bad('func f() {}', 1, /falta la función "principal"/);
  bad('func principal() {\n  romper;\n}', 2, /solo se puede usar dentro de un "mientras"/);
  bad('func principal() {\n  escribir("hola);\n}', 2, /falta cerrar las comillas/);
  bad('func principal() {\n\n  var si = 1;\n}', 3, /palabra del lenguaje/);
  bad('func principal() { var a; var a; }', 1, /ya estaba definida/);
  bad('func escribir(x) {}\nfunc principal() {}', 1, /no se puede redefinir/);
  bad('var t[3];\nfunc principal() {\n  t = 1;\n}', 3, /es un arreglo/);
  bad('func principal() {\n  1 + 2 = 3;\n}', 2, /a la izquierda del "="/);
  bad('func principal() {\n  var a = 1 @ 2;\n}', 2, /carácter inesperado/);
  bad('func principal() {\n  si (1) {\n', 3, /falta una "}"/);
  bad('var a[0];\nfunc principal() {}', 1, /tamaño de un arreglo/);
  bad('\nvar t[500000000];\nfunc principal() {}', 2, /hasta 2048 números/);
  bad('func principal() {\n  var t[5000];\n}', 2, /hasta 2048 números/);
  bad('func principal() {\n  toString();\n}', 2, /"toString" no está definida/);
  bad('func principal() {\n  constructor(1);\n}', 2, /"constructor" no está definida/);
  bad('escribir("x");', 1, /afuera de las funciones/);
  bad('func principal() {\n  escribir("año");\n}', 2, /ASCII/);
  bad('func principal() { var x = escribir; }', 1, /hay que llamarla/);
});

test('un programa demasiado grande se rechaza al compilar', async () => {
  const src = `func principal() { ${'escribir("0123456789012345678901234567890123456789");\n'.repeat(600)} }`;
  await assert.rejects(boot({ pampa: { grande: src } }), /grande: ocupa \d+ bytes en memoria y el máximo es 30720/);
});

test('los arreglos globales vacíos no ocupan lugar en el archivo del programa', async () => {
  const src = `var grande[2000];
    func principal() { grande[1999] = 7; escribir_num(grande[0] + grande[1999]); escribir("\\n"); }`;
  const m = await boot({ pampa: { prog: src } });
  assert.ok(m.system.programs.prog.length < 600, `ocupa ${m.system.programs.prog.length}`);
  assert.match(m.command('prog'), /\n7\n/);
  // Pero la memoria del proceso sigue teniendo un límite.
  await assert.rejects(boot({ pampa: { prog: 'var a[2048]; var b[2048]; var c[2048]; var d[2048]; func principal() { }' } }), /en memoria y el máximo es 30720/);
});

test('procesos, directorio y sistema desde Pampa', async () => {
  const m = await boot({
    pampa: {
      prog: `
        func principal() {
          var entrada[6];
          var hijo = ejecutar("eco", "desde el padre");
          esperar(hijo);
          escribir_num(hijo > pid()); escribir(" ");
          escribir_num(ejecutar("noexiste", "")); escribir(" ");
          // Busca en el directorio un archivo y muestra su tamano.
          // entrada_dir devuelve 1 si la entrada esta en uso, 0 si esta vacia
          // y -1 cuando no hay mas.
          var i = 0;
          var r = entrada_dir(0, entrada);
          mientras (r >= 0) {
            si (r == 1 && byte(entrada, 0) == 'e' && byte(entrada, 1) == 'c' && byte(entrada, 3) == 0) { escribir_num(entrada[5]); }
            i = i + 1;
            r = entrada_dir(i, entrada);
          }
          escribir(" "); escribir_num(i); escribir(" ");
          escribir_num(disco_libre()); escribir(" ");
          escribir_num(memoria_libre() > 0); escribir_num(tics() >= 0);
          ceder();
          salir();
          escribir("esto no se ve");
        }`,
      eco: 'func principal(args) { escribir("["); escribir(args); escribir("] "); }',
    },
  });
  const { freeSectors, PFS } = await import('../src/pfs.js');
  const out = m.command('prog', 400_000_000);
  const size = m.system.programs.eco.length;
  assert.match(out, new RegExp(`\\n\\[desde el padre\\] 1 -1 ${size} ${PFS.DIR_ENTRIES} ${freeSectors(m.disk)} 11pampa> $`));
});

test('la ayuda de la shell se muestra entera', async () => {
  const m = await boot();
  const out = m.command('ayuda');
  assert.match(out, /Comandos internos:/);
  assert.match(out, /\n  cd CARPETA .*\n  vars .*\n  correr ARCHIVO .*\n/);
  assert.match(out, /\n  ls \[CARPETA\] .*\n(.*\n){3}  rm ARCHIVO .*\n  mkdir CARPETA .*\n  mv ORIGEN DESTINO .*\n  proteger ARCHIVO .*\n  fecha \[ARCHIVO\] .*\n  ln ARCHIVO NOMBRE .*\n  ln -s DESTINO NOMBRE .*\nDonde va un archivo puede ir una ruta: .*\n/);
  assert.match(out, /dibujo +pintar con el raton en la pantalla grafica\n(.*\n){3}  bg editor ARCHIVO .*\n(.*\n){2}  paq lista .*\n  bd  .*\n  resumen ARCHIVO .*\n  cifra .*\n  cadena .*\nTuberias: .*\n  ls \| wc .*\n  ls \| guardar lista .*\nRedireccion: .*\n  hola >> saludo .*\nVariables: .*\n  \\> o .*\nJuegos .*\n  tero .*\nRed .*\n  navegador 2\/ .*\n  bg servidor .*\nCtrl\+C corta el programa en primer plano\.\npampa> $/);
});

// --- Programas del sistema escritos en Pampa --------------------------------

test('fib, compilado desde Pampa, viene en el disco', async () => {
  const m = await boot();
  assert.match(m.command('fib', 400_000_000), /\n0 1 1 2 3 5 8 13 21 34 55 89 144 233 377 610 987 1597 2584 4181 \n/);
  assert.match(m.command('ls'), /\nfib +\d+ bytes\n/);
});

test('wc cuenta líneas, palabras y bytes', async () => {
  const texto = 'uno dos  tres\n\ncuatro\tcinco\nseis';
  const largo = Array.from({ length: 300 }, (_, i) => `linea ${i}`).join('\n') + '\n';
  const enc = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  const { write } = await import('../src/pfs.js');
  const m = await boot({ prepare: (d) => { write(d, 'texto', enc(texto)); write(d, 'largo', enc(largo)); write(d, 'vacio', enc('')); } });
  assert.match(m.command('wc texto'), new RegExp(`\n3 lineas, 6 palabras, ${texto.length} bytes\n`));
  assert.match(m.command('wc largo', 400_000_000), new RegExp(`\n300 lineas, 600 palabras, ${largo.length} bytes\n`));
  assert.match(m.command('wc vacio'), /\n0 lineas, 0 palabras, 0 bytes\n/);
  assert.match(m.command('wc'), /uso: wc ARCHIVO/);
  assert.match(m.command('wc noesta'), /no existe ese archivo/);
});

// Con la máquina prendida hace rato, el contador de tics es grande: la cuenta
// del número secreto no tiene que desbordar y dejar el juego sin solución.
for (const ticks of [0, 271_500, 0x7fff_fff0, -5]) test(`adivina se puede ganar buscando por mitades (tics = ${ticks})`, async () => {
  const m = await boot();
  m.cpu.dv.setInt32(m.system.symbols.ticks, ticks, true);
  const type = (s) => { for (const ch of s) m.cpu.pushKey(ch.charCodeAt(0)); };
  m.mark = m.out.length;
  type('adivina\n');
  m.until('Cual es? ');
  let lo = 1, hi = 100, turns = 0;
  for (;;) {
    const guess = (lo + hi) >> 1;
    turns++;
    m.mark = m.out.length;
    type(`x${guess}\n`); // la letra se ignora
    const reply = m.until((s) => /Mas alto|Mas bajo|Adivinaste/.test(s) && (s.endsWith('Cual es? ') || s.endsWith('pampa> ')));
    assert.ok(reply.startsWith(`${guess}\n`), reply);
    if (/Adivinaste/.test(reply)) { assert.match(reply, new RegExp(`Adivinaste en ${turns} intentos`)); break; }
    if (/Mas alto/.test(reply)) lo = guess + 1; else hi = guess - 1;
    assert.ok(lo <= hi && turns < 8, 'las pistas se contradicen');
  }
});
