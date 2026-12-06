import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hub, seeded } from '../src/net.js';
import * as pfs from '../src/pfs.js';
import { boot } from './helpers.js';

const LONG = 2_000_000_000;
const bytes = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));

// Un texto de ese largo exacto, con renglones que se distinguen entre sí.
function lines(size, tag = 'renglon') {
  let out = '';
  for (let i = 0; out.length < size; i++) out += `${tag} ${String(i).padStart(4, '0')} ${'abcdefghijklmnopqrstuvwxyz'.slice(0, i % 27)}\n`;
  return `${out.slice(0, size - 1)}\n`;
}

// Máquinas en red (direcciones 1, 2, ...). `files` deja archivos en todas.
async function network(count, { files = {}, hub: hubOptions = {} } = {}) {
  const hub = new Hub(hubOptions);
  const machines = [];
  for (let i = 0; i < count; i++) {
    const m = await boot({ prepare: (d) => { for (const [name, text] of Object.entries(files)) pfs.write(d, name, bytes(text)); } });
    hub.attach(m.cpu, i + 1);
    m.step = (cycles) => hub.run(cycles);
    m.run = (line) => m.command(line, LONG).replace(/pampa> $/, '').slice(line.length + 1);
    m.type = (text) => { for (const ch of text) m.cpu.pushKey(ch.charCodeAt(0)); };
    // Abre el navegador en esa dirección, le da esas órdenes y sale.
    // Devuelve lo que mostró después de cada una (la primera es la dirección).
    m.browse = (address, ...orders) => {
      m.mark = m.out.length;
      m.type(`navegador ${address}\n${orders.map((o) => `${o}\n`).join('')}salir\n`);
      const out = m.until((s) => s.endsWith('pampa> '), LONG);
      const parts = out.slice(out.indexOf('\n') + 1).split('ir> ');
      return parts.slice(0, -1).map((part, i) => (i === 0 ? part : part.slice(orders[i - 1].length + 1)));
    };
    machines.push(m);
  }
  return [hub, ...machines];
}

// Lo que el navegador muestra de un archivo que no es HTML.
const shown = (address, text) => `--- p://${address} (${text.length} bytes) ---\n${text}`;

async function serving(count, options) {
  const [hub, a, b, ...rest] = await network(count, options);
  b.command('bg servidor');
  b.until('servidor: atendiendo en p://2/\n');
  return [hub, a, b, ...rest];
}

test('el navegador pide páginas a otra máquina y sigue los enlaces', async () => {
  const [hub, a, b] = await serving(2);
  const out = a.browse('2/', '1', '1', '2', 'atras', 'atras', 'enlaces', '7', 'nada.htm', '', 'p://2/pampa.htm');
  assert.match(out[0], /^--- p:\/\/2\/ \(\d+ bytes\) ---\n\[ PampaOS en red \]\n\n== Bienvenido a la red de PampaOS ==\n/);
  assert.match(out[0], /\n {2}\* Como viaja una pagina\[1\]: paquetes, acuses y repeticiones\.\n {2}\* Que es PampaOS\[2\]\.\n/);
  for (const line of out[0].split('\n')) assert.ok(line.length <= 64, line);
  assert.match(out[1], /^--- p:\/\/2\/red\.htm \(\d+ bytes\) ---\n\[ Como viaja una pagina \]/);
  assert.match(out[1], /\nVolver al inicio\[1\]\n$/);
  assert.equal(out[2], out[0].replace('p://2/ ', 'p://2/index.htm '));   // el enlace de vuelta
  assert.match(out[3], /^--- p:\/\/2\/pampa\.htm /);
  assert.match(out[3], /Menor que <un sistema de verdad>, pero/);        // &lt; y &gt;
  assert.match(out[3], /Volver al inicio\[1\] & la red\[2\]\n$/);          // &amp;
  assert.equal(out[4], out[2]);                                          // atras
  assert.equal(out[5], out[1]);
  assert.equal(out[6], '1  index.htm\n');
  assert.equal(out[7], 'navegador: no hay un enlace con ese numero\n');
  assert.equal(out[8], 'navegador: la maquina 2 dice: no existe esa pagina\n');
  assert.match(out[9], /^Va: el numero de un enlace/);
  assert.equal(out[10], out[3]);
  // El servidor anotó cada pedido.
  assert.match(b.out, /servidor: 1 pidio index\.htm: \d+ bytes\nservidor: 1 pidio red\.htm: 1\d\d\d bytes\n/);
  assert.match(b.out, /servidor: 1 pidio nada\.htm: no existe\n/);
  assert.equal(hub.stats.lost + hub.stats.overflow + hub.stats.unreachable, 0);
});

test('una máquina sola se sirve a sí misma, y un archivo cualquiera se ve tal cual', async () => {
  const [, a] = await network(1);
  assert.deepEqual(a.browse('1/'), ['navegador: la maquina 1 no responde\n']);
  a.command('bg servidor callado');
  a.until('servidor: atendiendo en p://1/\n');
  a.run('escribir nota hola desde el disco');
  const out = a.browse('1/nota', '/');
  assert.equal(out[0], shown('1/nota', 'hola desde el disco\n'));
  assert.match(out[1], /^--- p:\/\/1\/ \(\d+ bytes\) ---\n\[ PampaOS en red \]/);
  assert.doesNotMatch(a.out, /pidio/);                                   // callado
  // No puede haber dos servidores en la misma máquina.
  assert.equal(a.run('servidor'), 'servidor: no pude abrir el puerto 80 (hay otro servidor, o no hay red)\n');
});

test('sin red el navegador y el servidor lo dicen', async () => {
  const m = await boot();
  m.run = (line) => m.command(line, LONG).replace(/pampa> $/, '').slice(line.length + 1);
  assert.equal(m.run('navegador 2/'), 'navegador: esta maquina no esta en ninguna red\n');
  assert.match(m.run('servidor'), /^servidor: no pude abrir el puerto 80/);
});

test('direcciones mal escritas y máquinas que no están', async () => {
  const [, a] = await serving(2);
  const out = a.browse('9/', '0/', '300/x', `2/${'n'.repeat(20)}`, `2/${'n'.repeat(19)}`, 'p://2', '9');
  assert.equal(out[0], 'navegador: la maquina 9 no responde\n');
  assert.equal(out[1], 'navegador: las maquinas van de la 1 a la 254\n');
  assert.equal(out[2], 'navegador: las maquinas van de la 1 a la 254\n');
  assert.equal(out[3], 'navegador: el nombre de una pagina lleva hasta 19 letras\n');
  assert.equal(out[4], 'navegador: la maquina 2 dice: no existe esa pagina\n');
  assert.match(out[5], /^--- p:\/\/2\/ /);
  assert.equal(out[6], 'navegador: no hay un enlace con ese numero\n');     // un número solo es un enlace
});

test('tamaños justos: vacía, un bloque exacto, varios, y el máximo', async () => {
  const files = { vacio: '', b200: lines(200), b400: lines(400), b201: lines(201), max: lines(8000), pasa: lines(8300) };
  const [hub, a, b] = await serving(2, { files });
  const out = a.browse('2/vacio', 'b200', 'b400', 'b201', 'max', 'pasa', 'b200');
  assert.equal(out[0], '--- p://2/vacio (0 bytes) ---\n');
  assert.equal(out[1], shown('2/b200', files.b200));
  assert.equal(out[2], shown('2/b400', files.b400));
  assert.equal(out[3], shown('2/b201', files.b201));
  assert.equal(out[4], shown('2/max', files.max));
  // Más grande que lo que el navegador puede guardar: lo dice y sigue en la anterior.
  assert.equal(out[5], 'navegador: esa pagina es muy grande (mas de 8000 bytes)\n');
  // El servidor deja de insistir y atiende el pedido que sigue.
  assert.equal(out[6], shown('2/b200', files.b200));
  assert.match(b.out, /servidor: 1 pidio pasa: 8000 bytes y se corto\n/);
  assert.equal(hub.stats.lost, 0);
});

test('con un cable que pierde, repite y daña paquetes, la página llega entera', async () => {
  const files = { largo: lines(7000), corto: lines(150, 'corto') };
  let lost = 0;
  for (const seed of [1, 2, 3]) {
    const [hub, a] = await serving(2, { files, hub: { loss: 0.1, duplicate: 0.1, corrupt: 0.1, random: seeded(seed) } });
    const out = a.browse('2/largo', 'corto', 'largo');
    assert.equal(out[0], shown('2/largo', files.largo), `semilla ${seed}`);
    assert.equal(out[1], shown('2/corto', files.corto), `semilla ${seed}`);
    assert.equal(out[2], out[0], `semilla ${seed}`);
    assert.ok(hub.stats.lost > 5 && hub.stats.duplicated > 5 && hub.stats.corrupted > 5);
    lost += hub.stats.lost;
  }
  assert.ok(lost > 30);
});

test('si se pierde el último acuse, la página llegó igual y el servidor no se queda esperando', async () => {
  const files = { uno: lines(500), dos: lines(300, 'dos') };
  const [hub, a, b] = await serving(2, { files });
  // Bloques de "uno": 0, 1 y 2 (el último). Se pierde el acuse del 2, siempre.
  hub.drop = (f) => f[0] === 2 && f[6] === 65 && f[8] === 2;
  const before = a.cpu.cycles;
  const out = a.browse('2/uno', 'dos');
  assert.equal(out[0], shown('2/uno', files.uno));
  assert.equal(out[1], shown('2/dos', files.dos));
  assert.match(b.out, /servidor: 1 pidio uno: 500 bytes \(sin el acuse final\)\nservidor: 1 pidio dos: 300 bytes\n/);
  // Seis intentos de 100 tics y el pedido que quedó esperando: menos de 1000 tics.
  assert.ok(a.cpu.cycles - before < 1000 * 20_000, `${(a.cpu.cycles - before) / 20_000} tics`);
});

test('si matan al navegador a mitad de una bajada, la que sigue no se mezcla con la anterior', async () => {
  const files = { largo: lines(7000), otro: lines(900, 'otro') };
  const [hub, a, b] = await serving(2, { files });
  a.mark = a.out.length;
  a.type('navegador 2/largo\n');
  const sent = hub.stats.sent;
  while (hub.stats.sent < sent + 12) hub.run(2000);      // ya van algunos bloques
  a.cpu.pushKey(3);                                      // Ctrl+C
  a.until((s) => s.endsWith('pampa> '));
  assert.doesNotMatch(a.out.slice(a.mark), /---/);
  // Enseguida, otra página: el servidor todavía está repitiendo un bloque de la anterior.
  const out = a.browse('2/otro', 'largo');
  assert.equal(out[0], shown('2/otro', files.otro));
  assert.equal(out[1], shown('2/largo', files.largo));
  assert.match(b.out, /servidor: 1 pidio largo: \d+ bytes y se corto\nservidor: 1 pidio otro: 900 bytes\n/);
});

test('dos navegadores a la vez: el servidor atiende de a uno y los dos reciben su página', async () => {
  const files = { para1: lines(6000, 'uno'), para3: lines(6000, 'tres') };
  const [, a, b, c] = await serving(3, { files });
  a.mark = a.out.length;
  c.mark = c.out.length;
  a.type('navegador 2/para1\nsalir\n');
  c.type('navegador 2/para3\nsalir\n');
  const outA = a.until((s) => s.endsWith('pampa> '), LONG);
  const outC = c.until((s) => s.endsWith('pampa> '), LONG);
  assert.ok(outA.includes(shown('2/para1', files.para1)));
  assert.ok(outC.includes(shown('2/para3', files.para3)));
  assert.match(b.out, /servidor: [13] pidio para[13]: 6000 bytes\nservidor: [13] pidio para[13]: 6000 bytes\n/);
});

test('con las dos máquinas ocupadas en otra cosa, la página igual llega', async () => {
  const files = { largo: lines(4000) };
  const [, a, b] = await serving(2, { files });
  for (const m of [a, b]) for (let i = 0; i < 4; i++) m.command('bg bucle');
  const out = a.browse('2/largo');
  assert.equal(out[0], shown('2/largo', files.largo));
});

test('una página mal escrita no rompe al navegador', async () => {
  const many = Array.from({ length: 30 }, (_, i) => `<a href="p${i}.htm">e${i}</a>`).join(' ');
  const files = {
    'sinfin.htm': '<p>hola <a href="otra.htm',
    'entidad.htm': '<p>uno &am dos &lt;tres&gt; &noexiste; &',
    'muchos.htm': `<p>${many}</p>`,
    'largo.htm': `<a href="${'x'.repeat(100)}">largo</a> <a href=sin>comillas</a> <a href='si'>simples</a> <a>sin destino</a> <a href="">vacio</a>`,
    'palabra.htm': `<p>${'w'.repeat(200)} fin`,
    'oculto.htm': '<P>Antes</P><SCRIPT>var x = "<p>no</p>";</SCRIPT><style>p { color: red }</style><H1>Despues</H1>',
    'raro.htm': `<p>a\u0000b\u00e9c\u007fd<<>></p><br><br><li>suelto<title>`,
    'renglon.htm': `<p>${'palabra '.repeat(300)}</p>`,
    'solo.htm': '<',
  };
  const [, a] = await serving(2, { files });
  const out = a.browse('2/sinfin.htm', 'entidad.htm', 'muchos.htm', 'enlaces', 'largo.htm', 'enlaces', '1', 'palabra.htm', 'oculto.htm', 'raro.htm', 'renglon.htm', 'solo.htm');
  assert.equal(out[0], '--- p://2/sinfin.htm (25 bytes) ---\nhola\n');
  assert.equal(out[1], '--- p://2/entidad.htm (40 bytes) ---\nuno &am dos <tres> &noexiste; &\n');
  // Se anotan 20 enlaces; los demás quedan como texto.
  assert.match(out[2], /e0\[1\] e1\[2\]/);
  assert.match(out[2], /e19\[20\] e20 e21 /);
  assert.equal(out[3].trim().split('\n').length, 20);
  assert.match(out[4], /\nlargo\[1\] comillas\[2\] simples\[3\] sin destino vacio\n$/);
  assert.equal(out[5], `1  ${'x'.repeat(43)}\n2  sin\n3  si\n`);
  assert.equal(out[6], 'navegador: el nombre de una pagina lleva hasta 19 letras\n');
  assert.equal(out[7], `--- p://2/palabra.htm (207 bytes) ---\n${'w'.repeat(64)}\n${'w'.repeat(64)}\n${'w'.repeat(64)}\n${'w'.repeat(8)} fin\n`);
  assert.equal(out[8], '--- p://2/oculto.htm (96 bytes) ---\nAntes\n\n== Despues ==\n');
  assert.match(out[9], /^--- p:\/\/2\/raro\.htm \(\d+ bytes\) ---\na b\?c\?d/);
  for (const line of out[10].split('\n')) assert.ok(line.length <= 64);
  assert.equal(out[10].match(/palabra/g).length, 300);
  assert.equal(out[11], '--- p://2/solo.htm (1 bytes) ---\n');
  assert.match(a.run('hola'), /Hola desde/);
});
