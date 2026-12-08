import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as pfs from '../src/pfs.js';
import { boot } from './helpers.js';

const LONG = 900_000_000;
const bytes = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
const text = (data) => data && String.fromCharCode(...data);
const table = (...rows) => bytes(rows.map((r) => `${r.join('\t')}\n`).join(''));

async function machine(options = {}) {
  const m = await boot(options);
  m.file = (name) => {
    while (!m.cpu.diskSettled) m.cpu.run(100);
    return pfs.read(m.disk, name);
  };
  // Desde el shell, los < y > de una condición van con una barra invertida
  // adelante: sueltos son una redirección.
  m.run = (line) => {
    const typed = line.replace(/[<>]/g, '\\$&');
    return m.command(typed, LONG).replace(/pampa> $/, '').slice(typed.length + 1);
  };
  // Entra a bd, escribe esas órdenes y sale. Devuelve lo que respondió cada una.
  m.session = (...lines) => {
    const out = m.command(`bd\n${lines.join('\n')}\nsalir`, LONG);
    return out.split('bd> ').slice(1, -1);
  };
  return m;
}

const GENTE = [['nombre', 'edad', 'ciudad'], ['Ana', '31', 'Buenos Aires'], ['Luis', '9', 'Salta'], ['Mora', '120', 'Salta']];

test('bd crea una tabla, le agrega filas y las muestra', async () => {
  const m = await machine();
  assert.equal(m.run('bd tablas'), '');
  assert.equal(m.run('bd crear gente nombre edad ciudad'), 'tabla creada, columnas: 3\n');
  assert.equal(m.run('bd agregar gente Ana 31 "Buenos Aires"'), 'fila agregada; filas en la tabla: 1\n');
  assert.equal(m.run('bd agregar gente Luis 9 Salta'), 'fila agregada; filas en la tabla: 2\n');
  assert.equal(m.run('bd agregar gente Mora 120 Salta'), 'fila agregada; filas en la tabla: 3\n');
  assert.equal(m.run('bd ver gente'), [
    'nombre | edad | ciudad',
    'Ana    | 31   | Buenos Aires',
    'Luis   | 9    | Salta',
    'Mora   | 120  | Salta',
    'filas: 3', ''].join('\n'));
  // La tabla es un archivo de texto: un renglón por fila, valores separados por tabulador.
  assert.deepEqual(m.file('gente.bd'), table(...GENTE));
  assert.equal(m.file('bd.tmp'), null);
  assert.equal(m.run('bd tablas'), 'gente\n');
  // Y sigue ahí después de reiniciar.
  const m2 = await machine({ disk: m.disk });
  assert.equal(m2.run('bd contar gente'), '3\n');
  assert.equal(m2.run('bd tirar gente'), 'tabla gente borrada\n');
  assert.equal(m2.file('gente.bd'), null);
  assert.equal(m2.run('bd tablas'), '');
});

test('bd filtra con donde: números como números y textos como textos', async () => {
  const m = await machine({ prepare: (d) => pfs.write(d, 'gente.bd', table(...GENTE, ['Zoe', '-5', 'Azul'], ['beto', 'muchos', 'Salta'])) });
  const names = (where) => m.run(`bd ver gente donde ${where}`).split('\n').slice(1, -2).map((l) => l.split(' ')[0]);
  // 9 < 31 < 120: como números, no como letras. Lo que no es un número se
  // compara como texto, y las letras van después de las cifras.
  assert.deepEqual(names('edad > 30'), ['Ana', 'Mora', 'beto']);
  assert.deepEqual(names('edad < 31'), ['Luis', 'Zoe']);
  assert.deepEqual(names('edad <= 31'), ['Ana', 'Luis', 'Zoe']);
  assert.deepEqual(names('edad >= 120'), ['Mora', 'beto']);
  assert.deepEqual(names('edad = 9'), ['Luis']);
  assert.deepEqual(names('edad = 09'), ['Luis']);
  assert.deepEqual(names('edad != 9'), ['Ana', 'Mora', 'Zoe', 'beto']);
  assert.deepEqual(names('edad = muchos'), ['beto']);
  // Textos: igualdad exacta y orden de las letras (las mayúsculas van antes).
  assert.deepEqual(names('ciudad = Salta'), ['Luis', 'Mora', 'beto']);
  assert.deepEqual(names('ciudad = salta'), []);
  assert.deepEqual(names('ciudad = "Buenos Aires"'), ['Ana']);
  assert.deepEqual(names('nombre < M'), ['Ana', 'Luis']);
  assert.deepEqual(names('nombre >= a'), ['beto']);
  assert.equal(m.run('bd contar gente donde ciudad = Salta'), '3\n');
  assert.equal(m.run('bd contar gente donde ciudad = Marte'), '0\n');
  assert.equal(m.run('bd ver gente donde ciudad = Marte'), 'nombre | edad | ciudad\nfilas: 0\n');
});

test('bd cambia y borra las filas que cumplen la condición', async () => {
  const m = await machine({ prepare: (d) => pfs.write(d, 'gente.bd', table(...GENTE)) });
  assert.equal(m.run('bd cambiar gente ciudad = Jujuy donde nombre = Luis'), 'filas cambiadas: 1\n');
  assert.equal(m.run('bd cambiar gente edad = 0 donde ciudad = Marte'), 'filas cambiadas: 0\n');
  assert.equal(m.run('bd borrar gente donde edad >= 100'), 'filas borradas: 1\n');
  assert.deepEqual(m.file('gente.bd'), table(GENTE[0], GENTE[1], ['Luis', '9', 'Jujuy']));
  // Sin "donde", cambiar toca todas; borrar no hace nada y lo dice.
  assert.equal(m.run('bd cambiar gente edad = 1'), 'filas cambiadas: 2\n');
  assert.match(m.run('bd borrar gente'), /^bd: falta decir cuales/);
  assert.deepEqual(m.file('gente.bd'), table(GENTE[0], ['Ana', '1', 'Buenos Aires'], ['Luis', '1', 'Jujuy']));
  // Un valor vacío también es un valor.
  assert.equal(m.run('bd cambiar gente ciudad = "" donde nombre = Ana'), 'filas cambiadas: 1\n');
  assert.equal(m.run('bd contar gente donde ciudad = ""'), '1\n');
  assert.equal(m.file('bd.tmp'), null);
});

test('bd sin argumentos queda esperando órdenes, que pueden ser largas', async () => {
  const m = await machine();
  const long = 'x'.repeat(120);
  const out = m.session(
    'crear notas titulo texto',
    `agregar notas uno "${long}"`,
    'agregar notas dox\bs "con espacios y \'comillas simples\'"',
    'contar notas',
    '',
    'ver notas donde titulo = dos',
  );
  assert.equal(out.length, 6);
  assert.match(out[0], /tabla creada, columnas: 2\n$/);
  assert.match(out[1], /fila agregada; filas en la tabla: 1\n$/);
  assert.match(out[3], /\n2\n$/);
  assert.match(out[5], /\ndos    \| con espacios y 'comillas simples'\nfilas: 1\n$/);
  assert.deepEqual(m.file('notas.bd'), table(['titulo', 'texto'], ['uno', long], ['dos', "con espacios y 'comillas simples'"]));
  assert.match(m.run('hola'), /Hola desde/);
});

test('bd avisa lo que no entiende y no toca la tabla', async () => {
  const m = await machine({ prepare: (d) => pfs.write(d, 'gente.bd', table(...GENTE)) });
  const original = m.file('gente.bd');
  const cases = [
    ['bd pavada', /^ordenes: crear agregar/],
    ['bd pavada gente', /^bd: no conozco la orden pavada\n$/],
    ['bd ver nada', /^bd: no existe la tabla nada\n$/],
    [`bd ver ${'n'.repeat(17)}`, /^bd: el nombre de una tabla lleva de 1 a 16 letras\n$/],
    ['bd crear gente a b', /^bd: ya existe la tabla gente\n$/],
    ['bd crear otra', /^bd: una tabla tiene de 1 a 8 columnas\n$/],
    ['bd crear otra a b c d e f g h i', /^bd: una tabla tiene de 1 a 8 columnas\n$/],
    ['bd agregar gente solo dos', /^bd: esa tabla lleva 3 valores por fila\n$/],
    ['bd agregar gente a b c d', /^bd: esa tabla lleva 3 valores por fila\n$/],
    ['bd ver gente donde altura = 3', /^bd: la tabla no tiene una columna altura\n$/],
    ['bd ver gente donde edad ~ 3', /^bd: las comparaciones son/],
    ['bd ver gente cuando edad = 3', /^bd: /],
    ['bd ver gente donde edad =', /^bd: falta el valor de la condicion/],
    ['bd borrar gente donde edad =', /^bd: falta el valor de la condicion/],
    ['bd cambiar gente edad =', /^bd: falta el valor nuevo/],
    ['bd cambiar gente edad = 5 donde edad >', /^bd: falta el valor de la condicion/],
    ['bd cambiar gente ciudad = "Salta donde edad = 9', /^bd: quedo una comilla sin cerrar\n$/],
    ['bd agregar gente "Ana 3 4', /^bd: quedo una comilla sin cerrar\n$/],
    ['bd cambiar gente altura = 3', /^bd: la tabla no tiene una columna altura\n$/],
    ['bd cambiar gente edad 3', /^bd: se escribe: cambiar TABLA COL = VALOR/],
    ['bd borrar gente donde altura = 3', /^bd: la tabla no tiene una columna altura\n$/],
  ];
  for (const [cmd, expected] of cases) assert.match(m.run(cmd), expected, cmd);
  assert.deepEqual(m.file('gente.bd'), original);
  assert.equal(m.file('otra.bd'), null);
  assert.equal(m.file('bd.tmp'), null);
  // Los archivos abiertos se devolvieron todos: se puede seguir trabajando.
  for (let i = 0; i < 12; i++) assert.equal(m.run('bd contar gente'), '3\n');
});

test('una fila que no entra en un renglón se rechaza sin cambiar la tabla', async () => {
  const larga = ['Zoe', '40', 'q'.repeat(200)];
  const m = await machine({ prepare: (d) => pfs.write(d, 'gente.bd', table(...GENTE, larga)) });
  const original = m.file('gente.bd');
  // 3 + 2 + 200 letras y los separadores: quedan 42 para el nombre.
  // (Las órdenes largas se escriben adentro de bd: el shell corta en 62 letras.)
  let out = m.session(
    `cambiar gente nombre = ${'z'.repeat(46)} donde edad = 40`,
    `cambiar gente nombre = ${'z'.repeat(46)}`,
  );
  assert.match(out[0], /\nbd: no entra: una fila ocupa hasta 250 letras/);
  assert.match(out[1], /\nbd: no entra/);
  assert.deepEqual(m.file('gente.bd'), original);
  assert.equal(m.file('bd.tmp'), null);
  // Con una letra menos entra justo. Un tabulador tecleado vale como un
  // espacio: no llega a la tabla, donde separa los valores.
  out = m.session(`cambiar gente nombre = ${'z'.repeat(45)} donde edad = 40`, 'agregar gente a\tb 1 2', 'agregar gente "a\tb" 1 2');
  assert.match(out[0], /\nfilas cambiadas: 1\n$/);
  assert.match(out[1], /\nbd: esa tabla lleva 3 valores por fila\n$/);
  assert.match(out[2], /\nfila agregada; filas en la tabla: 5\n$/);
  assert.deepEqual(m.file('gente.bd'), table(...GENTE, ['z'.repeat(45), '40', larga[2]], ['a b', '1', '2']));
  assert.equal(m.run('bd contar gente donde edad = 40'), '1\n');
  m.run('bd agregar gente "c\td" 1 2');
  assert.match(m.run('bd contar gente'), /^[56]\n$/);
});

test('una orden que el shell pudo haber cortado no se hace', async () => {
  const m = await machine({ prepare: (d) => pfs.write(d, 'gente.bd', table(...GENTE)) });
  const original = m.file('gente.bd');
  // En el shell entran 62 letras: cortada, a esta le faltaría el "donde" y
  // el cambio caería en todas las filas. El shell ya no la ejecuta.
  const cortada = 'bd cambiar gente ciudad = "San Fernando del Valle de Catamarca" donde nombre = Ana';
  m.mark = m.out.length;
  for (const ch of `${cortada}\n`) m.cpu.pushKey(ch.charCodeAt(0));
  assert.match(m.until((s) => s.endsWith('pampa> '), LONG), /\nla linea pasa de 62 letras y no se ejecuta\n/);
  assert.deepEqual(m.file('gente.bd'), original);
  // Con 62 justas tampoco (no se sabe si seguía); con 61 sí.
  const justa = `bd agregar gente ${'k'.repeat(41)} 1 2`;
  assert.equal(justa.length, 62);
  assert.match(m.run(justa), /^bd: esa orden es muy larga para el shell/);
  assert.deepEqual(m.file('gente.bd'), original);
  assert.equal(m.run(justa.replace('kk', 'k')), 'fila agregada; filas en la tabla: 4\n');
  // Adentro de bd entra entera.
  const out = m.session(cortada.slice(3));
  assert.match(out[0], /\nfilas cambiadas: 1\n$/);
  assert.equal(m.run('bd contar gente donde ciudad = Salta'), '2\n');
});

test('con el directorio lleno no hay donde armar el cambio y la tabla queda', async () => {
  const m = await machine({
    prepare: (d) => {
      pfs.write(d, 'gente.bd', table(...GENTE));
      try { for (let i = 0; i < pfs.PFS.DIR_ENTRIES; i++) pfs.write(d, `relleno${i}`, bytes('x')); } catch { /* ya está lleno */ }
    },
  });
  const original = m.file('gente.bd');
  assert.match(m.run('bd agregar gente Zoe 5 Azul'), /^bd: no se pudo guardar/);
  assert.match(m.run('bd crear otra a b'), /^bd: no se pudo guardar/);
  assert.deepEqual(m.file('gente.bd'), original);
  assert.equal(m.run('bd contar gente'), '3\n');
  m.run('rm relleno0');
  assert.equal(m.run('bd agregar gente Zoe 5 Azul'), 'fila agregada; filas en la tabla: 4\n');
});

test('bd no se cuelga ni empeora una tabla dañada', async () => {
  const cases = {
    'una fila con valores de menos': 'a\tb\n1\t2\n3\n',
    'una fila con valores de mas': 'a\tb\n1\t2\t3\n',
    'archivo vacio': '',
    'renglon demasiado largo': `a\tb\n${'x'.repeat(300)}\ty\n`,
    'nueve columnas': 'a\tb\tc\td\te\tf\tg\th\ti\n',
  };
  for (const [what, content] of Object.entries(cases)) {
    const m = await machine({ prepare: (d) => pfs.write(d, 't.bd', bytes(content)) });
    for (const cmd of ['bd ver t', 'bd contar t', 'bd agregar t 5 6', 'bd cambiar t a = 9', 'bd borrar t donde a = 1']) {
      assert.match(m.run(cmd), /bd: la tabla esta danada\n$/, `${cmd}: ${what}`);
    }
    assert.equal(text(m.file('t.bd')) ?? '', content, what);
    assert.equal(m.file('bd.tmp'), null, what);
    assert.match(m.run('hola'), /Hola desde/);
  }
});

test('si el disco se llena, la tabla queda como estaba', async () => {
  const rows = Array.from({ length: 100 }, (_, i) => [`fila${i}`, 'x'.repeat(40)]);
  const m = await machine({
    prepare: (d) => {
      pfs.write(d, 't.bd', table(['a', 'b'], ...rows));
      pfs.write(d, 'relleno', new Uint8Array((pfs.freeSectors(d) - 5) * 512));
    },
  });
  const original = m.file('t.bd');
  for (const cmd of ['bd agregar t nueva fila', `bd cambiar t b = ${'y'.repeat(41)}`, 'bd borrar t donde a = fila7']) {
    assert.match(m.run(cmd), /^bd: no se pudo guardar/, cmd);
    assert.deepEqual(m.file('t.bd'), original, cmd);
    assert.equal(m.file('bd.tmp'), null, cmd);
  }
  m.run('rm relleno');
  assert.equal(m.run('bd agregar t nueva fila'), 'fila agregada; filas en la tabla: 101\n');
});

test('si matan a bd mientras guarda, la tabla anterior sigue entera', async () => {
  const rows = Array.from({ length: 2000 }, (_, i) => [String(i), `valor numero ${i}`]);
  const m = await machine({ prepare: (d) => pfs.write(d, 't.bd', table(['n', 'v'], ...rows)) });
  const original = m.file('t.bd');
  m.command('bg bd agregar t 2000 ultima');
  for (let i = 0; i < 100_000 && !m.file('bd.tmp'); i++) m.cpu.run(5000);
  m.cpu.run(300_000);
  m.command('matar 2');
  assert.ok(m.file('bd.tmp'));                 // quedó el archivo de trabajo, a medias
  assert.deepEqual(m.file('t.bd'), original);
  assert.equal(m.run('bd contar t'), '2000\n');
  // La próxima orden empieza de nuevo y termina bien.
  assert.equal(m.run('bd agregar t 2000 ultima'), 'fila agregada; filas en la tabla: 2001\n');
  assert.equal(m.file('bd.tmp'), null);
  assert.equal(m.run('bd ver t donde n >= 1999'), 'n    | v\n1999 | valor numero 1999\n2000 | ultima\nfilas: 2\n');
  assert.equal(m.run('bd borrar t donde n < 1990'), 'filas borradas: 1990\n');
  assert.equal(m.run('bd contar t'), '11\n');
});

test('dos bd guardando a la vez: el segundo se rechaza y ninguna tabla se daña', async () => {
  const rows = Array.from({ length: 2000 }, (_, i) => [String(i), `valor numero ${i}`]);
  const chica = table(['a', 'b'], ['1', '2']);
  const m = await machine({
    prepare: (d) => {
      pfs.write(d, 't.bd', table(['n', 'v'], ...rows));
      pfs.write(d, 'u.bd', chica);
    },
  });
  m.command('bg bd agregar t 2000 ultima');
  for (let i = 0; i < 100_000 && !m.file('bd.tmp'); i++) m.cpu.run(5000);
  m.cpu.run(300_000);
  assert.match(m.run('bd agregar u 3 4'), /^bd: no se pudo guardar/);
  assert.deepEqual(m.file('u.bd'), chica);
  // El primero termina su trabajo como si nada.
  m.until(() => !m.file('bd.tmp'), LONG);
  // Sacar bd.tmp del medio es lo anteúltimo que hace: falta que avise.
  m.until(() => m.out.includes('filas en la tabla: 2001\n'), LONG);
  assert.deepEqual(m.file('t.bd'), table(['n', 'v'], ...rows, ['2000', 'ultima']));
  assert.equal(m.run('bd agregar u 3 4'), 'fila agregada; filas en la tabla: 2\n');
});
