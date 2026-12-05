import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boot } from './helpers.js';

test('arranca y llega al prompt', async () => {
  const m = await boot();
  assert.match(m.out, /^PampaOS 0\.3/);
  assert.match(m.out, /pampa> $/);
});

test('ejecuta un programa de usuario y vuelve al prompt', async () => {
  const m = await boot();
  assert.match(m.command('hola'), /Hola desde un proceso de usuario/);
  assert.match(m.command('primos'), /\n2 3 5 7 11 13 .* 89 97 \n/);
  assert.match(m.command('noexiste'), /no existe ese comando o programa/);
});

test('la protección de memoria termina al proceso culpable y el sistema sigue', async () => {
  const m = await boot();
  const out = m.command('crash');
  assert.match(out, /\[kernel\] proceso 2 \(crash\) terminado: acceso a memoria fuera de su region/);
  assert.doesNotMatch(out, /ERROR/);
  assert.match(m.command('hola'), /Hola desde/);
});

test('un programa de usuario no puede usar instrucciones privilegiadas', async () => {
  const m = await boot({ extra: { priv: '    MFC r1, status\n    LI r0, 0\n    SYSCALL\n' } });
  assert.match(m.command('priv'), /\(priv\) terminado: instruccion ilegal/);
});

test('la división por cero termina solo a ese proceso', async () => {
  const m = await boot({ extra: { div0: '    LI r1, 1\n    LI r2, 0\n    DIV r3, r1, r2\n' } });
  assert.match(m.command('div0'), /\(div0\) terminado: division por cero/);
});

test('el temporizador desaloja a un proceso que nunca cede el procesador', async () => {
  const m = await boot();
  assert.match(m.command('bg bucle'), /\[pid 2\] en segundo plano/);
  // Con bucle girando sin parar, la shell y otros programas siguen andando.
  assert.match(m.command('primos'), /89 97/);
  assert.match(m.command('ps'), /2    listo       bucle/);
  m.command('matar 2');
  assert.doesNotMatch(m.command('ps'), /bucle/);
});

test('dos procesos en segundo plano se alternan', async () => {
  const m = await boot();
  m.command('bg contar');
  m.command('bg contar');
  m.mark = 0;
  const out = m.until((s) => s.includes('[pid 2] cuenta 5') && s.includes('[pid 3] cuenta 5'), 200_000_000);
  assert.ok(out.indexOf('[pid 3] cuenta 1') < out.indexOf('[pid 2] cuenta 3'), out);
});

test('el asignador recupera toda la memoria cuando los procesos terminan', async () => {
  const m = await boot();
  const free = () => Number(/(\d+) bytes libres/.exec(m.command('mem'))[1]);
  const before = free();
  m.command('bg bucle');
  m.command('bg bucle');
  m.command('bg bucle');
  assert.equal(free(), before - 3 * (0x4000 + 8));
  m.command('matar 3'); // libera el del medio primero: deja un hueco
  m.command('matar 2');
  m.command('matar 4');
  assert.equal(free(), before);
  // Si los bloques se fusionaron bien, vuelve a haber un único bloque libre.
  const { cpu, system } = m;
  const head = cpu.dv.getInt32(system.symbols.free_head, true);
  assert.equal(cpu.dv.getInt32(head + 4, true), 0);
});

test('la tabla de procesos tiene un límite y se informa', async () => {
  const m = await boot();
  for (let pid = 2; pid < 8; pid++) assert.match(m.command('bg bucle'), new RegExp(`\\[pid ${pid}\\]`));
  assert.match(m.command('bg bucle'), /no existe ese comando o programa/);
});

test('Ctrl+C corta el programa en primer plano', async () => {
  const m = await boot();
  m.mark = m.out.length;
  for (const ch of 'bucle\n') m.cpu.pushKey(ch.charCodeAt(0));
  m.cpu.run(500_000);
  assert.doesNotMatch(m.out.slice(m.mark), /pampa> $/);
  m.cpu.pushKey(3);
  assert.match(m.until((s) => s.endsWith('pampa> ')), /\^C/);
});

test('Ctrl+C funciona aunque haya teclas sin leer', async () => {
  const m = await boot();
  m.mark = m.out.length;
  for (const ch of 'bucle\n') m.cpu.pushKey(ch.charCodeAt(0));
  m.cpu.run(500_000);
  m.cpu.pushKey('x'.charCodeAt(0));
  m.cpu.run(100_000);
  m.cpu.pushKey(3);
  // La shell vuelve y recién entonces lee la tecla que había quedado.
  assert.match(m.until((s) => s.endsWith('pampa> x')), /\^C/);
});

test('no se puede terminar a idle ni a la shell', async () => {
  const m = await boot();
  assert.match(m.command('matar 0'), /no se pudo/);
  assert.match(m.command('matar 1'), /no se pudo/);
  assert.match(m.command('matar x'), /no se pudo/);
});

test('retroceso corrige la línea', async () => {
  const m = await boot();
  assert.match(m.command('holx\ba'), /Hola desde/);
});
