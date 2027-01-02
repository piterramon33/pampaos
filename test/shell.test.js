// El shell: redirección (> y <), variables, signos protegidos y guiones.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as pfs from '../src/pfs.js';
import { boot } from './helpers.js';

const LONG = 900_000_000;
const TICK = 20_000;
const ESC = 27;
const HOLA = 'Hola desde un proceso de usuario de PampaOS.\n';
const WC_HOLA = '1 lineas, 8 palabras, 45 bytes\n';
const IDLE = /^ {2}PID {2}ESTADO {6}PROGRAMA\n {2}0 {4}listo {7}idle\n {2}1 {4}ejecutando {2}sh\n$/;
const EMPTY = 'falta un programa a un lado de la barra o de la flecha\n';
const MANY = 'una tuberia admite hasta 4 programas, contando < y >\n';
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const text = (data) => data && String.fromCharCode(...data);

async function machine(files = {}, options = {}) {
  const m = await boot({
    ...options,
    prepare: (d) => { for (const [name, data] of Object.entries(files)) pfs.write(d, name, bytes(data)); },
  });
  m.file = (name) => { while (!m.cpu.diskSettled) m.cpu.run(97); return text(pfs.read(m.disk, name)); };
  // Lo que mostró una orden, sin su eco ni el indicador del final.
  m.run = (line) => m.command(line, LONG).slice(line.length + 1).replace(/(\/\S* )?pampa> $/, '');
  // No quedó ningún proceso ni ninguna tubería tomada.
  m.clean = (why) => {
    assert.match(m.run('ps'), IDLE, why);
    assert.match(m.run('ls | cat | cat | wc'), /^\d+ lineas, /, why);
  };
  return m;
}

test('> guarda en un archivo lo que escribe un programa y < se lo da a leer', async () => {
  const m = await machine();
  assert.equal(m.run('hola > saludo'), '');
  assert.equal(m.file('saludo'), HOLA);
  assert.equal(m.run('wc < saludo'), WC_HOLA);
  // Con o sin espacios, y en cualquier lugar de la línea.
  assert.equal(m.run('wc<saludo'), WC_HOLA);
  assert.equal(m.run('< saludo wc'), WC_HOLA);
  assert.equal(m.run('hola>otro'), '');
  assert.equal(m.file('otro'), HOLA);
  assert.equal(m.run('> tercero hola'), '');
  assert.equal(m.file('tercero'), HOLA);
  // Junto con tuberías: < es del primero y > del último.
  assert.equal(m.run('cat < saludo | wc > cuenta'), '');
  assert.equal(m.file('cuenta'), WC_HOLA);
  assert.equal(m.run('wc < saludo > cuenta2'), '');
  assert.equal(m.file('cuenta2'), WC_HOLA);
  // Reemplaza lo que había, y los argumentos del programa llegan igual.
  assert.equal(m.run('escribir nota uno dos'), '');
  assert.equal(m.run('cat nota > saludo'), '');
  assert.equal(m.file('saludo'), 'uno dos\n');
  // Un programa que no escribe nada deja un archivo vacío.
  assert.equal(m.run('rm otro > vacio'), '');
  assert.equal(m.file('vacio'), '');
  assert.equal(m.file('otro'), null);
  // Con rutas.
  m.run('mkdir docs');
  assert.equal(m.run('hola > docs/saludo'), '');
  assert.equal(m.file('docs/saludo'), HOLA);
  m.run('cd docs');
  assert.equal(m.run('wc < saludo > /cuenta3'), '');
  assert.equal(m.file('cuenta3'), WC_HOLA);
  m.run('cd');
  m.clean();
});

test('guardar -s no dice cuánto guardó, y sin -s sigue diciéndolo', async () => {
  const m = await machine();
  assert.equal(m.run('hola | guardar -s uno'), '');
  assert.equal(m.file('uno'), HOLA);
  assert.equal(m.run('hola | guardar dos'), '45 bytes guardados\n');
  assert.equal(m.run('guardar -s tres'), 'uso: PROGRAMA | guardar ARCHIVO\n');
  assert.equal(m.run('hola | guardar -s'), 'uso: PROGRAMA | guardar ARCHIVO\n');
  assert.equal(m.file('-s'), null);
});

test('una línea que no entra en 62 letras no se ejecuta cortada', async () => {
  const m = await machine({ nota: 'uno\n' });
  const LONG_LINE = 'la linea pasa de 62 letras y no se ejecuta\n';
  // Lo que no entra no se muestra: el eco tiene 62 letras.
  const shown = (typed) => m.command(typed, LONG).slice(63).replace(/pampa> $/, '');
  // Justo 62 entra.
  assert.equal(m.run(`escribir f ${'a'.repeat(51)}`), '');
  assert.equal(m.file('f'), `${'a'.repeat(51)}\n`);
  // Con 63, cortada sería otra orden (acá, otro texto en el archivo).
  assert.equal(shown(`escribir f ${'b'.repeat(52)}`), LONG_LINE);
  assert.equal(m.file('f'), `${'a'.repeat(51)}\n`);
  // Aunque al pegar variables o sacar barras invertidas quede más corta.
  m.run('v=x');
  assert.equal(shown(`escribir f ${'$v '.repeat(17)}\\> ${'c'.repeat(20)}`), LONG_LINE);
  assert.equal(shown(`rm nota ${' '.repeat(60)}`), LONG_LINE);
  assert.equal(m.file('nota'), 'uno\n');
  // Borrando lo que sobra, lo que quedó a la vista se ejecuta.
  const typed = `escribir f ${'d'.repeat(60)}\b`;
  assert.equal(m.command(typed, LONG).replace(/pampa> $/, '').split('\n').slice(1).join('\n'), '');
  assert.equal(m.file('f'), `${'d'.repeat(50)}\n`);
  assert.match(m.run('hola'), /^Hola desde/);
});

test('redirección: lo que está mal escrito se avisa y no deja nada colgado', async () => {
  const m = await machine({ saludo: HOLA });
  const cases = [
    ['> f', EMPTY],
    ['< saludo', EMPTY],
    ['hola | > f', EMPTY],
    ['hola >', 'falta el archivo despues de < o >\n'],
    ['hola > | wc', 'falta el archivo despues de < o >\n'],
    ['wc <', 'falta el archivo despues de < o >\n'],
    ['hola > a > b', 'una linea lleva un solo < y un solo >\n'],
    ['wc < saludo < saludo', 'una linea lleva un solo < y un solo >\n'],
    ['wc < nada', 'no existe ese archivo\n'],
    ['ls | cat | cat | wc > f', MANY],
    ['cat < saludo | cat | cat | wc', MANY],
    ['cat < saludo | cat | wc > f', MANY],
  ];
  for (const [line, want] of cases) {
    assert.equal(m.run(line), want, line);
    m.clean(line);
  }
  for (const name of ['f', 'a', 'b']) assert.equal(m.file(name), null, name);
  // Los comandos internos no son programas: no se redirigen.
  for (const line of ['ayuda > f', 'ps > f', 'noexiste > f', 'noexiste < saludo']) {
    assert.match(m.run(line), /^no se pudo armar la tuberia/, line);
    m.clean(line);
  }
  // Sobre una carpeta, o desde una.
  m.run('mkdir docs');
  assert.equal(m.run('hola > docs'), 'guardar: no se pudo crear ese archivo\n');
  assert.equal(m.run('wc < docs'), 'no existe ese archivo\n');
  assert.equal(m.run('ls docs'), '');
  m.clean('carpeta');
  // Un programa que no lee su entrada termina igual, sin mensajes de más.
  assert.equal(m.run('hola < saludo'), HOLA);
  m.clean('no lee');
  // El mismo archivo de los dos lados no se rompe.
  assert.equal(m.run('cat saludo > saludo'), '');
  assert.equal(m.file('saludo'), HOLA);
  m.clean('mismo archivo');
});

test('redirección: un archivo grande pasa entero y Ctrl+C corta', async () => {
  const big = Array.from({ length: 200 }, (_, i) => `renglon numero ${i} de un archivo largo`).join('\n') + '\n';
  const m = await machine({ grande: big });
  assert.equal(m.run('cat grande > copia'), '');
  assert.equal(m.file('copia'), big);
  assert.equal(m.run('wc < copia'), `200 lineas, 1400 palabras, ${big.length} bytes\n`);
  assert.equal(m.run('cat < grande > copia2'), '');
  assert.equal(m.file('copia2'), big);
  // Leyendo y escribiendo el mismo: no se pisa un archivo que está abierto.
  assert.equal(m.run('cat grande > grande'), 'guardar: no se pudo crear ese archivo\n');
  assert.equal(m.file('grande'), big);
  m.clean('grande');

  m.mark = m.out.length;
  for (const ch of 'bucle > nada\n') m.cpu.pushKey(ch.charCodeAt(0));
  m.cpu.run(3_000_000);
  m.cpu.pushKey(3);
  m.until((s) => s.endsWith('pampa> '), LONG);
  m.clean('Ctrl+C');
});

test('variables: se guardan, se pegan con $ y se borran', async () => {
  const m = await machine({ nota: 'uno dos\n' });
  assert.equal(m.run('vars'), '');
  assert.equal(m.run('n=nota'), '');
  assert.equal(m.run('vars'), 'n=nota\n');
  assert.equal(m.run('cat $n'), 'uno dos\n');
  assert.equal(m.run('cat $n | wc'), '1 lineas, 2 palabras, 8 bytes\n');
  assert.equal(m.run('wc < $n > c_$n'), '');
  assert.equal(m.file('c_nota'), '1 lineas, 2 palabras, 8 bytes\n');
  // El nombre es la tira más larga de letras, números y guion bajo.
  assert.equal(m.run('escribir f $n.txt [$n] $n/$n'), '');
  assert.equal(m.file('f'), 'nota.txt [nota] nota/nota\n');
  assert.equal(m.run('escribir f a$nx b'), '');
  assert.equal(m.file('f'), 'a b\n', 'nx no existe: no pega nada');
  // Un signo que no es de una variable queda como está.
  assert.equal(m.run('escribir f $ $5 a$ $$n $.'), '');
  assert.equal(m.file('f'), '$ $5 a$ $nota $.\n');
  // Reemplazar, usar una adentro de otra, y que el texto lleve espacios.
  m.run('n=otra cosa');
  m.run('Dir_2=/docs');
  m.run('ruta=$Dir_2/$n');
  assert.equal(m.run('vars'), 'n=otra cosa\nDir_2=/docs\nruta=/docs/otra cosa\n');
  // Borrar.
  m.run('n=');
  assert.equal(m.run('vars'), 'Dir_2=/docs\nruta=/docs/otra cosa\n');
  assert.equal(m.run('n='), '');
  assert.equal(m.run('cat $n'), 'uso: cat ARCHIVO\n');
  // Una variable puede traer el programa, y hasta la tubería.
  m.run('p=hola');
  assert.equal(m.run('$p'), HOLA);
  m.run('t=| wc');
  assert.equal(m.run('hola $t'), WC_HOLA);
  // No son variables: un número adelante, o el igual más allá de la primera palabra.
  assert.equal(m.run('5x=1'), 'no existe ese comando o programa\n');
  assert.equal(m.run('escribir f a=1'), '');
  assert.equal(m.file('f'), 'a=1\n');
  assert.equal(m.run('vars'), 'p=hola\nDir_2=/docs\nruta=/docs/otra cosa\nt=| wc\n');
});

test('variables: los límites se avisan', async () => {
  const m = await machine();
  assert.equal(m.run(`${'n'.repeat(15)}=x`), '');
  assert.equal(m.run(`${'n'.repeat(16)}=x`), 'el nombre de una variable lleva hasta 15 letras\n');
  assert.equal(m.run(`v=${'x'.repeat(47)}`), '');
  assert.equal(m.run(`v=${'y'.repeat(48)}`), 'una variable guarda hasta 47 letras\n');
  assert.equal(m.run('vars'), `${'n'.repeat(15)}=x\nv=${'x'.repeat(47)}\n`);
  // La línea con todo pegado tiene que entrar en 62 letras.
  assert.equal(m.run('escribir f $v 123'), '');
  assert.equal(m.file('f'), `${'x'.repeat(47)} 123\n`);
  assert.equal(m.run('escribir f $v 1234'), 'con las variables pegadas la linea pasa de 62 letras\n');
  assert.equal(m.run('escribir g $v$v'), 'con las variables pegadas la linea pasa de 62 letras\n');
  assert.equal(m.file('g'), null);
  assert.equal(m.file('f'), `${'x'.repeat(47)} 123\n`);
  // Hasta 8.
  for (let i = 2; i < 8; i++) assert.equal(m.run(`a${i}=${i}`), '');
  assert.equal(m.run('nueve=9'), 'no quedan variables libres (hasta 8); NOMBRE= borra una\n');
  assert.equal(m.run('a2=otro'), '', 'cambiar una que ya está no pide lugar');
  m.run('a3=');
  assert.equal(m.run('nueve=9'), '');
  assert.equal(m.run('escribir f $a2 $nueve $a3.'), '');
  assert.equal(m.file('f'), 'otro 9 .\n');
});

test('entre comillas o con barra invertida, | < > $ son letras comunes', async () => {
  const m = await machine();
  m.run('x=valor');
  assert.equal(m.run(String.raw`escribir f a \> b \< c \| d \$x`), '');
  assert.equal(m.file('f'), 'a > b < c | d $x\n');
  // Las comillas protegen y le llegan al programa, como antes.
  assert.equal(m.run('escribir f "a > b | c < $x" $x'), '');
  assert.equal(m.file('f'), '"a > b | c < $x" valor\n');
  // Una comilla protegida no abre comillas, y otra barra invertida queda como está.
  assert.equal(m.run(String.raw`escribir f \" > g`), '');
  assert.equal(m.file('f'), '"\n');
  assert.equal(m.file('g'), '');
  assert.equal(m.run(String.raw`escribir f a\b \\ \n`), '');
  assert.equal(m.file('f'), 'a\\b \\ \\n\n');
  // En el nombre del archivo de una redirección.
  assert.equal(m.run(String.raw`hola > a\$b`), '');
  assert.equal(m.file('a$b'), HOLA);
  // En una variable.
  m.run(String.raw`op=\>`);
  assert.equal(m.run('vars'), 'x=valor\nop=>\n');

  // bd usa < y > en sus condiciones: en una orden suelta van protegidos.
  m.run('bd crear gente nombre edad');
  m.run('bd agregar gente Ana 31');
  m.run('bd agregar gente Luis 27');
  const ana = 'nombre | edad\nAna    | 31\nfilas: 1\n';
  assert.equal(m.run(String.raw`bd ver gente donde edad \> 30`), ana);
  assert.equal(m.run('bd ver gente donde edad ">" 30'), ana);
  assert.equal(m.run('bd ver gente donde edad ">=" 31'), ana);
  assert.equal(m.run('bd contar gente donde edad "<" 30'), '1\n');
  assert.equal(m.run('bd contar gente donde nombre = "Ana"'), '1\n');
  // Sin proteger es una redirección: lo que diga bd va al archivo "30".
  assert.equal(m.run('bd ver gente donde edad > 30'), '');
  assert.match(m.file('30'), /^bd: /);
  // Adentro de bd, donde no hay shell, se escriben como siempre.
  assert.match(m.command('bd\nver gente donde edad > 30\nsalir', LONG), /Ana {4}\| 31\nfilas: 1\n/);
});

test('correr ejecuta los renglones de un archivo', async () => {
  const guion = [
    '# deja un saludo y lo cuenta',
    'quien=saludo',
    '',
    'hola > $quien',
    'wc < $quien',
    '   ',
    'mkdir docs',
    'cd docs',
    'escribir nota desde el guion',
    'noexiste',
    'cat nota',
  ].join('\n');
  const m = await machine({
    guion,
    crlf: 'hola\r\n# nada\r\nx=1\r\n',
    anidado: 'hola\ncorrer crlf\nhola\n',
    largo: `hola\nescribir f ${'z'.repeat(70)}\nx=sigue\nhola`,
    vacio: '',
  });
  // No muestra los renglones ni el indicador hasta terminar; un error no lo corta.
  assert.equal(m.command('correr guion', LONG), `correr guion\n${WC_HOLA}no existe ese comando o programa\ndesde el guion\n/docs pampa> `);
  assert.equal(m.file('saludo'), HOLA);
  assert.equal(m.file('docs/nota'), 'desde el guion\n');
  // Lo que cambió el guion queda: la carpeta y las variables son del shell.
  assert.equal(m.run('vars'), 'quien=saludo\n');
  m.run('cd /');
  assert.equal(m.run('correr crlf'), HOLA);
  assert.equal(m.run('vars'), 'quien=saludo\nx=1\n');
  assert.equal(m.run('correr anidado'), HOLA.repeat(3)); // un guion corre otro y sigue con lo suyo
  // Un renglón que no entra no se ejecuta cortado; el resto sigue.
  assert.equal(m.run('correr largo'), `${HOLA}correr: un renglon pasa de 62 letras y no se ejecuta\n${HOLA}`);
  assert.equal(m.file('f'), null);
  assert.equal(m.run('vars'), 'quien=saludo\nx=sigue\n');
  assert.equal(m.run('correr vacio'), '');
  assert.equal(m.run('correr nada'), 'correr: no existe ese archivo\n');
  assert.equal(m.run('correr'), 'correr: no existe ese archivo\n');
  assert.equal(m.run('correr docs'), 'correr: no existe ese archivo\n');
  // Desde el teclado también: los espacios de adelante no cuentan.
  assert.equal(m.run('   hola'), HOLA);
  assert.equal(m.run('   '), '');
  assert.equal(m.run('  # nada'), '');
  assert.equal(m.run('  y=2'), '');
  assert.equal(m.run('vars'), 'quien=saludo\nx=sigue\ny=2\n');
  m.run('y=');
  // Al terminar suelta el archivo: se puede borrar, y no queda nada abierto.
  for (let i = 0; i < 10; i++) assert.equal(m.run('correr crlf'), HOLA);
  assert.equal(m.run('rm guion'), '');
  assert.equal(m.file('guion'), null);
  m.clean();
});

test('un guion se puede escribir con el editor de PampaOS y correrlo', async () => {
  const m = await machine();
  const click = (x, y) => {
    m.cpu.setMouse(x, y, 1);
    m.cpu.run(2 * TICK);
    m.cpu.setMouse(x, y, 0);
    m.cpu.run(2 * TICK);
  };
  m.command('bg editor tarea');
  m.cpu.run(200 * TICK);
  for (const ch of 'hola > saludo\n# cuenta\nwc < saludo') m.cpu.pushKey(ch.charCodeAt(0));
  m.cpu.run(300 * TICK);
  click(28, 22); // el botón Guardar
  m.cpu.run(300 * TICK);
  assert.equal(m.file('tarea'), 'hola > saludo\n# cuenta\nwc < saludo');
  m.cpu.pushKey(ESC);
  m.cpu.run(10 * TICK);
  assert.equal(m.run('correr tarea'), WC_HOLA);
  assert.equal(m.file('saludo'), HOLA);
});

test('historial: flecha arriba y abajo traen las ordenes escritas, y historial las lista', async () => {
  const m = await machine({ guion: 'escribir g1 x\nescribir g2 x\n' });
  const UP = 19;
  const DOWN = 20;
  // Escribe teclas (letras o códigos) y devuelve lo que salió hasta el indicador.
  const keys = (...k) => {
    m.mark = m.out.length;
    for (const x of k) for (const c of typeof x === 'number' ? [x] : [...x].map((ch) => ch.charCodeAt(0))) m.cpu.pushKey(c);
    return m.until((s) => s.endsWith('pampa> '), LONG).replace(/pampa> $/, '');
  };
  assert.equal(m.run('historial'), '1  historial\n');
  m.run('escribir a uno');
  m.run('cat a');
  m.run('cat a'); // dos iguales seguidas quedan una vez
  m.run('correr guion'); // lo que corre un guion no entra
  assert.equal(m.run('historial'), '1  historial\n2  escribir a uno\n3  cat a\n4  correr guion\n5  historial\n');
  // arriba trae la última y la muestra como si se la hubiera escrito
  assert.equal(keys(UP, UP, 10), 'historial\b\b\b\b\b\b\b\b\bcorrer guion\n');
  // (la que se trajo y se ejecutó vuelve a entrar: es la más nueva)
  assert.equal(keys(UP, UP, UP, UP, 10), 'correr guion\b\b\b\b\b\b\b\b\b\b\b\bhistorial\b\b\b\b\b\b\b\b\bcorrer guion\b\b\b\b\b\b\b\b\b\b\b\bcat a\nuno\n');
  // abajo vuelve, y abajo del todo queda el renglón vacío para escribir
  assert.equal(keys(UP, UP, DOWN, 10), 'cat a\b\b\b\b\bcorrer guion\b\b\b\b\b\b\b\b\b\b\b\bcat a\nuno\n');
  assert.equal(keys(UP, DOWN, DOWN, 'hola', 10), `cat a\b\b\b\b\bhola\n${HOLA}`);
  // más arriba que la primera no hace nada, y se puede seguir escribiendo después de traer una
  m.run('escribir b');
  assert.equal(keys(UP, ' dos', 10), 'escribir b dos\n');
  assert.equal(m.file('b'), 'dos\n');
  // recuerda las últimas 16
  for (let i = 0; i < 20; i++) m.run(`escribir n${i} x`);
  const lista = m.run('historial').split('\n').filter(Boolean);
  assert.equal(lista.length, 16);
  assert.equal(lista[0], '1  escribir n5 x');
  assert.equal(lista[15], '16  historial');
  // un renglón que no entra no queda
  m.run(`escribir f ${'z'.repeat(70)}`);
  assert.equal(m.run('historial').split('\n').filter(Boolean).pop(), '16  historial');
  assert.equal(m.file('g1'), 'x\n');
});

test('el cursor se mueve por el renglon: flechas, insertar, borrar y suprimir en el medio', async () => {
  const m = await machine();
  const L = 17;
  const R = 18;
  const UP = 19;
  const BS = 8;
  const DEL = 127;
  // Lo que queda a la vista en una terminal como la de la página: 8 borra la
  // última letra, y 17 y 18 mueven el cursor sin tocar el texto.
  const seen = (out) => {
    let t = '';
    for (const ch of out) {
      const c = ch.charCodeAt(0);
      if (c === 8) { if (t.length && t.at(-1) !== '\n') t = t.slice(0, -1); } else if (c === 10 || c >= 32) t += ch;
    }
    return t;
  };
  const raw = (...k) => {
    m.mark = m.out.length;
    for (const x of k) for (const c of typeof x === 'number' ? [x] : [...x].map((ch) => ch.charCodeAt(0))) m.cpu.pushKey(c);
    return m.until((s) => s.endsWith('pampa> '), LONG).replace(/pampa> $/, '');
  };
  const keys = (...k) => seen(raw(...k));
  // insertar en el medio, al principio y después de volver al final
  assert.equal(keys('escribir a mndo', L, L, L, 'u', 10), 'escribir a mundo\n');
  assert.equal(m.file('a'), 'mundo\n');
  assert.equal(keys('scribir b x', ...Array(30).fill(L), 'e', 10), 'escribir b x\n'); // más a la izquierda que el principio no va
  assert.equal(m.file('b'), 'x\n');
  assert.equal(keys('escribir c ab', L, R, R, R, 'c', 10), 'escribir c abc\n'); // ni más a la derecha que el final
  assert.equal(m.file('c'), 'abc\n');
  // borrar la de la izquierda del cursor, y suprimir la de abajo
  assert.equal(keys('escribir d holxa', L, BS, 10), 'escribir d hola\n');
  assert.equal(m.file('d'), 'hola\n');
  assert.equal(keys('escribir e xhola', L, L, L, L, L, DEL, 10), 'escribir e hola\n');
  assert.equal(m.file('e'), 'hola\n');
  assert.equal(keys('escribir f hola', DEL, DEL, 10), 'escribir f hola\n'); // al final no hay nada que suprimir
  assert.equal(keys('xx f', L, L, BS, BS, BS, BS, BS, 'cat', R, R, R, 10), 'cat f\nhola\n'); // borrar más que lo que hay a la izquierda
  // Enter con el cursor en el medio ejecuta el renglón entero
  assert.equal(keys('hola', L, L, 10), `hola\n${HOLA}`);
  // una orden traída del historial también se edita, y otra flecha arriba la reemplaza entera
  m.run('escribir g uno');
  assert.equal(keys(UP, L, L, L, DEL, DEL, DEL, 'dos', 10), 'escribir g dos\n');
  assert.equal(m.file('g'), 'dos\n');
  assert.equal(keys('zzz', L, L, UP, 10), 'escribir g dos\n');
  // el renglón lleno no acepta más letras, tampoco en el medio
  assert.equal(keys(`escribir h ${'z'.repeat(51)}`, L, L, 'y', 10), `escribir h ${'z'.repeat(51)}\nla linea pasa de 62 letras y no se ejecuta\n`);
  assert.equal(m.file('h'), null);
  // al final del renglón todo sale como siempre: sin códigos de cursor
  assert.equal(raw('hola', 10), `hola\n${HOLA}`);
  assert.equal(raw('holax', BS, 10), `holax\b\n${HOLA}`);
  // y en el medio, el cursor queda donde corresponde: tantos 17 como letras a su derecha
  const out = raw('escribir i ac', L, 'b', 10);
  assert.equal(out.endsWith('escribir i abc\x11\n'), true);
  assert.equal(m.file('i'), 'abc\n');
  m.clean();
});

test('Tab completa el nombre de una orden, de un archivo o de una carpeta', async () => {
  const m = await machine({ nota1: 'uno\n', nota2: 'dos\n', saludo: 'hola\n' });
  const T = 9;
  const L = 17;
  const seen = (out) => {
    let t = '';
    for (const ch of out) {
      const c = ch.charCodeAt(0);
      if (c === 8) { if (t.length && t.at(-1) !== '\n') t = t.slice(0, -1); } else if (c === 10 || c >= 32) t += ch;
    }
    return t;
  };
  // Escribe teclas y devuelve lo que quedó a la vista hasta el indicador (de la shell que sea).
  const push = (...k) => { for (const x of k) for (const c of typeof x === 'number' ? [x] : [...x].map((ch) => ch.charCodeAt(0))) m.cpu.pushKey(c); };
  const keys = (...k) => {
    m.mark = m.out.length;
    push(...k);
    return seen(m.until((s) => s.endsWith('pampa> ') || s.endsWith('ana> '), LONG)).replace(/(\/\S* )?(pampa|ana)> $/, '');
  };
  // una orden: un programa del disco o una interna; queda con su espacio atrás
  assert.equal(keys('ho', T, 10), `hola \n${HOLA}`);
  assert.equal(keys('hist', T, 10), 'historial \n1  hola \n2  historial \n');
  // un archivo: completo si coincide uno solo, también con su espacio atrás
  assert.equal(keys('cat sal', T, 10), 'cat saludo \nhola\n');
  // después de una flecha también va un archivo
  assert.equal(keys('wc < sal', T, 10), 'wc < saludo \n1 lineas, 1 palabras, 5 bytes\n');
  assert.equal(keys('hola > sal', T, 10), 'hola > saludo \n');
  assert.equal(m.file('saludo'), HOLA);
  m.run('escribir saludo hola');
  // si coinciden varios se agrega lo que tienen en común, y se sigue escribiendo
  assert.equal(keys('cat no', T, '1', 10), 'cat nota1\nuno\n');
  assert.equal(keys('cat no', T, T, T, '2', 10), 'cat nota2\ndos\n'); // más Tab no agrega nada
  // nada coincide, o no hay nada escrito: el renglón no cambia
  assert.equal(keys('cat zz', T, 10), 'cat zz\nno existe ese archivo\n');
  assert.equal(keys(T, 'hola', 10), `hola\n${HOLA}`);
  // atrás de una barra vertical también va una orden, pero no una interna
  assert.equal(keys('cat saludo | w', T, 10), 'cat saludo | wc \n1 lineas, 1 palabras, 5 bytes\n');
  assert.equal(keys('cat saludo | hist', T, 10).startsWith('cat saludo | hist\n'), true);
  // una carpeta lleva su barra, y se sigue por adentro; una ruta desde la raíz también
  m.run('mkdir docs');
  m.run('escribir docs/nube x');
  assert.equal(keys('cat do', T, 'nu', T, 10), 'cat docs/nube \nx\n');
  assert.equal(keys('cat /sal', T, 10), 'cat /saludo \nhola\n');
  // desde otra carpeta: las órdenes salen de la raíz y los archivos de donde se está, y la shell no se mueve
  m.run('cd docs');
  assert.equal(keys('ho', T, 10), `hola \n${HOLA}`);
  assert.equal(keys('cat nu', T, 10), 'cat nube \nx\n');
  assert.equal(keys('cat sal', T, 10), 'cat sal\nno existe ese archivo\n'); // saludo está en la raíz
  assert.equal(keys('cat ../no', T, '2', 10), 'cat ../nota2\ndos\n');
  assert.equal(m.run('ls'), 'nube                2 bytes\n');
  assert.equal(m.out.endsWith('/docs pampa> '), true);
  m.run('cd');
  // con el cursor en el medio, lo que se completa entra ahí; si a la derecha ya hay un espacio no se agrega otro
  assert.equal(keys('cat sal | wc', L, L, L, L, L, T, 10), 'cat saludo | wc\n1 lineas, 1 palabras, 5 bytes\n');
  assert.equal(keys('cat salx', L, T, 10).startsWith('cat saludo x\n'), true);
  // si lo que falta no entra en el renglón no se agrega nada, y el renglón se ejecuta igual
  assert.equal(keys(`escribir largo ${'z'.repeat(41)} sal`, T, 10), `escribir largo ${'z'.repeat(41)} sal\n`);
  assert.equal(m.file('largo'), `${'z'.repeat(41)} sal\n`);
  // a un programa que lee el teclado el Tab le llega como una tecla más (la 9): bd la toma como un espacio
  m.mark = m.out.length;
  push('bd', 10);
  m.until((s) => s.endsWith('bd> '), LONG);
  m.mark = m.out.length;
  push('ver', T, 'nada', 10);
  assert.equal(m.until((s) => s.endsWith('bd> '), LONG).startsWith('ver nada\n'), true);
  assert.equal(keys('salir', 10), 'salir\n');
  // en una carpeta privada de otro no se ve nada, y quien está parado en una no se mueve de ahí
  m.run('mkdir priv');
  m.run('escribir priv/secreto x');
  m.run('permiso priv privado');
  m.run('usuario ana');
  m.run('cd priv');
  assert.equal(keys('como ana', 10), 'como ana\n');
  assert.equal(m.out.endsWith('/priv ana> '), true);
  assert.equal(keys('se', T, 10).startsWith('se\n'), true);
  assert.equal(keys('cat /sal', T, 10).startsWith('cat /sal\n'), true); // sin poder volver, no va a mirar a otra carpeta
  assert.equal(keys('exis', T, '/saludo', 10), 'existe /saludo\n'); // las internas no dependen de la carpeta
  assert.equal(m.out.endsWith('/priv ana> '), true);
  assert.equal(keys('cd', 10), 'cd\n');
  assert.equal(keys('cat priv/se', T, 10).startsWith('cat priv/se\n'), true);
  assert.equal(keys('ho', T, 10), `hola \n${HOLA}`);
  assert.equal(keys('salir', 10), 'salir\n');
  m.run('cd');
  m.clean();
});

test('los espacios del final del renglón no le llegan a la orden', async () => {
  const guion = ['cat saludo ', 'si existe saludo  ', '  escribir r esta ', 'sino', '  escribir r falta', 'fin', ''].join('\n');
  const m = await machine({ saludo: 'hola\n', guion });
  // a un programa: antes el espacio le llegaba pegado al nombre del archivo
  assert.equal(m.run('cat saludo '), 'hola\n');
  assert.equal(m.run('cat saludo     '), 'hola\n');
  assert.equal(m.run('cat saludo'), 'hola\n');
  // a una orden interna
  m.run('mkdir docs');
  assert.equal(m.run('cd docs '), '');
  assert.equal(m.out.endsWith('/docs pampa> '), true);
  assert.equal(m.run('cd '), '');
  assert.equal(m.out.endsWith('\npampa> '), true);
  // en un guion, en una orden y en la condición de un si
  assert.equal(m.run('correr guion '), 'hola\n');
  assert.equal(m.file('r'), 'esta\n');
  // lo que se escribe pierde ese espacio; el valor de una variable lo conserva
  m.run('escribir a uno ');
  assert.equal(m.file('a'), 'uno\n');
  m.run('v=dos ');
  m.run('escribir b [$v]');
  assert.equal(m.file('b'), '[dos ]\n');
  // un renglón que queda en blanco no es una orden
  assert.equal(m.run('$nada  '), '');
  m.clean();
});
