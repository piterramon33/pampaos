import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileProgram } from '../src/build.js';
import { pack } from '../src/paq.js';
import * as pfs from '../src/pfs.js';
import { boot, read } from './helpers.js';

const LONG = 900_000_000;
const bytes = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const text = (data) => data && String.fromCharCode(...data);

async function machine(options = {}) {
  const m = await boot(options);
  const settle = () => { while (!m.cpu.diskSettled) m.cpu.run(100); };
  m.file = (name) => { settle(); return pfs.read(m.disk, name); };
  m.names = () => { settle(); return pfs.list(m.disk).map((f) => f.name).sort(); };
  m.run = (line) => m.command(line, LONG).replace(/pampa> $/, '').slice(line.length + 1);
  return m;
}

// Un paquete de prueba que se deja en el disco antes de arrancar.
const put = (d, spec) => pfs.write(d, `${spec.name}.paq`, pack(spec));

test('pack arma el archivo del paquete y rechaza lo que paq no podría instalar', () => {
  const data = pack({ name: 'demo', version: 3, needs: ['otro'], files: { a: 'hola', b: Uint8Array.from([0, 10, 255]) } });
  assert.equal(text(data), 'paq demo 3\nnecesita otro\narchivo a 4\nholaarchivo b 3\n\x00\n\xfffin\n');
  assert.throws(() => pack({ name: 'Demo', version: 1, files: { a: '' } }), /nombre/);
  assert.throws(() => pack({ name: 'demasiado_largo_', version: 1, files: { a: '' } }), /nombre/);
  assert.throws(() => pack({ name: 'demo', version: 0, files: { a: '' } }), /versión/);
  assert.throws(() => pack({ name: 'demo', version: 1, files: {} }), /ningún archivo/);
  assert.throws(() => pack({ name: 'demo', version: 1, files: { 'con espacio': '' } }), /nombre de archivo/);
  assert.throws(() => pack({ name: 'demo', version: 1, needs: ['x y'], files: { a: '' } }), /nombre de paquete/);
});

test('paq lista, instala con sus dependencias y quita', async () => {
  const m = await machine();
  const before = m.names();
  assert.equal(m.run('paq lista'), 'texto  version 2\njuegos  version 1\nmanual  version 1\n');
  const manual = (await read('os/paquetes/manual.txt')).replace(/\r\n/g, '\n');
  assert.equal(m.run('paq info manual'), `  necesita texto\n  manual.txt  ${manual.length} bytes\n`);
  // manual necesita a texto: primero hay que instalar ese.
  assert.equal(m.run('paq instalar manual'), 'paq: antes hay que instalar texto\n');
  assert.deepEqual(m.names(), before);
  assert.equal(m.run('paq instalar texto'), 'texto instalado, version 2\n');
  assert.equal(m.run('paq instalar manual'), 'manual instalado, version 1\n');
  assert.equal(m.run('paq lista'), 'texto  version 2  instalada la 2\njuegos  version 1\nmanual  version 1  instalada la 1\n');
  assert.deepEqual(m.names(), [...before, 'buscar', 'cabeza', 'manual.inst', 'manual.txt', 'texto.inst'].sort());
  // Lo instalado es, byte por byte, lo que se compiló.
  assert.deepEqual(m.file('cabeza'), compileProgram('cabeza', await read('os/paquetes/cabeza.pampa')));
  assert.equal(text(m.file('texto.inst')), `paq texto 2\narchivo cabeza ${m.file('cabeza').length}\narchivo buscar ${m.file('buscar').length}\nfin\n`);
  assert.equal(m.run('cabeza manual.txt 3'), 'MANUAL DE PAMPAOS\n\nPara empezar\n');
  assert.equal(m.run('buscar juegos manual.txt'), '28:   paq instalar juegos\n29:   paq quitar juegos\n');
  // No se quita un paquete que otro necesita.
  assert.equal(m.run('paq quitar texto'), 'paq: no se puede, lo necesita manual\n');
  assert.ok(m.file('cabeza'));
  assert.equal(m.run('paq quitar manual'), 'manual quitado\n');
  assert.equal(m.run('paq quitar texto'), 'texto quitado\n');
  assert.deepEqual(m.names(), before);
  assert.equal(m.run('cabeza manual.txt'), 'no existe ese comando o programa\n');
  assert.equal(m.file('paq.tmp'), null);
});

test('lo instalado sigue después de reiniciar', async () => {
  const m = await machine();
  m.run('paq instalar juegos');
  const m2 = await machine({ disk: m.disk });
  assert.equal(m2.run('paq lista'), 'texto  version 2\njuegos  version 1  instalada la 1\nmanual  version 1\n');
  m2.mark = m2.out.length;
  for (const ch of 'piedra\npxaq') m2.cpu.pushKey(ch.charCodeAt(0));
  const out = m2.until((s) => s.endsWith('pampa> '), LONG);
  assert.match(out, /Con q se termina\.\npiedra contra (piedra|papel|tijera): (empate|ganaste|gano la maquina)\npapel contra \w+: .*\nGanaste \d y perdiste \d\.\n/);
});

test('paq avisa lo que no puede hacer', async () => {
  const m = await machine();
  assert.match(m.run('paq'), /^uso: paq lista/);
  assert.match(m.run('paq instalar'), /^uso: /);
  assert.match(m.run(`paq instalar ${'n'.repeat(15)}`), /^uso: /);
  assert.equal(m.run('paq instalar nada'), 'paq: no hay un paquete nada\n');
  assert.equal(m.run('paq quitar texto'), 'paq: texto no esta instalado\n');
  assert.equal(m.run('paq quitar sh'), 'paq: sh no esta instalado\n');
  assert.equal(m.run('paq info nada'), 'paq: no hay un paquete nada que se pueda leer\n');
  assert.equal(m.run('paq cualquiera texto'), 'paq: no conozco esa orden\n');
  assert.match(m.run('hola'), /Hola desde/);
});

test('un paquete no pisa archivos que no son suyos', async () => {
  const m = await machine({
    prepare: (d) => {
      put(d, { name: 'malo', version: 1, files: { nuevo: 'x', sh: 'no soy la shell' } });
      put(d, { name: 'uno', version: 1, files: { compartido: 'de uno' } });
      put(d, { name: 'dos', version: 1, files: { otro: 'y', compartido: 'de dos' } });
      pfs.write(d, 'apunte', bytes('mio'));
      put(d, { name: 'tres', version: 1, files: { apunte: 'del paquete' } });
    },
  });
  const sh = m.file('sh');
  const before = m.names();
  assert.equal(m.run('paq instalar malo'), 'paq: ya hay un archivo sh que no es de este paquete\n');
  assert.deepEqual(m.file('sh'), sh);
  assert.deepEqual(m.names(), before);         // tampoco quedó "nuevo"
  assert.equal(m.run('paq instalar tres'), 'paq: ya hay un archivo apunte que no es de este paquete\n');
  assert.equal(text(m.file('apunte')), 'mio');
  // Ni los de otro paquete.
  assert.equal(m.run('paq instalar uno'), 'uno instalado, version 1\n');
  assert.equal(m.run('paq instalar dos'), 'paq: ya hay un archivo compartido que no es de este paquete\n');
  assert.equal(text(m.file('compartido')), 'de uno');
  assert.equal(m.file('otro'), null);
  // Pero reinstalar el mismo paquete sí se puede.
  assert.equal(m.run('paq instalar uno'), 'uno instalado, version 1\n');
  assert.equal(text(m.file('compartido')), 'de uno');
});

test('instalar una versión más nueva actualiza, y una más vieja se rechaza', async () => {
  const v1 = { name: 'demo', version: 1, files: { a: 'a uno', b: 'b uno' } };
  const v2 = { name: 'demo', version: 2, files: { a: 'a dos, mas largo', c: 'c dos' } };
  const m = await machine({ prepare: (d) => put(d, v1) });
  assert.equal(m.run('paq instalar demo'), 'demo instalado, version 1\n');
  // Llega el archivo de la versión 2.
  const m2 = await machine({ disk: m.disk, prepare: (d) => put(d, v2) });
  assert.equal(m2.run('paq lista').split('\n')[3], 'demo  version 2  instalada la 1');
  assert.equal(m2.run('paq instalar demo'), 'demo actualizado de la version 1 a la 2\n');
  assert.equal(text(m2.file('a')), 'a dos, mas largo');
  assert.equal(text(m2.file('c')), 'c dos');
  assert.equal(m2.file('b'), null);            // la versión nueva ya no lo trae
  assert.equal(text(m2.file('demo.inst')), 'paq demo 2\narchivo a 16\narchivo c 5\nfin\n');
  // Vuelve el archivo viejo: no se baja de versión.
  const m3 = await machine({ disk: m2.disk, prepare: (d) => put(d, v1) });
  assert.equal(m3.run('paq instalar demo'), 'paq: ya esta instalada una version mas nueva\n');
  assert.equal(text(m3.file('a')), 'a dos, mas largo');
  assert.equal(m3.run('paq quitar demo'), 'demo quitado\n');
  assert.equal(m3.file('a'), null);
  assert.equal(m3.file('c'), null);
});

test('un paquete instalado se puede quitar aunque ya no esté su archivo', async () => {
  const m = await machine({ prepare: (d) => put(d, { name: 'demo', version: 4, files: { a: 'a' } }) });
  m.run('paq instalar demo');
  m.run('rm demo.paq');
  assert.match(m.run('paq lista'), /\ndemo  version 4  instalado \(ya no esta su archivo \.paq\)\n$/);
  assert.equal(m.run('paq quitar demo'), 'demo quitado\n');
  assert.equal(m.file('a'), null);
  assert.doesNotMatch(m.run('paq lista'), /demo/);
});

test('un paquete dañado se rechaza entero, sin colgarse ni dejar archivos', async () => {
  const good = text(pack({ name: 'demo', version: 1, files: { a: 'contenido a', b: 'contenido b' } }));
  const cases = {
    'sin encabezado': good.slice(4),
    'otro nombre': good.replace('paq demo', 'paq otro'),
    'version que no es numero': good.replace('demo 1', 'demo uno'),
    'cortado en un contenido': good.slice(0, good.indexOf('contenido b') + 4),
    'sin el renglon fin': good.slice(0, -4),
    'tamano de mas': good.replace('archivo b 11', 'archivo b 999'),
    'tamano que no es numero': good.replace('archivo b 11', 'archivo b mucho'),
    'renglon desconocido': good.replace('archivo b 11', 'archibo b 11'),
    'nombre demasiado largo': good.replace('archivo b 11', `archivo ${'b'.repeat(20)} 11`),
    'renglon sin fin': `paq demo 1\n${'x'.repeat(300)}`,
    'vacio': '',
  };
  for (const [what, content] of Object.entries(cases)) {
    const m = await machine({ prepare: (d) => pfs.write(d, 'demo.paq', bytes(content)) });
    const before = m.names();
    assert.equal(m.run('paq instalar demo'), 'paq: el archivo del paquete esta danado\n', what);
    assert.deepEqual(m.names(), before, what);
    assert.match(m.run('paq lista'), /\ndemo  \(danado\)\n$/, what);
    assert.match(m.run('paq info demo'), /no hay un paquete demo que se pueda leer\n$/, what);
  }
});

test('sin lugar en el disco no se instala nada', async () => {
  const spec = { name: 'demo', version: 1, files: { a: 'a'.repeat(2000), b: 'b'.repeat(2000) } };
  const m = await machine({
    prepare: (d) => {
      put(d, spec);
      pfs.write(d, 'relleno', new Uint8Array((pfs.freeSectors(d) - 6) * 512));
    },
  });
  const before = m.names();
  assert.equal(m.run('paq instalar demo'), 'paq: no hay lugar en el disco\n');
  assert.deepEqual(m.names(), before);
  m.run('rm relleno');
  assert.equal(m.run('paq instalar demo'), 'demo instalado, version 1\n');
  assert.equal(text(m.file('b')), 'b'.repeat(2000));
});

test('si matan a paq mientras instala, se puede quitar o instalar de nuevo', async () => {
  const spec = { name: 'demo', version: 1, files: { a: 'a'.repeat(50_000), b: 'b'.repeat(50_000) } };
  const m = await machine({ prepare: (d) => put(d, spec) });
  const before = m.names();
  m.command('bg paq instalar demo');
  // Lo deja avanzar hasta que empezó a escribir el primer archivo.
  for (let i = 0; i < 100_000 && !m.file('a'); i++) m.cpu.run(5000);
  m.cpu.run(300_000);
  assert.match(m.command('matar 2'), /^matar 2\npampa> $/);
  assert.equal(m.file('b'), null);             // no llegó al segundo
  assert.ok(m.file('demo.inst'));
  // Quedó a medias, pero anotado: instalar de nuevo lo completa...
  assert.equal(m.run('paq instalar demo'), 'demo instalado, version 1\n');
  assert.equal(text(m.file('a')), 'a'.repeat(50_000));
  assert.equal(text(m.file('b')), 'b'.repeat(50_000));
  // ...y quitarlo no deja nada.
  assert.equal(m.run('paq quitar demo'), 'demo quitado\n');
  assert.deepEqual(m.names(), before);
});

// Deja el directorio con la cantidad pedida de lugares libres.
function fillDirectory(d, free) {
  for (let i = 0; pfs.list(d).length < pfs.PFS.DIR_ENTRIES - free; i++) pfs.write(d, `relleno${i}`, new Uint8Array(1));
}

test('con el directorio casi lleno no se instala nada', async () => {
  const m = await machine({
    prepare: (d) => { put(d, { name: 'demo', version: 1, files: { a: 'a', b: 'b' } }); fillDirectory(d, 2); },
  });
  const before = m.names();
  assert.equal(before.length, pfs.PFS.DIR_ENTRIES - 2);
  assert.match(m.run('paq instalar demo'), /^paq: no /);
  assert.deepEqual(m.names(), before);
  m.run('rm relleno0');
  m.run('rm relleno1');
  assert.equal(m.run('paq instalar demo'), 'demo instalado, version 1\n');
  assert.equal(m.names().length, pfs.PFS.DIR_ENTRIES - 1);
});

test('una actualización que no entra en el directorio deja la versión anterior', async () => {
  const m = await machine({ prepare: (d) => put(d, { name: 'demo', version: 1, files: { a: 'a uno', b: 'b uno' } }) });
  m.run('paq instalar demo');
  const m2 = await machine({
    disk: m.disk,
    prepare: (d) => { put(d, { name: 'demo', version: 2, files: { a: 'a dos', c: 'c', d: 'd', e: 'e' } }); fillDirectory(d, 1); },
  });
  const before = m2.names();
  assert.match(m2.run('paq instalar demo'), /^paq: no /);
  assert.deepEqual(m2.names(), before);
  assert.equal(text(m2.file('a')), 'a uno');
  assert.equal(text(m2.file('b')), 'b uno');
  assert.match(m2.run('paq lista'), /demo  version 2  instalada la 1\n/);
});
