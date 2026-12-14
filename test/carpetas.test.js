// Carpetas: entradas del mismo directorio que guardan en qué carpeta están.

import test from 'node:test';
import assert from 'node:assert/strict';
import { pack } from '../src/paq.js';
import * as pfs from '../src/pfs.js';
import { boot } from './helpers.js';

const LONG = 900_000_000;
const DIR_AT = pfs.PFS.DIR_START * 512;
const ENTRIES = pfs.PFS.DIR_ENTRIES;
const text = (data) => data && String.fromCharCode(...data);
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

async function machine(options = {}) {
  const m = await boot(options);
  const settle = () => { while (!m.cpu.diskSettled) m.cpu.run(97); };
  m.file = (name) => { settle(); return text(pfs.read(m.disk, name)); };
  // Lo que hay en una carpeta; las carpetas, con una barra al final.
  m.names = (dir) => { settle(); return pfs.list(m.disk, dir).map((f) => (f.dir ? `${f.name}/` : f.name)).sort(); };
  // Lo que hay en la raíz sin contar lo que trae el sistema.
  m.own = () => m.names().filter((n) => !Object.hasOwn(m.system.programs, n));
  m.free = () => { settle(); return pfs.freeSectors(m.disk); };
  // Lo que mostró una orden, sin su eco ni el indicador del final.
  m.run = (line) => m.command(line, LONG).slice(line.length + 1).replace(/(\/\S* )?pampa> $/, '');
  // La carpeta que dice el indicador.
  m.where = () => /(?:^|\n)(?:(\/\S*) )?pampa> $/.exec(m.out)[1] ?? '/';
  return m;
}

test('mkdir crea carpetas, cd entra y las rutas llegan a los archivos', async () => {
  const m = await machine();
  const free = m.free();
  assert.equal(m.run('mkdir docs'), '');
  assert.equal(m.free(), free, 'una carpeta no ocupa sectores');
  assert.equal(m.run('ls docs'), '');
  assert.equal(m.run('escribir docs/nota hola mundo'), '');
  assert.equal(m.run('cat docs/nota'), 'hola mundo\n');
  assert.equal(m.run('cat /docs/nota'), 'hola mundo\n');
  const root = m.run('ls');
  assert.match(root, /^docs\/ {15}carpeta$/m);
  assert.doesNotMatch(root, /^nota /m);
  assert.match(root, /^hola +\d+ bytes$/m);

  assert.equal(m.command('cd docs', LONG), 'cd docs\n/docs pampa> ');
  assert.equal(m.run('ls'), 'nota                11 bytes\n');
  assert.equal(m.run('cat nota'), 'hola mundo\n');
  m.run('escribir aca uno');
  assert.deepEqual(m.names('docs'), ['aca', 'nota']);
  assert.equal(m.run('cat ../docs/./nota'), 'hola mundo\n');
  assert.equal(m.run('cat //docs//nota'), 'hola mundo\n');
  assert.equal(m.run('cat /nota'), 'no existe ese archivo\n');
  assert.equal(m.run('ls /docs'), 'nota                11 bytes\naca                 4 bytes\n');

  m.run('mkdir sub');
  m.run('cd sub');
  assert.equal(m.where(), '/docs/sub');
  assert.equal(m.run('ls ..'), 'nota                11 bytes\naca                 4 bytes\nsub/                carpeta\n');
  m.run('cd ..');
  assert.equal(m.where(), '/docs');
  m.run('cd ../..');
  assert.equal(m.where(), '/', 'arriba de la raíz está la raíz');
  m.run('cd docs/sub/');
  assert.equal(m.where(), '/docs/sub');
  m.run('cd');
  assert.equal(m.where(), '/');
  assert.equal(m.run('cd nada'), 'no existe esa carpeta\n');
  assert.equal(m.run('cd docs/nota'), 'no existe esa carpeta\n');
  assert.equal(m.run('ls nada'), 'no existe esa carpeta\n');
  assert.equal(m.where(), '/');
  assert.deepEqual(m.own(), ['docs/']);
  assert.deepEqual(m.names('docs'), ['aca', 'nota', 'sub/']);
  assert.match(m.run('mkdir docs'), /no se pudo crear/);
  assert.match(m.run('mkdir hola'), /no se pudo crear/, 'ya hay un archivo con ese nombre');
  assert.match(m.run('mkdir nada/x'), /no se pudo crear/);
  assert.equal(m.run('mkdir'), 'uso: mkdir CARPETA\n');
});

test('las carpetas y lo que tienen adentro sobreviven a un reinicio', async () => {
  const m = await machine();
  m.run('mkdir docs');
  m.run('escribir docs/hola soy un dato');
  m.run('mkdir docs/sub');
  m.run('escribir docs/sub/x y');
  m.names();
  // Al arrancar se reinstalan los programas del sistema, que van a la raíz:
  // el "hola" de la carpeta es otro archivo y no se toca.
  const m2 = await machine({ disk: m.disk });
  assert.equal(m2.run('cat docs/hola'), 'soy un dato\n');
  assert.match(m2.run('hola'), /Hola desde/);
  assert.equal(m2.run('cat docs/sub/x'), 'y\n');
  assert.deepEqual(m2.names('docs'), ['hola', 'sub/']);
  assert.deepEqual(m2.own(), ['docs/']);
  assert.equal(pfs.list(m2.disk).filter((f) => f.name === 'hola').length, 1);
  assert.deepEqual(pfs.read(m2.disk, 'hola'), m2.system.programs.hola);
});

test('una carpeta con el nombre de un programa del sistema no impide arrancar', async () => {
  const m = await machine();
  m.run('rm hola');
  m.run('mkdir hola');
  m.run('escribir hola/nota x');
  m.run('rm fib');
  m.run('mkdir fib');
  m.names();
  const m2 = await machine({ disk: m.disk });
  assert.equal(m2.run('hola'), 'no existe ese comando o programa\n');
  assert.equal(m2.run('cat hola/nota'), 'x\n');
  assert.match(m2.run('ls'), /^hola\/ {15}carpeta$/m);
  // Los demás se reinstalaron, y al sacar la carpeta el programa vuelve.
  assert.match(m2.run('primos'), /89 97/);
  m2.run('rm fib');
  m2.names();
  const m3 = await machine({ disk: m2.disk });
  assert.match(m3.command('fib', LONG), /\n0 1 1 2 3 5 8 /);
  assert.equal(m3.run('cat hola/nota'), 'x\n');
});

test('un disco de antes de las carpetas sigue sirviendo', async () => {
  // Así los escribía la versión anterior: la palabra "en uso" vale 1 y nada más.
  const m = await machine({
    prepare: (d) => {
      pfs.write(d, 'vieja', bytes('de antes\n'));
      const v = new DataView(d.buffer);
      for (let i = 0; i < ENTRIES; i++) d[DIR_AT + i * 32 + 31] = 0; // ni marcas: los programas prestados son de despues
      for (let i = 0; i < ENTRIES; i++) if (d[DIR_AT + i * 32 + 28] === 1) assert.equal(v.getInt32(DIR_AT + i * 32 + 28, true), 1);
    },
  });
  assert.equal(m.run('cat vieja'), 'de antes\n');
  m.run('mkdir nueva');
  m.run('mv vieja nueva');
  assert.equal(m.run('cat nueva/vieja'), 'de antes\n');
});

test('rm borra una carpeta solo si está vacía y nadie está en ella', async () => {
  const m = await machine();
  m.run('mkdir docs');
  m.run('escribir docs/nota x');
  assert.match(m.run('rm docs'), /no se pudo borrar/);
  assert.deepEqual(m.names('docs'), ['nota']);
  m.run('rm docs/nota');
  assert.equal(m.run('rm docs'), '');
  assert.deepEqual(m.own(), []);

  // La carpeta donde está parado el shell.
  m.run('mkdir a');
  m.run('cd a');
  assert.match(m.run('rm /a'), /no se pudo borrar/);
  assert.match(m.run('rm .'), /no se pudo borrar/);
  assert.match(m.run('rm ..'), /no se pudo borrar/);
  assert.match(m.run('rm /'), /no se pudo borrar/);
  // Y la de un programa que quedó corriendo.
  const pid = /\[pid (\d+)\]/.exec(m.run('bg bucle'))[1];
  m.run('cd /');
  assert.match(m.run('rm a'), /no se pudo borrar/);
  m.run(`matar ${pid}`);
  assert.equal(m.run('rm a'), '');
  assert.deepEqual(m.own(), []);
  assert.match(m.run('hola'), /Hola desde/);
});

test('cada proceso tiene su carpeta y la hereda de quien lo lanzó', async () => {
  const m = await machine({
    pampa: {
      donde: String.raw`
        func principal() {
          var b[16];
          carpeta_actual(b); escribir(b); escribir(" ");
          escribir_num(crear_carpeta("hecha")); escribir_num(crear_carpeta("hecha")); escribir(" ");
          escribir_num(ir_a("hecha")); carpeta_actual(b); escribir(b); escribir(" ");
          escribir_num(ir_a("nada")); escribir_num(ir_a("/")); carpeta_actual(b); escribir(b); escribir("\n");
        }`,
    },
  });
  assert.equal(m.run('donde'), '/ 0-1 0/hecha -10/\n');
  m.run('mkdir docs');
  m.run('cd docs');
  assert.equal(m.run('donde'), '/docs 0-1 0/docs/hecha -10/\n');
  assert.equal(m.where(), '/docs', 'el shell no se movió con su hijo');
  assert.deepEqual(m.names('docs'), ['hecha/']);
  m.run('escribir nota a b c');
  assert.equal(m.run('cat nota | wc'), '1 lineas, 3 palabras, 6 bytes\n');
  assert.equal(m.run('ls | wc'), '2 lineas, 5 palabras, 56 bytes\n');
  assert.equal(m.run('cat nota | guardar copia'), '6 bytes guardados\n');
  assert.equal(m.file('docs/copia'), 'a b c\n');
  assert.equal(m.file('copia'), null);
});

test('un programa se busca primero en la raíz y después en la carpeta actual', async () => {
  const m = await machine();
  m.run('mkdir docs');
  m.run('cp hola docs/saludo');
  assert.equal(m.run('saludo'), 'no existe ese comando o programa\n');
  assert.match(m.run('docs/saludo'), /Hola desde/);
  m.run('cd docs');
  assert.match(m.run('saludo'), /Hola desde/);
  assert.match(m.run('./saludo'), /Hola desde/);
  assert.equal(m.run('saludo | wc'), '1 lineas, 8 palabras, 45 bytes\n');
  assert.match(m.run('bg saludo'), /\[pid \d+\] en segundo plano\nHola desde|Hola desde/);
  // Un archivo de datos que se llama como un programa del sistema no lo tapa.
  m.run('escribir wc basura');
  m.run('escribir ls basura');
  m.run('escribir nota a b c');
  assert.equal(m.run('cat nota | wc'), '1 lineas, 3 palabras, 6 bytes\n');
  assert.match(m.run('ls'), /^saludo +\d+ bytes\nwc +7 bytes\nls +7 bytes\nnota +6 bytes\n$/);
  // Con una ruta se busca solo donde dice.
  assert.equal(m.run('/saludo'), 'no existe ese comando o programa\n');
  assert.equal(m.run('docs/saludo'), 'no existe ese comando o programa\n');
  assert.match(m.run('/hola'), /Hola desde/);
  // Una carpeta no es un programa.
  m.run('mkdir sub');
  assert.equal(m.run('sub'), 'no existe ese comando o programa\n');
});

test('mv cambia nombres y muda archivos entre carpetas', async () => {
  const m = await machine();
  m.run('mkdir docs');
  m.run('escribir nota uno');
  const free = m.free();
  assert.equal(m.run('mv nota docs'), '');
  assert.deepEqual(m.names('docs'), ['nota']);
  assert.deepEqual(m.own(), ['docs/']);
  assert.equal(m.run('mv docs/nota docs/otra'), '');
  assert.equal(m.run('mv docs/otra /arriba'), '');
  assert.equal(m.file('arriba'), 'uno\n');
  assert.deepEqual(m.names('docs'), []);
  assert.equal(m.free(), free);
  // Sobre un archivo que ya está en el destino: lo reemplaza y libera su lugar.
  m.run('escribir docs/arriba dos');
  assert.equal(m.run('mv arriba docs'), '');
  assert.equal(m.file('docs/arriba'), 'uno\n');
  assert.equal(m.file('arriba'), null);
  assert.equal(m.free(), free);
  // Una carpeta cambia de nombre con todo adentro, aun con el shell parado en ella.
  m.run('cd docs');
  assert.equal(m.run('mv /docs /papeles'), '');
  assert.equal(m.where(), '/papeles');
  assert.equal(m.run('cat arriba'), 'uno\n');
  assert.equal(m.run('mv arriba ..'), '');
  m.run('cd ..');
  assert.equal(m.run('cat arriba'), 'uno\n');
  assert.match(m.run('mv nada papeles'), /no se pudo mover/);
  assert.equal(m.run('mv arriba'), 'uso: mv ORIGEN DESTINO\n');
  assert.deepEqual(m.own(), ['arriba', 'papeles/']);
});

test('renombrar no deja mudar carpetas ni pisar una carpeta, y una carpeta no se abre', async () => {
  const m = await machine({
    pampa: {
      ren: String.raw`
        func r(a, b) { escribir_num(renombrar(a, b)); escribir(" "); }
        func principal() {
          r("f", "docs");            // un archivo no reemplaza a una carpeta
          r("docs", "f");            // ni una carpeta a un archivo
          r("docs", "otra/docs");    // una carpeta no se muda
          r("docs", "docs/x");       // y menos adentro de si misma
          r("docs", "otra");         // ni reemplaza a otra carpeta
          r("f", "nada/f");
          r("f", "docs/..");
          r("f", "docs/");
          r("nada", "x");
          r("docs", "docs");
          r("docs", "papeles");
          r("f", "papeles/f");
          escribir_num(abrir("papeles", 0)); escribir(" ");
          escribir_num(abrir("papeles", 1)); escribir(" ");
          escribir_num(abrir("otra/", 1)); escribir("\n");
        }`,
    },
  });
  m.run('mkdir docs');
  m.run('mkdir otra');
  m.run('escribir docs/adentro x');
  m.run('escribir f dato');
  assert.equal(m.run('ren'), '-1 -1 -1 -1 -1 -1 -1 -1 -1 0 0 0 -1 -1 -1\n');
  assert.deepEqual(m.own(), ['otra/', 'papeles/']);
  assert.deepEqual(m.names('papeles'), ['adentro', 'f']);
  assert.equal(m.file('papeles/f'), 'dato\n');
  assert.equal(m.run('cat papeles'), 'no existe ese archivo\n');
  assert.deepEqual(m.names('papeles'), ['adentro', 'f'], 'escribir sobre una carpeta no la toca');
});

test('límites: 3 niveles, nombres de 19 letras, rutas de 63 y 64 entradas en total', async () => {
  const A = 'a'.repeat(19);
  const B = 'b'.repeat(19);
  const C = 'c'.repeat(19);
  const m = await machine({
    pampa: {
      hondo: String.raw`
        func n(v) { escribir_num(v); escribir(" "); }
        func principal() {
          var b[16];
          var fd;
          n(crear_carpeta("${A}"));
          n(crear_carpeta("${A}x"));
          n(crear_carpeta("${A}/${B}"));
          n(crear_carpeta("/${A}/${B}/${C}"));
          n(crear_carpeta("/${A}/${B}/${C}/d"));
          n(ir_a("${A}/${B}/${C}"));
          carpeta_actual(b); escribir(b); escribir(" ");
          fd = abrir("/${A}/${B}/${C}/xy", 1);
          n(fd > 0 - 1);
          grabar(fd, "ok", 2);
          cerrar(fd);
          n(abrir("/${A}/${B}/${C}/xyz", 1));
          n(abrir("/${A}/./${B}/${C}/xy", 0));
          n(abrir("${A}x", 1));
          escribir("\n");
        }`,
    },
  });
  assert.equal(m.run('hondo'), `0 -1 0 0 -1 0 /${A}/${B}/${C} 1 -1 -1 -1 \n`);
  assert.equal(m.file(`${A}/${B}/${C}/xy`), 'ok');
  assert.deepEqual(m.own(), [`${A}/`]);

  // Un disco armado a mano con una cuarta carpeta: su ruta no entra en 64
  // bytes. Se puede entrar, pero pedir la ruta da error en vez de escribir
  // fuera del lugar.
  const D = 'd'.repeat(19);
  const deep = await machine({
    pampa: {
      cuarta: String.raw`
        func principal() {
          var b[16];
          var guarda[2];
          guarda[0] = 1234567;
          escribir_num(ir_a("${A}/${B}/${C}")); escribir(" ");
          escribir_num(ir_a("${D}")); escribir(" ");
          escribir_num(carpeta_actual(b)); escribir(" ");
          escribir_num(guarda[0]); escribir(" ");
          escribir_num(ir_a("..")); escribir(" ");
          escribir_num(carpeta_actual(b)); escribir(" "); escribir(b); escribir("\n");
        }`,
    },
    prepare: (d) => {
      pfs.mkdir(d, A);
      pfs.mkdir(d, `${A}/${B}`);
      pfs.mkdir(d, `${A}/${B}/${C}`);
      let third = -1;
      let slot = -1;
      for (let i = 0; i < 64; i++) {
        if (d[DIR_AT + i * 32 + 28] !== 1) { if (slot < 0) slot = i; } else if (d[DIR_AT + i * 32] === 99) third = i + 1;
      }
      assert.ok(third > 0 && slot >= 0);
      for (let k = 0; k < 19; k++) d[DIR_AT + slot * 32 + k] = 100;
      d[DIR_AT + slot * 32 + 28] = 1;
      d[DIR_AT + slot * 32 + 29] = 1;
      d[DIR_AT + slot * 32 + 30] = third;
    },
  });
  assert.equal(deep.run('cuarta'), `0 0 -1 1234567 0 0 /${A}/${B}/${C}\n`);
  deep.run(`cd ${A}`);
  deep.run(`cd ${B}`);
  deep.run(`cd ${C}`);
  assert.equal(deep.where(), `/${A}/${B}/${C}`);
  assert.equal(deep.command(`cd ${D}`, LONG), `cd ${D}\npampa> `, 'sin ruta que mostrar, el indicador queda solo');
  assert.equal(deep.run('ls'), '');
  assert.match(deep.run('hola'), /Hola desde/);
  deep.run('cd /');
  assert.equal(deep.where(), '/');

  // El directorio tiene 128 entradas entre archivos y carpetas de todo el disco.
  const full = await machine({
    prepare: (d) => {
      pfs.mkdir(d, 'bolsa');
      const used = pfs.list(d).length;
      for (let i = used; i < ENTRIES; i++) pfs.write(d, `bolsa/f${i}`, bytes('x'));
    },
  });
  assert.match(full.run('mkdir una'), /no se pudo crear/);
  assert.match(full.run('escribir otro x'), /./);
  assert.equal(full.file('otro'), null);
  assert.equal(full.names('bolsa').length, ENTRIES - full.names().length);
  full.run(`rm bolsa/f${ENTRIES - 1}`);
  assert.equal(full.run('mkdir una'), '');
  assert.match(full.run('mkdir dos'), /no se pudo crear/);
  assert.match(full.run('hola'), /Hola desde/);
});

test('punteros y rutas hostiles devuelven error sin dañar al kernel ni al disco', async () => {
  const cases = [
    ['SYS_MKDIR', '0x7FFFFFF0'],
    ['SYS_MKDIR', '0x7FFF'],
    ['SYS_MKDIR', 'vacio'],
    ['SYS_MKDIR', 'raiz'],
    ['SYS_MKDIR', 'punto'],
    ['SYS_MKDIR', 'dospuntos'],
    ['SYS_MKDIR', 'largo'],
    ['SYS_MKDIR', 'ruta'],
    ['SYS_MKDIR', 'docs'],
    ['SYS_MKDIR', 'enarchivo'],
    ['SYS_CHDIR', '0x80000000'],
    ['SYS_CHDIR', 'dato'],
    ['SYS_CHDIR', 'largo'],
    ['SYS_CHDIR', 'ruta'],
    ['SYS_CHDIR', 'enarchivo'],
    ['SYS_GETCWD', '0x7FF0'],
    ['SYS_GETCWD', '0x80000000'],
    ['SYS_GETCWD', '-4'],
    ['SYS_UNLINK', 'raiz'],
    ['SYS_UNLINK', 'punto'],
    ['SYS_UNLINK', 'ruta'],
    ['SYS_OPEN', 'docs'],
    ['SYS_OPEN', 'enarchivo'],
    ['SYS_SPAWN', 'docs'],
    ['SYS_SPAWN', 'ruta'],
  ];
  const body = cases.map(([sys, a], i) => `
    LI r1, ${a}
    LI r2, 0
    LI r3, 0
    LI r0, ${sys}
    SYSCALL
    CMPI r0, -1
    JEQ ok${i}
    LI r1, ${i}
    CALL u_putdec
    LI r1, s_bad
    CALL u_puts
ok${i}:`).join('\n');
  const hostil = `
.include "os/lib/sys.inc"
${body}
    LI r1, s_fin
    CALL u_puts
    LI r0, SYS_EXIT
    SYSCALL
.include "os/lib/ulib.inc"
vacio:     .asciz ""
raiz:      .asciz "/"
punto:     .asciz "."
dospuntos: .asciz "docs/.."
largo:     .asciz "nombre-de-veinte-car"
ruta:      .asciz "docs/sub/././././././././././././././././././././././././././././x"
docs:      .asciz "docs"
dato:      .asciz "dato"
enarchivo: .asciz "dato/x"
s_bad:     .asciz " MAL\\n"
s_fin:     .asciz "fin\\n"
`;
  const m = await machine({
    extra: { hostil },
    prepare: (d) => {
      pfs.write(d, 'dato', bytes('hola'));
      pfs.mkdir(d, 'docs');
      pfs.mkdir(d, 'docs/sub');
      // Un disco dañado: carpetas que dicen estar adentro de sí mismas, una
      // adentro de la otra, o en una carpeta que no existe.
      const slot = (i) => DIR_AT + i * 32;
      const fake = (i, name, parent) => {
        assert.equal(d[slot(i) + 28], 0);
        for (let k = 0; k < name.length; k++) d[slot(i) + k] = name.charCodeAt(k);
        d[slot(i) + 28] = 1;
        d[slot(i) + 29] = 1;
        d[slot(i) + 30] = parent;
      };
      fake(60, 'propia', 61);
      fake(61, 'ida', 63);
      fake(62, 'vuelta', 62);
      fake(63, 'huerfana', 200);
    },
  });
  m.names();
  const before = m.disk.slice();
  const out = m.run('hostil');
  assert.doesNotMatch(out, /MAL/);
  assert.equal(out, 'fin\n');
  for (const line of ['cd propia', 'cd ida', 'cd huerfana', 'ls propia']) assert.equal(m.run(line), 'no existe esa carpeta\n');
  assert.doesNotMatch(m.run('ls'), /propia|ida|vuelta|huerfana/);
  m.names();
  assert.deepEqual(m.disk, before);
  // Sigue andando, y esas entradas cuentan como ocupadas.
  assert.equal(m.run('mkdir propia'), '');
  m.run('cd propia');
  assert.equal(m.where(), '/propia');
  assert.equal(m.run('ls'), '');
  assert.equal(m.names().length, pfs.list(before).length + 1);
});

test('paq trabaja en la raíz aunque se lo llame desde una carpeta', async () => {
  const demo = { name: 'demo', version: 1, needs: [], files: { saludo2: 'hola\n' } };
  const m = await machine({ prepare: (d) => pfs.write(d, 'demo.paq', pack(demo)) });
  m.run('mkdir docs');
  m.run('cd docs');
  assert.match(m.run('paq instalar demo'), /demo/);
  assert.deepEqual(m.names('docs'), []);
  assert.equal(m.file('saludo2'), 'hola\n');
  assert.equal(m.where(), '/docs');
  assert.equal(m.run('cat /saludo2'), 'hola\n');
  assert.match(m.run('paq quitar demo'), /demo/);
  assert.equal(m.file('saludo2'), null);

  // Una carpeta con el nombre de un archivo del paquete: no se pisa ni se borra.
  m.run('cd /');
  m.run('mkdir piedra');
  const antes = m.names();
  assert.match(m.run('paq instalar juegos'), /paq: /);
  assert.deepEqual(m.names(), antes);
  assert.equal(m.run('ls piedra'), '');
  assert.equal(m.file('juegos.inst'), null);

  // Los lugares del directorio que ocupan otras carpetas no cuentan como libres.
  const tight = await machine({
    prepare: (d) => {
      pfs.write(d, 'demo.paq', pack(demo));
      pfs.mkdir(d, 'bolsa');
      for (let i = pfs.list(d).length; i < ENTRIES - 1; i++) pfs.write(d, `bolsa/f${i}`, bytes('x'));
    },
  });
  assert.match(tight.run('paq instalar demo'), /no hay lugar en el directorio/);
  assert.equal(tight.file('saludo2'), null);
  tight.run(`rm bolsa/f${ENTRIES - 2}`);
  assert.doesNotMatch(tight.run('paq instalar demo'), /no hay lugar/);
  assert.equal(tight.file('saludo2'), 'hola\n');
});
