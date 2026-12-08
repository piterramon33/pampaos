import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hub, seeded } from '../src/net.js';
import * as pfs from '../src/pfs.js';
import { BITS, chain, decrypt, encrypt, h64, mine, verify } from './cripto.js';
import { boot } from './helpers.js';

const LONG = 2_000_000_000;
const bytes = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const text = (data) => data && String.fromCharCode(...data);
const pattern = (n, seed = 200) => Uint8Array.from({ length: n }, (_, i) => (i * 37 + seed + (i >> 8)) & 255);

function equip(m) {
  m.file = (name) => {
    while (!m.cpu.diskSettled) m.step(100);
    return pfs.read(m.disk, name);
  };
  m.run = (line) => m.command(line, LONG).replace(/pampa> $/, '').slice(line.length + 1);
  return m;
}

// Una máquina con esos archivos ya en el disco: { nombre: bytes o texto }.
async function machine(files = {}) {
  const prepare = (d) => {
    for (const [name, data] of Object.entries(files)) pfs.write(d, name, typeof data === 'string' ? bytes(data) : data);
  };
  return equip(await boot({ prepare }));
}

// Máquinas en red (direcciones 1, 2, ...), cada una con sus archivos.
async function network(disks, hubOptions = {}) {
  const hub = new Hub(hubOptions);
  const machines = [];
  for (const [i, files] of disks.entries()) {
    const m = await machine(files);
    hub.attach(m.cpu, i + 1);
    m.step = (cycles) => hub.run(cycles);
    m.serve = () => {
      m.command('bg servidor callado');
      m.until(`servidor: atendiendo en p://${i + 1}/\n`);
    };
    machines.push(m);
  }
  return [hub, ...machines];
}

// --- resumen ------------------------------------------------------------------

test('H64 da valores fijos y conocidos', () => {
  assert.equal(h64([]), 'ed53e1450780456d');
  assert.equal(h64(bytes('a')), h64([97]));
  assert.notEqual(h64(bytes('a')), h64(bytes('b')));
  // El largo cuenta: ceros de más al final cambian el resumen.
  assert.notEqual(h64([1, 0]), h64([1]));
  assert.notEqual(h64([0, 0, 0, 0]), h64([0, 0, 0]));
  assert.notEqual(h64([0x80]), h64([]));
  assert.equal(h64(pattern(100)), 'bf6be501333fc4e3');
});

test('H64 cambia cerca de la mitad de los bits con un bit de la entrada', () => {
  const bits = (hex) => [...BigInt(`0x${hex}`).toString(2)].filter((b) => b === '1').length;
  const xor = (a, b) => (BigInt(`0x${a}`) ^ BigInt(`0x${b}`)).toString(16);
  let total = 0;
  let count = 0;
  let least = 64;
  for (const size of [1, 4, 5, 33]) {
    const base = pattern(size, 7);
    for (let bit = 0; bit < size * 8; bit++) {
      const other = base.slice();
      other[bit >> 3] ^= 1 << (bit & 7);
      const changed = bits(xor(h64(base), h64(other)));
      total += changed;
      count++;
      least = Math.min(least, changed);
    }
  }
  assert.ok(Math.abs(total / count - 32) < 1.5, `promedio ${total / count}`);
  assert.ok(least >= 14, `mínimo ${least}`);
});

test('H64 no repite resúmenes entre muchas entradas parecidas', () => {
  const seen = new Set();
  for (let i = 0; i < 40_000; i++) seen.add(h64(bytes(`bloque ${i}`)));
  for (let i = 0; i < 2000; i++) seen.add(h64(new Uint8Array((i % 300) + 1).fill(i & 255)));
  assert.equal(seen.size, 42_000);
});

test('resumen da lo mismo que la referencia en todos los largos', async () => {
  const files = {};
  for (const n of [0, 1, 3, 4, 5, 7, 8, 9, 255, 256, 257, 1000]) files[`f${n}`] = pattern(n);
  files.altos = Uint8Array.from([0x80, 0xff, 0xfe, 0x7f, 0x80, 0x81]);
  const m = await machine(files);
  for (const [name, data] of Object.entries(files)) assert.equal(m.run(`resumen ${name}`), `${h64(data)}\n`, name);
  assert.equal(m.run('resumen'), 'uso: resumen ARCHIVO\n');
  assert.equal(m.run('resumen nada'), 'no existe ese archivo\n');
});

// --- cifra --------------------------------------------------------------------

test('cifra cierra y abre archivos de todos los largos', async () => {
  const sizes = [0, 1, 7, 8, 9, 255, 256, 257, 1000];
  const files = Object.fromEntries(sizes.map((n) => [`f${n}`, pattern(n, n)]));
  const m = await machine(files);
  for (const n of sizes) {
    assert.equal(m.run(`cifra cerrar mate f${n} c${n}`), `cifrado: ${n} bytes en c${n}\n`);
    const closed = m.file(`c${n}`);
    assert.equal(closed.length, n + 20);
    assert.equal(text(closed.slice(0, 4)), 'PC1\n');
    // La referencia lo abre, y solo con la clave correcta.
    assert.deepEqual(decrypt('mate', closed), files[`f${n}`]);
    assert.equal(decrypt('mata', closed), null);
    assert.equal(m.run(`cifra abrir mate c${n} a${n}`), `recuperado: ${n} bytes en a${n}\n`);
    assert.deepEqual(m.file(`a${n}`), files[`f${n}`]);
    // El directorio tiene 64 entradas y el sistema ocupa 38: se va limpiando.
    m.run(`rm c${n}`);
    m.run(`rm a${n}`);
  }
  assert.equal(m.file('cifra.tmp'), null);
});

test('lo cifrado no se parece al original ni se repite', async () => {
  const plain = new Uint8Array(800).fill(65);
  const m = await machine({ nota: plain });
  m.run('cifra cerrar mate nota uno');
  m.run('cifra cerrar mate nota dos');
  m.run('cifra cerrar yerba nota tres');
  const [one, two, three] = ['uno', 'dos', 'tres'].map((name) => m.file(name).slice(12, 812));
  // Un texto de 800 letras iguales sale como bytes de toda clase.
  assert.ok(new Set(one).size > 200);
  const ones = one.reduce((sum, x) => sum + x.toString(2).replace(/0/g, '').length, 0);
  assert.ok(Math.abs(ones - 3200) < 250, `bits en uno: ${ones}`);
  // No hay bloques de 8 bytes repetidos, aunque el texto sí se repite.
  const blocks = new Set();
  for (let i = 0; i < 800; i += 8) blocks.add(one.slice(i, i + 8).join());
  assert.equal(blocks.size, 100);
  // El mismo archivo con la misma clave, cifrado en otro momento, sale distinto.
  const same = (a, b) => a.filter((x, i) => x === b[i]).length;
  assert.ok(same(one, two) < 20);
  assert.ok(same(one, three) < 20);
});

test('cifra abre lo que cerró la referencia', async () => {
  const plain = bytes('Un secreto de mentira.\nCon dos renglones.\n');
  const m = await machine({ c1: encrypt('mate', plain, 1234), c2: encrypt('x', new Uint8Array(0), 5), c3: encrypt('abcdefghijklmnopqrstuvwx', pattern(300), 9) });
  assert.equal(m.run('cifra abrir mate c1 nota'), `recuperado: ${plain.length} bytes en nota\n`);
  assert.deepEqual(m.file('nota'), plain);
  assert.equal(m.run('cat nota'), text(plain));
  assert.equal(m.run('cifra abrir x c2 vacio'), 'recuperado: 0 bytes en vacio\n');
  assert.equal(m.file('vacio').length, 0);
  assert.equal(m.run('cifra abrir abcdefghijklmnopqrstuvwx c3 largo'), 'recuperado: 300 bytes en largo\n');
  assert.deepEqual(m.file('largo'), pattern(300));
});

test('con la clave equivocada o un byte cambiado, cifra no entrega nada', async () => {
  const plain = pattern(100, 3);
  const good = encrypt('mate', plain, 77);
  const flip = (at) => { const d = good.slice(); d[at] ^= 1; return d; };
  const m = await machine({
    bien: good,
    arranque: flip(5),
    cuerpo: flip(60),
    primero: flip(12),
    ultimo: flip(111),
    sello: flip(115),
    marca: flip(0),
    corto: good.slice(0, 119),
    largo: Uint8Array.from([...good, 0]),
    chico: good.slice(0, 19),
    texto: 'esto no esta cifrado, es un texto cualquiera\n',
    antes: 'lo que habia antes\n',
  });
  const wrong = 'cifra: la clave no es esa, o el archivo cambio\n';
  assert.equal(m.run('cifra abrir mata bien antes'), wrong);
  assert.equal(m.run('cifra abrir Mate bien antes'), wrong);
  for (const name of ['arranque', 'cuerpo', 'primero', 'ultimo', 'sello', 'corto', 'largo']) {
    assert.equal(m.run(`cifra abrir mate ${name} antes`), wrong, name);
  }
  for (const name of ['marca', 'chico', 'texto']) {
    assert.equal(m.run(`cifra abrir mate ${name} antes`), 'cifra: ese archivo no fue cifrado con cifra\n', name);
  }
  // Ningún intento fallido tocó la salida ni dejó restos.
  assert.equal(text(m.file('antes')), 'lo que habia antes\n');
  assert.equal(m.file('cifra.tmp'), null);
  assert.equal(m.run('cifra abrir mate bien antes'), 'recuperado: 100 bytes en antes\n');
  assert.deepEqual(m.file('antes'), plain);
});

test('cifra rechaza las órdenes que no puede cumplir', async () => {
  const m = await machine({ nota: 'hola\n' });
  const usage = /^uso: cifra cerrar CLAVE ARCHIVO SALIDA/;
  assert.match(m.run('cifra'), usage);
  assert.match(m.run('cifra cerrar mate nota'), usage);
  assert.match(m.run('cifra cerrar mate nota otra mas'), usage);
  assert.match(m.run('cifra romper mate nota otra'), usage);
  assert.equal(m.run('cifra cerrar mate nada otra'), 'cifra: no existe ese archivo\n');
  assert.equal(m.run('cifra cerrar mate nota nota'), 'cifra: la salida tiene que tener otro nombre\n');
  assert.equal(m.run('cifra cerrar mate nota cifra.tmp'), 'cifra: la salida tiene que tener otro nombre\n');
  assert.equal(m.run(`cifra cerrar ${'k'.repeat(25)} nota otra`), 'cifra: la clave lleva hasta 24 letras\n');
  assert.equal(m.run(`cifra cerrar mate nota ${'n'.repeat(20)}`), 'cifra: un nombre lleva hasta 19 letras\n');
  // Una orden que llena el renglón del shell pudo haber perdido el final.
  const cut = `cifra cerrar ${'k'.repeat(24)} nota ${'s'.repeat(19)}`;
  assert.equal(cut.length, 62);
  assert.equal(m.run(cut), 'cifra: la orden es muy larga y el shell la pudo haber cortado\n');
  assert.equal(m.run(`cifra cerrar ${'k'.repeat(24)} nota ${'s'.repeat(18)}`), `cifrado: 5 bytes en ${'s'.repeat(18)}\n`);
  assert.equal(text(m.file('nota')), 'hola\n');
  assert.equal(m.file('otra'), null);
});

test('si el disco se llena, cifra no deja un archivo a medias', async () => {
  // Un disco al que le quedan unos 20 KB libres y un archivo de 60 KB para cifrar.
  const m = equip(await boot({
    prepare: (d) => {
      pfs.write(d, 'grande', pattern(60_000));
      pfs.write(d, 'relleno', new Uint8Array(pfs.freeSectors(d) * 512 - 20_000));
    },
  }));
  const free = pfs.freeSectors(m.disk);
  assert.equal(m.run('cifra cerrar mate grande salida'), 'cifra: no se pudo guardar (el disco esta lleno?)\n');
  assert.equal(m.file('salida'), null);
  assert.equal(m.file('cifra.tmp'), null);
  assert.equal(pfs.freeSectors(m.disk), free);
});

// --- cadena -------------------------------------------------------------------

const GOOD = /^cadena en orden: (\d+) bloques\n$/;

test('cadena mina bloques que enganchan y la referencia los da por buenos', async () => {
  const m = await machine();
  assert.equal(m.run('cadena ver'), 'Todavia no hay cadena. Empezala con: cadena agregar TEXTO\n');
  const texts = ['primer bloque', 'Ana le paso 5 a Luis', 'x'];
  const hashes = [];
  texts.forEach((data, i) => {
    const out = m.run(`cadena agregar ${data}`);
    const match = new RegExp(`^bloque ${i} minado en (\\d+) intentos: ([0-9a-f]{16})\\n$`).exec(out);
    assert.ok(match, out);
    hashes.push(match[2]);
    // La prueba de trabajo: el resumen empieza con BITS bits en cero.
    assert.equal(parseInt(match[2].slice(0, 8), 16) >>> (32 - BITS), 0);
  });
  const file = text(m.file('cadena.blq'));
  assert.equal(verify(file), 3);
  const lines = file.trimEnd().split('\n').map((line) => line.split(' '));
  assert.equal(lines[0][1], '0'.repeat(16));
  assert.equal(lines[1][1], hashes[0]);
  assert.equal(lines[2][1], hashes[1]);
  assert.deepEqual(lines.map((l) => l[4]), hashes);
  assert.equal(m.run('cadena ver'), `${texts.map((data, i) => `${i}  ${hashes[i]}  ${data}\n`).join('')}cadena en orden: 3 bloques\n`);
  assert.equal(m.run('cadena revisar'), 'cadena en orden: 3 bloques\n');
  assert.equal(m.file('cadena.tmp'), null);
});

test('cadena da por buena una cadena hecha por la referencia', async () => {
  const good = chain('uno', 'dos con espacios  y signos !"#$%&/()=?', 'x'.repeat(47), 'cuatro');
  assert.equal(verify(good), 4);
  const m = await machine({ 'cadena.blq': good });
  assert.equal(m.run('cadena revisar'), 'cadena en orden: 4 bloques\n');
  assert.match(m.run('cadena agregar cinco'), /^bloque 4 minado en \d+ intentos: /);
  const file = text(m.file('cadena.blq'));
  assert.ok(file.startsWith(good));
  assert.equal(verify(file), 5);
});

test('cadena descubre cualquier cambio y no agrega sobre una cadena rota', async () => {
  const good = chain('uno', 'dos', 'tres', 'cuatro');
  const lines = good.trimEnd().split('\n');
  const join = (list) => `${list.join('\n')}\n`;
  const parts = lines[1].split(' ');
  // Rehacer el bloque 1 con otro texto y su propia prueba de trabajo.
  const forged = mine(1, parts[1], parts[2], 'DOS').trimEnd();
  const cases = {
    'cambiar una letra del texto': [join([lines[0], lines[1].replace(/dos$/, 'doz'), lines[2], lines[3]]), 1, 'el resumen no corresponde a lo que dice el bloque'],
    'cambiar los tics': [join([lines[0], lines[1].replace(` ${parts[2]} `, ` ${Number(parts[2]) + 1} `), lines[2], lines[3]]), 1, 'el resumen no corresponde a lo que dice el bloque'],
    'rehacer un bloque del medio': [join([lines[0], forged, lines[2], lines[3]]), 2, 'no engancha con el bloque anterior'],
    'sacar un bloque': [join([lines[0], lines[2], lines[3]]), 1, 'el numero de bloque no es el que sigue'],
    'cambiar el orden': [join([lines[1], lines[0], lines[2], lines[3]]), 0, 'el numero de bloque no es el que sigue'],
    'repetir un bloque': [join([lines[0], lines[1], lines[1], lines[2]]), 2, 'el numero de bloque no es el que sigue'],
    'empezar por el segundo': [join(lines.slice(1)), 0, 'el numero de bloque no es el que sigue'],
  };
  for (const [what, [file, block, why]] of Object.entries(cases)) {
    assert.equal(verify(file), -1, what);
    const m = await machine({ 'cadena.blq': file });
    const broken = `La cadena no vale. Bloque ${block}: ${why}.\n`;
    assert.equal(m.run('cadena revisar'), broken, what);
    assert.ok(m.run('cadena ver').endsWith(broken), what);
    assert.equal(m.run('cadena agregar otro'), `${broken}No agrego bloques sobre una cadena rota.\n`, what);
    assert.equal(text(m.file('cadena.blq')), file, what);
  }
});

test('un bloque sin prueba de trabajo no vale', async () => {
  // Se busca a mano un nonce cuyo resumen NO empiece con ceros.
  const good = chain('uno');
  const prev = good.split(' ')[4];
  let cheap = '';
  for (let tics = 0; cheap === ''; tics++) {
    const line = mine(1, prev, tics, 'dos');
    if (line.split(' ')[3] !== '00000000') cheap = line;
  }
  // El mismo bloque con el nonce 0: el resumen cambia y ya no tiene los ceros.
  const { H64, hex16 } = await import('./cripto.js');
  const parts = cheap.trimEnd().split(' ');
  const h = new H64().text(`1 ${prev} ${parts[2]} dos\n`).word(0).end();
  assert.notEqual(h[0] >>> (32 - BITS), 0);
  const lazy = `${good}1 ${prev} ${parts[2]} 00000000 ${hex16(h)} dos\n`;
  assert.equal(verify(lazy), -1);
  const m = await machine({ 'cadena.blq': lazy });
  assert.equal(m.run('cadena revisar'), 'La cadena no vale. Bloque 1: le falta la prueba de trabajo.\n');
});

test('cadena rechaza archivos mal formados sin romperse', async () => {
  const good = chain('uno', 'dos');
  const [first, second] = good.trimEnd().split('\n');
  const p = second.split(' ');
  const form = 'el renglon no tiene la forma de un bloque';
  const cases = [
    ['', 0, 'el archivo esta vacio'],
    ['\n', 0, form],
    [good.slice(0, -1), 1, 'el ultimo renglon no termina'],
    [`${first}\n${'x'.repeat(5000)}\n`, 1, 'el renglon es muy largo'],
    [`${first}\n${second}${'y'.repeat(80)}\n`, 1, 'el renglon es muy largo'],
    ['z'.repeat(40_000), 0, 'el ultimo renglon no termina'],
    [`${first}\n\n`, 1, form],
    [`${first}\n01 ${p.slice(1).join(' ')}\n`, 1, form],
    [`${first}\n1  ${p.slice(1).join(' ')}\n`, 1, form],
    [`${first}\n${[p[0], p[1].toUpperCase(), ...p.slice(2)].join(' ')}\n`, 1, form],
    [`${first}\n${[...p.slice(0, 3), p[3].slice(1), ...p.slice(4)].join(' ')}\n`, 1, form],
    [`${first}\n${p.slice(0, 5).join(' ')}\n`, 1, form],
    [`${first}\n${p.slice(0, 5).join(' ')} \n`, 1, form],
    [`${first}\n${p.slice(0, 5).join(' ')} ${'d'.repeat(48)}\n`, 1, form],
    [`${first}\n${p.slice(0, 5).join(' ')} do\ts\n`, 1, form],
    [`${first}\n${[p[0], p[1], '12345678901', ...p.slice(3)].join(' ')}\n`, 1, form],
    [`${first}\n4294967297 ${p.slice(1).join(' ')}\n`, 1, form],
    [`${first}\r\n`, 0, form],
  ];
  const files = Object.fromEntries(cases.map(([file], i) => [`m${i}`, file]));
  const m = await machine(files);
  for (const [i, [file, block, why]] of cases.entries()) {
    assert.equal(verify(file), -1, `caso ${i}`);
    // Cada archivo pasa a ser la cadena por la red, que es por donde entran los ajenos.
    assert.equal(m.run(`cp m${i} cadena.blq`).trim(), '', `caso ${i}`);
    assert.equal(m.run('cadena revisar'), `La cadena no vale. Bloque ${block}: ${why}.\n`, `caso ${i}`);
  }
  // La máquina sigue entera.
  assert.equal(m.run('cp m0 nada'), '');
  assert.match(m.run('hola'), /Hola/);
});

test('cadena rechaza los textos que no puede guardar', async () => {
  const m = await machine();
  const usage = /^uso: cadena agregar TEXTO/;
  assert.match(m.run('cadena'), usage);
  assert.match(m.run('cadena agregar'), usage);
  assert.match(m.run('cadena agregar   '), usage);
  assert.match(m.run('cadena borrar todo'), usage);
  assert.match(m.run('cadena verificar'), usage);
  assert.match(m.run('cadena traer'), usage);
  assert.equal(m.run('cadena traer dos'), 'uso: cadena traer N, con N el numero de la otra maquina (1 a 254)\n');
  assert.equal(m.run('cadena traer 0'), 'uso: cadena traer N, con N el numero de la otra maquina (1 a 254)\n');
  assert.equal(m.run('cadena traer 255'), 'uso: cadena traer N, con N el numero de la otra maquina (1 a 254)\n');
  assert.equal(m.run('cadena traer 2'), 'cadena: esta maquina no esta en ninguna red\n');
  const longest = `cadena agregar ${'t'.repeat(46)}`;
  assert.equal(longest.length, 61);
  assert.match(m.run(longest), /^bloque 0 minado/);
  assert.equal(m.run(`cadena agregar ${'t'.repeat(47)}`), 'cadena: la orden es muy larga y el shell la pudo haber cortado\n');
  assert.equal(verify(text(m.file('cadena.blq'))), 1);
});

test('minar cuesta lo esperado y no se cuelga con una cadena larga', async () => {
  const good = chain(...Array.from({ length: 40 }, (_, i) => `bloque numero ${i}`));
  const m = await machine({ 'cadena.blq': good });
  let tries = 0;
  for (let i = 0; i < 6; i++) {
    const from = m.cpu.instructions;
    const out = m.run(`cadena agregar otro mas ${i}`);
    const n = Number(/minado en (\d+) intentos/.exec(out)[1]);
    tries += n;
    // Cada intento cuesta unas 4 mil instrucciones; el resto es revisar y copiar.
    assert.ok(m.cpu.instructions - from < 3_000_000 + n * 6000, `${m.cpu.instructions - from} con ${n} intentos`);
  }
  // En promedio hacen falta 2^BITS intentos.
  assert.ok(tries > 6 * 2 ** BITS / 8 && tries < 6 * 2 ** BITS * 4, `intentos: ${tries}`);
  assert.equal(verify(text(m.file('cadena.blq'))), 46);
});

// --- cadena por la red -----------------------------------------------------------

test('cadena traer adopta la cadena más larga de otra máquina, y solo esa', async () => {
  const short = chain('a0', 'a1');
  const long = chain('b0', 'b1', 'b2', 'b3');
  const [, a, b] = await network([{ 'cadena.blq': short }, { 'cadena.blq': long }]);
  b.serve();
  assert.equal(a.run('cadena traer 2'), 'La de la maquina 2 tiene 4 bloques y la propia 2: es mas larga, la adopto.\n');
  assert.equal(text(a.file('cadena.blq')), long);
  assert.equal(a.file('cadena.rem'), null);
  // Igual de larga: cada una se queda con la suya.
  assert.equal(a.run('cadena traer 2'), 'La de la maquina 2 tiene 4 bloques y la propia 4: me quedo con la mia.\n');
  // La 1 agrega un bloque y ahora es la 2 la que tiene que ponerse al día.
  assert.match(a.run('cadena agregar hecho en la 1'), /^bloque 4 minado/);
  a.serve();
  assert.equal(b.run('cadena traer 1'), 'La de la maquina 1 tiene 5 bloques y la propia 4: es mas larga, la adopto.\n');
  assert.equal(text(b.file('cadena.blq')), text(a.file('cadena.blq')));
  assert.equal(verify(text(b.file('cadena.blq'))), 5);
  // Y la más corta no pisa a la más larga.
  assert.equal(b.run('cadena traer 1'), 'La de la maquina 1 tiene 5 bloques y la propia 5: me quedo con la mia.\n');
});

test('cadena traer no se cree una cadena ajena que no vale', async () => {
  const mine2 = chain('mio 0', 'mio 1');
  const good = chain('b0', 'b1', 'b2', 'b3', 'b4');
  const lines = good.trimEnd().split('\n');
  const bad = {
    'tocada': [`${[lines[0], lines[1], lines[2].replace(/b2$/, 'B2'), lines[3], lines[4]].join('\n')}\n`, 'Bloque 2: el resumen no corresponde a lo que dice el bloque'],
    'renglon enorme': [`${lines[0]}\n${'x'.repeat(6000)}\n`, 'Bloque 1: el renglon es muy largo'],
    'sin final': [good.slice(0, -1), 'Bloque 4: el ultimo renglon no termina'],
    'vacia': ['', 'Bloque 0: el archivo esta vacio'],
    'basura': [text(pattern(3000)), null],
  };
  for (const [what, [file, why]] of Object.entries(bad)) {
    const [, a, b] = await network([{ 'cadena.blq': mine2 }, { 'cadena.blq': bytes(file) }]);
    b.serve();
    const out = a.run('cadena traer 2');
    if (why) assert.equal(out, `La cadena de esa maquina no vale. ${why}.\nMe quedo con la mia.\n`, what);
    else assert.match(out, /^La cadena de esa maquina no vale\. Bloque 0: .*\.\nMe quedo con la mia\.\n$/, what);
    assert.equal(text(a.file('cadena.blq')), mine2, what);
    assert.equal(a.file('cadena.rem'), null, what);
    assert.equal(a.run('cadena revisar'), 'cadena en orden: 2 bloques\n', what);
  }
});

test('cadena traer avisa cuando no hay de dónde traer', async () => {
  const mine2 = chain('mio 0');
  const [, a, b] = await network([{ 'cadena.blq': mine2 }, {}]);
  // Nadie atiende en la 2, y la 3 no existe.
  assert.equal(a.run('cadena traer 2'), 'cadena: esa maquina no responde (tiene que estar corriendo servidor)\n');
  assert.equal(a.run('cadena traer 3'), 'cadena: esa maquina no responde (tiene que estar corriendo servidor)\n');
  b.serve();
  assert.equal(a.run('cadena traer 2'), 'cadena: esa maquina no tiene una cadena\n');
  assert.equal(text(a.file('cadena.blq')), mine2);
  assert.equal(a.file('cadena.rem'), null);
  // Sin cadena propia, cualquier cadena válida es más larga.
  a.serve();
  assert.equal(b.run('cadena traer 1'), 'La de la maquina 1 tiene 1 bloques y la propia 0: es mas larga, la adopto.\n');
  assert.equal(text(b.file('cadena.blq')), mine2);
});

test('cadena traer reemplaza una cadena propia rota y anda por un cable malo', async () => {
  const good = chain(...Array.from({ length: 30 }, (_, i) => `bloque ${i} de la maquina dos`));
  const broken = chain('uno', 'dos').replace(/dos\n$/, 'tres\n');
  for (const seed of [1, 2]) {
    const faults = { loss: 0.1, duplicate: 0.1, corrupt: 0.1, random: seeded(seed) };
    const [hub, a, b] = await network([{ 'cadena.blq': broken }, { 'cadena.blq': good }], faults);
    b.serve();
    assert.equal(a.run('cadena traer 2'), 'La cadena propia estaba rota.\nLa de la maquina 2 tiene 30 bloques y la propia 0: es mas larga, la adopto.\n');
    assert.equal(text(a.file('cadena.blq')), good);
    assert.ok(hub.stats.lost + hub.stats.corrupted + hub.stats.duplicated > 5);
  }
});
