import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as pfs from '../src/pfs.js';
import { boot } from './helpers.js';

const text = (bytes) => String.fromCharCode(...bytes);
const pattern = (n, seed = 7) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) % 251);

// Copia el archivo "in" a "out" leyendo de a 100 bytes, para que las lecturas
// y escrituras crucen los límites de sector en cualquier posición.
const COPIA = `
.include "os/lib/sys.inc"
    LI r1, n_in
    LI r2, 0
    LI r0, SYS_OPEN
    SYSCALL
    MOV r9, r0
    LI r1, n_out
    LI r2, 1
    LI r0, SYS_OPEN
    SYSCALL
    MOV r11, r0
loop:
    MOV r1, r9
    LI r2, buf
    LI r3, 100
    LI r0, SYS_READ
    SYSCALL
    CMPI r0, 0
    JLE fin
    MOV r3, r0
    MOV r1, r11
    LI r2, buf
    LI r0, SYS_WRITE
    SYSCALL
    JMP loop
fin:
    LI r0, SYS_EXIT
    SYSCALL
n_in:  .asciz "in"
n_out: .asciz "out"
buf:   .space 100
`;

test('ls y df muestran el contenido y el espacio del disco', async () => {
  const m = await boot();
  const out = m.command('ls');
  assert.match(out, new RegExp(`\\nsh {18}${m.system.programs.sh.length} bytes\\n`));
  assert.match(out, /\nhola +\d+ bytes\n/);
  const free = Number(/(\d+) bytes libres/.exec(m.command('df'))[1]);
  assert.equal(free, pfs.freeSectors(m.disk) * 512);
});

test('escribir crea un archivo que cat muestra y que el anfitrión lee igual', async () => {
  const m = await boot();
  m.command('escribir nota hola mundo cruel');
  assert.match(m.command('cat nota'), /\nhola mundo cruel\n/);
  assert.equal(text(pfs.read(m.disk, 'nota')), 'hola mundo cruel\n');
  assert.match(m.command('ls'), /\nnota +17 bytes\n/);
  // Reemplazar el contenido no deja restos del anterior.
  m.command('escribir nota chau');
  assert.equal(text(pfs.read(m.disk, 'nota')), 'chau\n');
  assert.match(m.command('cat noesta'), /no existe ese archivo/);
});

for (const size of [0, 1, 99, 100, 511, 512, 513, 1024, 3000]) {
  test(`el kernel copia bien un archivo de ${size} bytes`, async () => {
    const data = pattern(size);
    const m = await boot({ extra: { copia: COPIA }, prepare: (d) => pfs.write(d, 'in', data) });
    const free = pfs.freeSectors(m.disk);
    m.command('copia');
    assert.deepEqual(pfs.read(m.disk, 'out'), data);
    assert.equal(pfs.freeSectors(m.disk), free - Math.ceil(size / 512));
    m.command('cp in otro');
    assert.deepEqual(pfs.read(m.disk, 'otro'), data);
  });
}

test('borrar un archivo del medio y escribir uno más grande no toca a los vecinos', async () => {
  const a = pattern(1500, 1), b = pattern(1500, 2), c = pattern(1500, 3), big = pattern(5000, 4);
  const m = await boot({
    prepare: (d) => { pfs.write(d, 'a', a); pfs.write(d, 'b', b); pfs.write(d, 'c', c); pfs.write(d, 'big', big); },
  });
  const free = pfs.freeSectors(m.disk);
  m.command('rm b');
  assert.equal(pfs.freeSectors(m.disk), free + 3);
  assert.equal(pfs.read(m.disk, 'b'), null);
  m.command('cp big b'); // ocupa el hueco de 3 sectores y sigue en otra parte
  assert.equal(pfs.freeSectors(m.disk), free + 3 - 10);
  assert.deepEqual(pfs.read(m.disk, 'b'), big);
  assert.deepEqual(pfs.read(m.disk, 'a'), a);
  assert.deepEqual(pfs.read(m.disk, 'c'), c);
  assert.deepEqual(pfs.read(m.disk, 'big'), big);
  assert.doesNotMatch(m.command('rm b'), /no se pudo/);
  assert.match(m.command('rm b'), /no se pudo borrar/);
  assert.equal(pfs.freeSectors(m.disk), free + 3);
});

test('con el disco lleno se avisa y el sistema sigue', async () => {
  const data = pattern(2048);
  const m = await boot({
    prepare: (d) => {
      pfs.write(d, 'dato', data);
      pfs.write(d, 'relleno', new Uint8Array((pfs.freeSectors(d) - 2) * 512));
    },
  });
  assert.equal(pfs.freeSectors(m.disk), 2);
  assert.match(m.command('cp dato copia'), /el disco esta lleno/);
  assert.equal(pfs.freeSectors(m.disk), 0);
  assert.match(m.command('escribir x y'), /no se pudo crear|el disco esta lleno/);
  assert.deepEqual(pfs.read(m.disk, 'dato'), data);
  m.command('rm copia');
  m.command('rm x');
  assert.equal(pfs.freeSectors(m.disk), 2);
  assert.match(m.command('hola'), /Hola desde/);
});

test('el directorio tiene un límite de 128 archivos', async () => {
  assert.equal(pfs.PFS.DIR_ENTRIES, 128);
  const m = await boot({
    prepare: (d) => { for (let i = pfs.list(d).length; i < pfs.PFS.DIR_ENTRIES; i++) pfs.write(d, `f${i}`, pattern(10, i)); },
  });
  assert.match(m.command('escribir uno mas'), /no se pudo crear/);
  m.command(`rm f${pfs.PFS.DIR_ENTRIES - 1}`);
  assert.doesNotMatch(m.command('escribir uno mas'), /no se pudo/);
  assert.equal(text(pfs.read(m.disk, 'uno')), 'mas\n');
});

test('un archivo abierto no se puede borrar; al morir el proceso se libera', async () => {
  const holder = `
.include "os/lib/sys.inc"
    LI r1, name
    LI r2, 0
    LI r0, SYS_OPEN
    SYSCALL
loop:
    JMP loop
name: .asciz "dato"
`;
  const m = await boot({ extra: { holder }, prepare: (d) => pfs.write(d, 'dato', pattern(700)) });
  m.command('bg holder');
  m.cpu.run(200_000);
  assert.match(m.command('rm dato'), /no se pudo borrar/);
  assert.match(m.command('escribir dato pisado'), /no se pudo crear/);
  assert.deepEqual(pfs.read(m.disk, 'dato'), pattern(700));
  m.command('matar 2');
  assert.doesNotMatch(m.command('rm dato'), /no se pudo/);
  assert.equal(pfs.read(m.disk, 'dato'), null);
});

test('copiar un archivo sobre sí mismo se rechaza y no lo rompe', async () => {
  const m = await boot();
  assert.match(m.command('cp hola hola'), /no se pudo crear el destino/);
  assert.deepEqual(pfs.read(m.disk, 'hola'), m.system.programs.hola);
  assert.match(m.command('hola'), /Hola desde/);
});

test('un programa copiado por el kernel se puede ejecutar', async () => {
  const m = await boot();
  m.command('cp primos p2');
  assert.deepEqual(pfs.read(m.disk, 'p2'), m.system.programs.primos);
  assert.match(m.command('p2'), /89 97/);
  // Un archivo que no es un programa no tira abajo el sistema.
  m.command('escribir basura zzzzzzzzzzzzzzzz');
  m.command('basura');
  assert.match(m.command('hola'), /Hola desde/);
});

test('los archivos sobreviven a un reinicio de la máquina', async () => {
  const m = await boot();
  m.command('escribir nota persistente');
  m.command('cp primos p2');
  m.command('rm crash');
  const m2 = await boot({ disk: m.disk });
  assert.match(m2.command('cat nota'), /\npersistente\n/);
  assert.match(m2.command('p2'), /89 97/);
  // Los programas del sistema se reinstalan en cada arranque.
  assert.match(m2.command('crash'), /terminado: acceso a memoria/);
});

test('sin un disco válido el kernel se detiene con un mensaje', async () => {
  await assert.rejects(boot({ prepare: (d) => d.fill(0, 0, 4) }), /No hay un disco PFS valido/);
});

test('punteros y tamaños hostiles devuelven error sin dañar al kernel', async () => {
  // Cada caso debe devolver -1; si alguno no lo hace, se muestra su número.
  const cases = [
    ['SYS_OPEN', '0x7FFFFFF0', '0', '0'],           // nombre fuera de la memoria
    ['SYS_OPEN', '0x7FFF', '1', '0'],               // nombre sin terminar al final de la memoria
    ['SYS_OPEN', 'vacio', '1', '0'],                // nombre vacío
    ['SYS_OPEN', 'largo', '1', '0'],                // nombre demasiado largo
    ['SYS_OPEN', 'name', '7', '0'],                 // modo inexistente
    ['SYS_READ', 'r9', '0x7FF0', '0x100'],          // el final del búfer se sale
    ['SYS_READ', 'r9', '0x7FFFFFF0', '0x7FFFFFF0'], // la suma desborda
    ['SYS_READ', 'r9', '-4', '16'],                 // puntero negativo
    ['SYS_READ', 'r9', 'buf', '-1'],                // tamaño negativo
    ['SYS_READ', '99', 'buf', '4'],                 // descriptor inexistente
    ['SYS_READ', '-1', 'buf', '4'],
    ['SYS_WRITE', 'r9', 'buf', '4'],                // abierto solo para leer
    ['SYS_WRITE', '3', 'buf', '4'],                 // descriptor sin abrir
    ['SYS_CLOSE', '5', '0', '0'],
    ['SYS_READDIR', '0', '0x7FF0', '0'],            // la entrada no entra
    ['SYS_READDIR', '0', '0x80000000', '0'],
    ['SYS_UNLINK', '0x8000', '0', '0'],
    ['SYS_SPAWN', '0x7FFFFFFF', '0', '0'],
    ['SYS_SPAWN', 'name', '0x7FFFFFFF', '0'],       // argumentos fuera de la memoria
  ];
  const body = cases.map(([sys, a, b, c], i) => `
    ${a === 'r9' ? 'MOV r1, r9' : `LI r1, ${a}`}
    LI r2, ${b}
    LI r3, ${c}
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
    LI r1, name
    LI r2, 0
    LI r0, SYS_OPEN
    SYSCALL
    MOV r9, r0
${body}
    LI r1, s_fin
    CALL u_puts
    LI r0, SYS_EXIT
    SYSCALL
.include "os/lib/ulib.inc"
name:  .asciz "dato"
vacio: .asciz ""
largo: .asciz "nombre-de-veinte-car"
s_bad: .asciz " MAL\\n"
s_fin: .asciz "fin\\n"
buf:   .space 16
`;
  const m = await boot({ extra: { hostil }, prepare: (d) => pfs.write(d, 'dato', pattern(700)) });
  const before = m.disk.slice();
  const out = m.command('hostil');
  assert.doesNotMatch(out, /MAL/);
  assert.match(out, /\nfin\n/);
  assert.deepEqual(m.disk, before);
  assert.match(m.command('hola'), /Hola desde/);
});

test('se pueden abrir como mucho 8 archivos a la vez y los descriptores se reciclan', async () => {
  const abrir = `
.include "os/lib/sys.inc"
    LI r8, 0
loop:
    LI r1, name
    LI r2, 0
    LI r0, SYS_OPEN
    SYSCALL
    CMPI r0, 0
    JLT lleno
    ADDI r8, r8, 1
    JMP loop
lleno:
    MOV r1, r8
    CALL u_putdec
    LI r1, s_abiertos
    CALL u_puts
    LI r0, SYS_EXIT
    SYSCALL
.include "os/lib/ulib.inc"
name: .asciz "hola"
s_abiertos: .asciz " abiertos\\n"
`;
  const m = await boot({ extra: { abrir } });
  assert.match(m.command('abrir'), /\n8 abiertos\n/);
  assert.match(m.command('abrir'), /\n8 abiertos\n/); // al terminar se cerraron todos
});

// --- Discos dañados -------------------------------------------------------
// El disco del navegador es un dato guardado: puede venir roto. El kernel no
// debe colgarse ni detenerse, pase lo que pase con un archivo dañado.

const dv = (d) => new DataView(d.buffer, d.byteOffset, d.byteLength);
const FAT = (s) => 512 + 4 * s;
function entryAt(d, name) {
  for (let i = 0; i < pfs.PFS.DIR_ENTRIES; i++) {
    const at = 17 * 512 + i * 32;
    let n = '';
    for (let j = 0; j < 20 && d[at + j]; j++) n += String.fromCharCode(d[at + j]);
    if (n === name && dv(d).getInt32(at + 28, true) === 1) return at;
  }
  throw new Error(`no está ${name}`);
}
const firstOf = (d, name) => dv(d).getInt32(entryAt(d, name) + 24, true);

const DAMAGE = {
  'una cadena que vuelve sobre sí misma': (d) => {
    const s = firstOf(d, 'roto');
    dv(d).setInt32(FAT(s), s, true);
  },
  'un enlace fuera del disco': (d) => dv(d).setInt32(FAT(firstOf(d, 'roto')), 999999, true),
  'un enlace a la zona reservada': (d) => dv(d).setInt32(FAT(firstOf(d, 'roto')), 3, true),
  'un enlace negativo': (d) => dv(d).setInt32(FAT(firstOf(d, 'roto')), -7, true),
  'una cadena que termina antes de tiempo': (d) => dv(d).setInt32(FAT(firstOf(d, 'roto')), -1, true),
  'un tamaño negativo': (d) => dv(d).setInt32(entryAt(d, 'roto') + 20, -5, true),
  'un tamaño enorme': (d) => dv(d).setInt32(entryAt(d, 'roto') + 20, 0x7fffffff, true),
  'un primer sector fuera del disco': (d) => dv(d).setInt32(entryAt(d, 'roto') + 24, 5000, true),
  'un primer sector en la zona reservada': (d) => dv(d).setInt32(entryAt(d, 'roto') + 24, 1, true),
};

for (const [what, damage] of Object.entries(DAMAGE)) {
  test(`un archivo con ${what} no cuelga ni detiene al kernel`, async () => {
    const sano = pattern(1500, 9);
    const m = await boot({
      prepare: (d) => { pfs.write(d, 'sano', sano); pfs.write(d, 'roto', pattern(1500)); damage(d); },
    });
    const fat0 = m.disk.slice(512, 512 + 4 * 21);
    for (const cmd of ['cat roto', 'cp roto copia', 'roto', 'ls', 'df', 'rm roto', 'rm copia', 'escribir nuevo dato']) {
      m.command(cmd, 20_000_000);
    }
    // Los sectores reservados siguen reservados y el archivo vecino está intacto.
    assert.deepEqual(m.disk.slice(512, 512 + 4 * 21), fat0);
    assert.deepEqual(pfs.read(m.disk, 'sano'), sano);
    assert.equal(text(pfs.read(m.disk, 'nuevo')), 'dato\n');
    assert.match(m.command('hola'), /Hola desde/);
  });
}

test('ejecutar un archivo demasiado grande o vacío se rechaza', async () => {
  const m = await boot({
    prepare: (d) => { pfs.write(d, 'grande', pattern(0x7000 + 1)); pfs.write(d, 'vacio', new Uint8Array(0)); },
  });
  assert.match(m.command('grande'), /no existe ese comando o programa/);
  m.command('vacio', 20_000_000);
  assert.match(m.command('hola'), /Hola desde/);
  const free = Number(/(\d+) bytes libres/.exec(m.command('mem'))[1]);
  m.command('grande');
  assert.equal(Number(/(\d+) bytes libres/.exec(m.command('mem'))[1]), free);
});
