import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hub, seeded } from '../src/net.js';
import { boot } from './helpers.js';

const LONG = 900_000_000;

// eco: abre el puerto 7 y devuelve cada paquete a quien lo mandó.
const ECO = `var b[64];
func principal(args) {
  var n;
  escribir_num(red_abrir(7));
  escribir("\\n");
  mientras (1) {
    n = red_recibir(b, 240, 100000);
    si (n >= 0) { red_enviar(red_origen(), b, n); }
  }
}`;

// manda DESTINO TEXTO: lo envía desde un puerto cualquiera y espera la vuelta.
const MANDA = `var b[64];
func principal(args) {
  var d = 0;
  var i = 0;
  var n = 0;
  mientras (byte(args, i) >= '0' && byte(args, i) <= '9') { d = d * 10 + byte(args, i) - '0'; i = i + 1; }
  i = i + 1;
  mientras (byte(args, i + n) != 0) { n = n + 1; }
  escribir_num(red_abrir(0));
  escribir(" ");
  escribir_num(red_enviar(d, args + i, n));
  escribir(" ");
  n = red_recibir(b, 255, 2000);
  si (n < 0) { escribir("nada\\n"); devolver; }
  ponerbyte(b, n, 0);
  escribir_num(red_origen());
  escribir(": ");
  escribir(b);
  escribir("\\n");
}`;

const PROGRAMS = { eco: ECO, manda: MANDA };

// Lanza eco en segundo plano y espera a que abra su puerto. El numero del
// puerto y el indicador de la shell pueden salir en cualquier orden.
const eco = (m, port) => {
  m.mark = m.out.length;
  for (const ch of 'bg eco\n') m.cpu.pushKey(ch.charCodeAt(0));
  m.until((s) => s.includes('pampa> ') && s.includes(port + '\n'));
};

// La suma de control de una trama, como la calcula el kernel.
function checksum(frame) {
  let a = frame.length;
  let b = 0;
  for (let i = 0; i < frame.length; i++) {
    if (i === 4 || i === 5) continue;
    a += frame[i];
    b += a;
  }
  return (a ^ (b << 8)) & 0xffff;
}

function frame(to, from, toPort, fromPort, text) {
  const f = Uint8Array.from([to, from, toPort, fromPort, 0, 0, ...Array.from(text, (c) => c.charCodeAt(0))]);
  const sum = checksum(f);
  f[4] = sum & 255;
  f[5] = sum >> 8;
  return f;
}

async function machine(options = {}) {
  const m = await boot({ ...options, pampa: { ...PROGRAMS, ...options.pampa } });
  m.run = (line) => m.command(line, LONG).replace(/pampa> $/, '').slice(line.length + 1);
  return m;
}

// Varias máquinas en una red, con direcciones 1, 2, ... Avanzan a la par.
async function network(count = 2, hubOptions = {}, options = {}) {
  const hub = new Hub(hubOptions);
  const machines = [];
  for (let i = 0; i < count; i++) {
    const m = await machine(options);
    hub.attach(m.cpu, i + 1);
    m.step = (cycles) => hub.run(cycles);
    machines.push(m);
  }
  return [hub, ...machines];
}

test('un paquete va de una máquina a otra y vuelve', async () => {
  const [hub, a, b] = await network(2);
  const frames = [];
  hub.onFrame = (f) => frames.push(Array.from(f));
  eco(b, 519);                         // máquina 2, puerto 7
  assert.equal(a.run('manda 519 hola'), '384 0 519: hola\n');   // desde 1:128
  // En el cable: destino, origen, puertos, suma y los datos.
  assert.equal(frames.length, 2);
  assert.deepEqual(frames[0].slice(0, 4), [2, 1, 7, 128]);
  assert.deepEqual(frames[1].slice(0, 4), [1, 2, 128, 7]);
  assert.equal(String.fromCharCode(...frames[0].slice(6)), 'hola');
  assert.equal(frames[0][4] | (frames[0][5] << 8), checksum(Uint8Array.from(frames[0])));
  // Cada programa nuevo recibe otro puerto: uno recién cerrado no se repite enseguida.
  assert.equal(a.run('manda 519 chau'), '385 0 519: chau\n');
  assert.deepEqual(hub.stats, { sent: 4, delivered: 4, lost: 0, duplicated: 0, corrupted: 0, unreachable: 0, overflow: 0 });
});

test('una máquina se puede hablar a sí misma', async () => {
  const [, a] = await network(1);
  eco(a, 263);
  assert.equal(a.run('manda 263 yo mismo'), '384 0 263: yo mismo\n');
});

test('sin red, abrir un puerto falla y lo demás también', async () => {
  const m = await machine();
  assert.equal(m.run('manda 519 hola'), '-1 -1 nada\n');
});

test('si nadie contesta, la espera vence y el programa sigue', async () => {
  const [hub, a, b] = await network(2);
  const tics = () => parseInt(a.run('tics'), 10);
  const before = tics();
  assert.equal(a.run('manda 2311 hola'), '384 0 nada\n');     // la máquina 9 no existe
  assert.ok(tics() - before >= 2000);
  assert.equal(hub.stats.unreachable, 1);
  // Hay máquina pero nadie abrió ese puerto: se descarta al llegar.
  assert.equal(a.run('manda 519 hola'), '385 0 nada\n');
  assert.equal(hub.stats.delivered, 1);
  assert.match(b.run('hola'), /Hola desde/);
});

test('una trama dañada o que no es para esta máquina se descarta', async () => {
  const [hub, a, b] = await network(2);
  const frames = [];
  eco(b, 519);
  hub.onFrame = (f) => frames.push(Array.from(f));
  const good = frame(2, 1, 7, 99, 'sana');
  const cases = {
    'un bit cambiado en los datos': (f) => { f[7] ^= 4; },
    'un bit cambiado en el origen': (f) => { f[1] ^= 1; },
    'dos letras cambiadas de lugar': (f) => { [f[6], f[7]] = [f[7], f[6]]; },
    'le falta el final': (f) => f.subarray(0, f.length - 1),
    'más corta que el encabezado': (f) => f.subarray(0, 5),
    'más larga que el máximo': () => new Uint8Array(256).fill(2),
    'puerto 0': () => frame(2, 1, 0, 99, 'sana'),
  };
  for (const [what, damage] of Object.entries(cases)) {
    const f = good.slice();
    b.cpu.netReceive(damage(f) ?? f);
    hub.run(2_000_000);
    assert.equal(frames.length, 0, what);
  }
  // La misma trama, sana, sí llega: eco la devuelve a 1:99.
  hub.send(good);
  hub.run(2_000_000);
  assert.equal(frames.length, 2);
  assert.deepEqual(frames[1].slice(0, 4), [1, 2, 99, 7]);
  // Una para otra máquina que el cable entregó acá por error.
  b.cpu.netReceive(frame(3, 1, 7, 99, 'ajena'));
  hub.run(2_000_000);
  assert.equal(frames.length, 2);
  // Con un cable que daña todo, no llega nada y nadie se cuelga.
  hub.faults.corrupt = 1;
  assert.equal(a.run('manda 519 hola'), '384 0 nada\n');
  hub.faults.corrupt = 0;
  assert.equal(a.run('manda 519 hola'), '385 0 519: hola\n');
});

test('el puerto queda libre cuando el programa termina, lo matan o falla', async () => {
  const rompe = `func principal(args) {
    escribir_num(red_abrir(7));
    escribir("\\n");
    ponerbyte(0, 40000, 1);
  }`;
  const [, a] = await network(1, {}, { pampa: { rompe } });
  eco(a, 263);
  assert.match(a.run('rompe'), /^-1\n/);                    // ocupado
  assert.match(a.command('matar 2'), /pampa> $/);
  assert.match(a.run('rompe'), /^263\n\n\[kernel\] proceso \d+ \(rompe\) terminado/);
  eco(a, 263);                                         // otra vez libre
  for (let i = 0; i < 10; i++) assert.match(a.run('manda 263 x'), /^\d+ 0 263: x\n$/);
});

test('el kernel revisa lo que le pasan y no deja mentir el origen', async () => {
  const limites = `var b[64];
  func ver(n) { escribir_num(n); escribir(" "); }
  func principal(args) {
    var yo;
    var i = 0;
    ver(red_enviar(263, "x", 1));          // sin puerto abierto
    ver(red_recibir(b, 240, 0));
    ver(red_origen());
    ver(red_abrir(128));                   // los fijos van de 1 a 127
    ver(red_abrir(-3));
    yo = red_abrir(9);
    ver(yo);
    ver(red_abrir(10));                    // uno por proceso
    ver(red_abrir(0));
    ver(red_enviar(yo, b, 241));           // mas que un paquete
    ver(red_enviar(yo, b, -1));
    ver(red_enviar(yo, 40000, 10));        // fuera de su memoria
    ver(red_enviar(yo, 32760, 10));
    ver(red_recibir(b, 240, 0));           // no llego nada todavia
    ver(red_enviar(yo, "abcdefgh", 8));
    ver(red_recibir(40000, 10, 0));        // bufer fuera de su memoria: se pierde
    ver(red_enviar(yo, "abcdefgh", 8));
    ver(red_recibir(b, 4, 0));             // entra hasta donde hay lugar
    ver(red_origen() == yo);
    ver(red_enviar(yo, b, 0));             // un paquete vacio tambien es un paquete
    ver(red_recibir(b, 240, 0));
    // La cola de un puerto guarda 4: lo demas se pierde.
    mientras (i < 6) { red_enviar(yo, "n", 1); i = i + 1; }
    i = 0;
    mientras (red_recibir(b, 240, 0) == 1) { i = i + 1; }
    ver(i);
    escribir("\\n");
  }`;
  const [, a] = await network(1, {}, { pampa: { limites } });
  assert.equal(a.run('limites'), '-1 -1 -1 -1 -1 265 -1 -1 -1 -1 -1 -1 -1 0 -1 0 4 1 0 0 4 \n');
  assert.match(a.run('hola'), /Hola desde/);
});

test('esperar un paquete no gasta procesador', async () => {
  const [hub, a] = await network(1);
  const idle = () => {
    const before = a.cpu.instructions;
    hub.run(50_000_000);
    return a.cpu.instructions - before;
  };
  const alone = idle();
  eco(a, 263);
  const waiting = idle();
  assert.ok(waiting < alone * 1.2, `${waiting} instrucciones esperando, ${alone} sin nadie`);
  assert.equal(a.run('manda 263 sigue'), '384 0 263: sigue\n');
});

test('el concentrador pierde, repite y daña tramas siempre igual con la misma semilla', async () => {
  const count = (seed) => {
    const hub = new Hub({ loss: 0.3, duplicate: 0.2, corrupt: 0.2, random: seeded(seed) });
    const got = [];
    hub.attach({ netRx: [], netReceive: (f) => got.push(Array.from(f)) }, 2);
    for (let i = 0; i < 200; i++) hub.send(Uint8Array.from([2, 1, i, 0]));
    return { got, stats: hub.stats };
  };
  const one = count(7);
  assert.deepEqual(count(7), one);
  assert.notDeepEqual(count(8).got, one.got);
  assert.ok(one.stats.lost > 30 && one.stats.lost < 90);
  assert.ok(one.stats.duplicated > 10 && one.stats.corrupted > 10);
  // Lo que no se perdió llegó, salvo las que el daño mandó a una máquina que no existe.
  assert.equal(one.got.length, one.stats.delivered);
  assert.equal(one.stats.delivered + one.stats.unreachable, 200 - one.stats.lost + one.stats.duplicated);
  assert.throws(() => new Hub().attach({ netRx: [] }, 0), /inválida/);
  assert.throws(() => new Hub().attach({ netRx: [] }, 255), /inválida/);
});
