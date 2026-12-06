import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as pfs from '../src/pfs.js';
import { boot } from './helpers.js';

const LONG = 900_000_000;
const bytes = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const text = (data) => data && String.fromCharCode(...data);

async function machine(options = {}) {
  const m = await boot(options);
  // Lo que hay en el disco visto desde afuera, cuando el kernel no lo está tocando.
  m.file = (name) => {
    while (!m.cpu.diskSettled) m.cpu.run(100);
    return pfs.read(m.disk, name);
  };
  m.run = (line) => m.command(line, LONG).replace(/pampa> $/, '').slice(line.length + 1);
  return m;
}

// --- renombrar ----------------------------------------------------------------

const RENOMBRAR = `func principal(args) {
  var i = 0;
  mientras (byte(args, i) != ' ') { i = i + 1; }
  ponerbyte(args, i, 0);
  escribir_num(renombrar(args, args + i + 1));
  escribir("\\n");
}`;

test('renombrar cambia el nombre, reemplaza al que hubiera y rechaza lo que no se puede', async () => {
  const m = await machine({
    pampa: { ren: RENOMBRAR },
    prepare: (d) => { pfs.write(d, 'uno', bytes('contenido uno')); pfs.write(d, 'dos', bytes('dos')); },
  });
  const free = pfs.freeSectors(m.disk);
  assert.equal(m.run('ren uno tres'), '0\n');
  assert.equal(m.file('uno'), null);
  assert.equal(text(m.file('tres')), 'contenido uno');
  // Sobre uno que existe: lo reemplaza y devuelve su lugar.
  assert.equal(m.run('ren tres dos'), '0\n');
  assert.equal(m.file('tres'), null);
  assert.equal(text(m.file('dos')), 'contenido uno');
  assert.equal(pfs.freeSectors(m.disk), free + 1);
  // Lo que no se puede: un archivo que no existe, un nombre de más de 19 letras.
  assert.equal(m.run('ren nada x'), '-1\n');
  assert.equal(m.run(`ren dos ${'n'.repeat(20)}`), '-1\n');
  assert.equal(m.run('ren dos dos'), '0\n');
  assert.equal(text(m.file('dos')), 'contenido uno');
  // El nombre nuevo queda en el disco: sigue después de reiniciar.
  const m2 = await machine({ disk: m.disk });
  assert.match(m2.run('cat dos'), /contenido uno/);
});

test('renombrar no toca un archivo que algún proceso tiene abierto', async () => {
  const abierto = `func principal() {
    var fd = abrir("fijo", 0);
    escribir("listo\\n");
    mientras (1) { ceder(); }
  }`;
  const m = await machine({
    pampa: { ren: RENOMBRAR, abierto },
    prepare: (d) => { pfs.write(d, 'fijo', bytes('fijo')); pfs.write(d, 'otro', bytes('otro')); },
  });
  m.mark = m.out.length;
  for (const ch of 'bg abierto\n') m.cpu.pushKey(ch.charCodeAt(0));
  m.until('listo\n');
  m.cpu.run(200_000);
  assert.equal(m.run('ren fijo nuevo'), '-1\n');
  assert.equal(m.run('ren otro fijo'), '-1\n');
  assert.equal(text(m.file('fijo')), 'fijo');
  assert.equal(text(m.file('otro')), 'otro');
});

// --- vc -----------------------------------------------------------------------

test('vc guarda versiones, las lista, las muestra y vuelve a una anterior', async () => {
  const m = await machine();
  m.run('escribir nota hola mundo');
  assert.equal(m.run('vc guardar nota primera version'), 'version 1 guardada\n');
  assert.equal(m.run('vc guardar nota de nuevo'), 'sin cambios desde la version 1\n');
  m.run('escribir nota hola pampa');
  assert.equal(m.run('vc dif nota'), 'renglon 1\n  - hola mundo\n  + hola pampa\n');
  assert.equal(m.run('vc guardar nota cambio el saludo'), 'version 2 guardada\n');
  assert.equal(m.run('vc dif nota'), 'sin cambios\n');
  assert.equal(m.run('vc dif nota 1'), 'renglon 1\n  - hola mundo\n  + hola pampa\n');
  assert.equal(m.run('vc historia nota'), '1  11 bytes  primera version\n2  11 bytes  cambio el saludo\n');
  assert.equal(m.run('vc ver nota 1'), 'hola mundo\n');
  assert.equal(m.run('vc ver nota'), 'hola pampa\n');
  // El historial es un archivo más, con el formato que dice el programa.
  assert.equal(text(m.file('nota.vc')), 'v 1 11 primera version\nhola mundo\nv 2 11 cambio el saludo\nhola pampa\n');
  assert.equal(m.run('vc volver nota 1'), 'nota quedo como en la version 1\n');
  assert.equal(text(m.file('nota')), 'hola mundo\n');
  assert.equal(m.file('vc.tmp'), null);
  // Volver no agrega versiones; guardar lo que quedó, sí.
  assert.equal(m.run('vc guardar nota vuelta atras'), 'version 3 guardada\n');
  // Y todo sigue ahí después de reiniciar.
  const m2 = await machine({ disk: m.disk });
  assert.match(m2.run('vc historia nota'), /^1 .*\n2 .*\n3  11 bytes  vuelta atras\n$/);
});

test('vc dif muestra renglones cambiados, agregados y quitados', async () => {
  const m = await machine({
    prepare: (d) => { pfs.write(d, 't', bytes('uno\ndos\ntres\n')); },
  });
  m.run('vc guardar t base');
  const m2 = await machine({ disk: m.disk, prepare: (d) => pfs.write(d, 't', bytes('uno\nDOS\ntres\ncuatro\n')) });
  assert.equal(m2.run('vc dif t'), 'renglon 2\n  - dos\n  + DOS\nrenglon 4\n  + cuatro\n');
  const m3 = await machine({ disk: m.disk, prepare: (d) => pfs.write(d, 't', bytes('uno\n')) });
  assert.equal(m3.run('vc dif t'), 'renglon 2\n  - dos\nrenglon 3\n  - tres\n');
});

test('vc guarda cualquier contenido sin cambiarle un byte', async () => {
  const m = await machine();
  const hola = m.system.programs.hola;
  const primos = m.system.programs.primos;
  m.run('cp hola prog');
  m.run('vc guardar prog el programa hola');
  m.run('cp primos prog');
  m.run('vc guardar prog ahora es primos');
  assert.deepEqual(m.file('prog'), primos);
  m.run('vc volver prog 1');
  assert.deepEqual(m.file('prog'), hola);
  assert.match(m.run('prog'), /Hola desde/);
  m.run('vc volver prog 2');
  assert.deepEqual(m.file('prog'), primos);
  // Un archivo vacío también es una versión.
  const m2 = await machine({ prepare: (d) => pfs.write(d, 'vacio', new Uint8Array(0)) });
  assert.equal(m2.run('vc guardar vacio nada todavia'), 'version 1 guardada\n');
  assert.equal(m2.run('vc ver vacio'), '');
  assert.equal(m2.run('vc guardar vacio otra'), 'sin cambios desde la version 1\n');
});

test('vc avisa lo que no puede hacer', async () => {
  const m = await machine();
  assert.match(m.run('vc'), /^uso: vc guardar ARCHIVO mensaje/);
  assert.match(m.run(`vc historia ${'n'.repeat(17)}`), /^uso: /);
  assert.equal(m.run('vc guardar nada mensaje'), 'vc: no existe ese archivo\n');
  assert.equal(m.run('vc historia hola'), 'sin versiones guardadas\n');
  assert.equal(m.run('vc ver hola'), 'vc: no hay esa version\n');
  m.run('escribir nota algo');
  assert.equal(m.run('vc guardar nota'), 'vc: falta el mensaje\n');
  m.run('vc guardar nota uno');
  assert.equal(m.run('vc ver nota 7'), 'vc: no hay esa version\n');
  assert.equal(m.run('vc ver nota x'), 'vc: el numero de version no vale\n');
  assert.equal(m.run('vc cualquiera nota'), 'vc: no conozco esa orden\n');
  assert.equal(m.file('vc.tmp'), null);
});

test('vc no se cuelga ni rompe nada con un historial dañado', async () => {
  const good = 'v 1 4 uno\nuno\n';
  for (const bad of ['basura sin formato\n', 'v x 4 uno\nuno\n', 'v 1 400 uno\nuno\n', `${good}v 2 3`, `${good}x`, 'v 1 99999999999 a\n']) {
    const m = await machine({ prepare: (d) => { pfs.write(d, 'f', bytes('nuevo\n')); pfs.write(d, 'f.vc', bytes(bad)); } });
    for (const cmd of ['vc guardar f otro', 'vc ver f', 'vc ver f 2', 'vc volver f 5', 'vc dif f']) {
      assert.match(m.run(cmd), /danado/, `${cmd} con ${JSON.stringify(bad)}`);
    }
    assert.match(m.run('vc historia f'), /danado\n$/);
    assert.equal(text(m.file('f.vc')), bad);
    assert.equal(text(m.file('f')), 'nuevo\n');
    assert.equal(m.file('vc.tmp'), null);
  }
});

test('si el disco se llena al guardar, el historial queda como estaba', async () => {
  const first = 'a'.repeat(3000);
  const m = await machine({ prepare: (d) => pfs.write(d, 'f', bytes(first)) });
  assert.equal(m.run('vc guardar f primera'), 'version 1 guardada\n');
  const history = m.file('f.vc');
  // Con un archivo distinto y casi sin lugar, la copia nueva del historial no entra.
  const m2 = await machine({
    disk: m.disk,
    prepare: (d) => {
      pfs.write(d, 'f', bytes('b'.repeat(3000)));
      pfs.write(d, 'relleno', new Uint8Array((pfs.freeSectors(d) - 4) * 512));
    },
  });
  assert.match(m2.run('vc guardar f segunda'), /no se pudo guardar/);
  assert.deepEqual(m2.file('f.vc'), history);
  assert.equal(m2.file('vc.tmp'), null);
  assert.equal(m2.run('vc historia f'), '1  3000 bytes  primera\n');
  // Con lugar, entra.
  m2.run('rm relleno');
  assert.equal(m2.run('vc guardar f segunda'), 'version 2 guardada\n');
  assert.equal(text(m2.file('f.vc')), `v 1 3000 primera\n${first}v 2 3000 segunda\n${'b'.repeat(3000)}`);
});

test('si matan a vc mientras guarda, el historial anterior sigue entero', async () => {
  const first = 'a'.repeat(60_000);
  const m = await machine({ prepare: (d) => pfs.write(d, 'f', bytes(first)) });
  m.run('vc guardar f primera');
  const history = m.file('f.vc');
  const m2 = await machine({ disk: m.disk, prepare: (d) => pfs.write(d, 'f', bytes(`b${first}`)) });
  m2.command('bg vc guardar f segunda');
  // Lo deja avanzar hasta que ya está copiando al archivo de trabajo.
  for (let i = 0; i < 100_000 && !m2.file('vc.tmp'); i++) m2.cpu.run(5000);
  m2.cpu.run(300_000);
  assert.match(m2.command('matar 2'), /^matar 2\npampa> $/);
  // Lo mataron a mitad de la copia: quedó el archivo de trabajo, a medio escribir.
  const tmp = m2.file('vc.tmp');
  assert.ok(tmp && tmp.length < history.length + 60_000, `vc.tmp: ${tmp && tmp.length} bytes`);
  assert.deepEqual(m2.file('f.vc'), history);
  assert.equal(m2.run('vc historia f'), '1  60000 bytes  primera\n');
  // El próximo guardado empieza de nuevo y termina bien.
  assert.equal(m2.run('vc guardar f segunda'), 'version 2 guardada\n');
  assert.equal(m2.file('vc.tmp'), null);
  assert.equal(m2.run('vc historia f'), '1  60000 bytes  primera\n2  60001 bytes  segunda\n');
});

test('vc nota un cambio aunque el archivo mida lo mismo o no sea texto', async () => {
  const cases = [
    [Uint8Array.from([65, 0, 66]), Uint8Array.from([65, 0, 67])],     // difieren después de un byte 0
    [bytes('abc\n'), bytes('abc')],                                   // solo cambia el salto final
    [Uint8Array.from([200, 201, 65]), Uint8Array.from([200, 201, 66])], // después de bytes altos
    [bytes('x'.repeat(700) + 'a'), bytes('x'.repeat(700) + 'b')],     // en el último byte de varios bloques
  ];
  for (const [one, two] of cases) {
    const m = await machine({ prepare: (d) => pfs.write(d, 'f', one) });
    assert.equal(m.run('vc guardar f uno'), 'version 1 guardada\n');
    assert.equal(m.run('vc guardar f igual'), 'sin cambios desde la version 1\n');
    const m2 = await machine({ disk: m.disk, prepare: (d) => pfs.write(d, 'f', two) });
    assert.equal(m2.run('vc guardar f dos'), 'version 2 guardada\n', `${one} -> ${two}`);
    m2.run('vc volver f 1');
    assert.deepEqual(m2.file('f'), one);
    m2.run('vc volver f 2');
    assert.deepEqual(m2.file('f'), two);
  }
});
