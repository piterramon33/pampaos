// Códigos de salida (SYS_CODE, SYS_CHILD, $?) y guiones con condiciones,
// bucles y argumentos: si ORDEN / sino / fin, mientras ORDEN / fin,
// correr ARCHIVO ARGS con $1..$9, existe y igual, y Ctrl+C que corta el guion.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as pfs from '../src/pfs.js';
import { boot } from './helpers.js';

const LONG = 900_000_000;
const HOLA = 'Hola desde un proceso de usuario de PampaOS.\n';
const IDLE = /^ {2}PID {2}ESTADO {6}PROGRAMA\n {2}0 {4}listo {7}idle\n {2}1 {4}ejecutando {2}sh\n$/;
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const text = (data) => data && String.fromCharCode(...data);

// sale N: termina con el código N.
const SALE = 'func principal(args) { var n = 0; var i = 0; mientras (byte(args, i) >= 48 && byte(args, i) <= 57) { n = n * 10 + byte(args, i) - 48; i = i + 1; } codigo(n); }';
const MAL = 'func principal(args) { escribir_num(codigo(256)); escribir(" "); escribir_num(codigo(0 - 1)); escribir(" "); escribir_num(codigo_de(9)); escribir(" "); escribir_num(codigo_de(pid())); escribir("\\n"); }';

async function machine(files = {}, options = {}) {
  const m = await boot({
    ...options,
    pampa: { sale: SALE, mal: MAL, ...options.pampa },
    prepare: (d) => { for (const [name, data] of Object.entries(files)) pfs.write(d, name, bytes(data)); },
  });
  m.file = (name) => { while (!m.cpu.diskSettled) m.cpu.run(97); return text(pfs.read(m.disk, name)); };
  m.run = (line) => m.command(line, LONG).slice(line.length + 1).replace(/(\/\S* )?pampa> $/, '');
  // El código que dejó la última orden, visto como lo ve un guion.
  m.code = () => { m.run('escribir codigo $?'); return Number(m.file('codigo')); };
  m.start = (line) => { m.mark = m.out.length; for (const ch of line + '\n') m.cpu.pushKey(ch.charCodeAt(0)); m.cpu.run(20_000_000); };
  m.clean = () => assert.match(m.run('ps'), IDLE);
  return m;
}

test('cada orden deja su código de salida en $?: 0 bien, 1 un error, 127 si no existe, 128 una falla', async () => {
  const m = await machine({ nota: 'hola\n' });
  const after = (line) => { m.run(line); return m.code(); };
  assert.equal(m.code(), 0); // al arrancar
  assert.equal(after('hola'), 0);
  assert.equal(after('cat nota'), 0);
  assert.equal(after('cat nada'), 1);
  assert.equal(after('cat'), 1); // el uso también es un error
  assert.equal(after('ls nada'), 1);
  assert.equal(after('rm nada'), 1);
  assert.equal(after('cp nada x'), 1);
  assert.equal(after('mkdir nota'), 1);
  assert.equal(after('wc nada'), 1);
  assert.equal(after('parche nada 0 x'), 1);
  assert.equal(after('noexiste'), 127);
  assert.equal(after('crash'), 128);
  for (const n of [0, 3, 42, 255]) assert.equal(after(`sale ${n}`), n);
  // las órdenes del shell también
  assert.equal(after('cd nada'), 1);
  assert.equal(after('cd /'), 0);
  assert.equal(after('matar 7'), 1);
  assert.equal(after('correr nada'), 1);
  assert.equal(after('x=1'), 0);
  assert.equal(after('hola | | wc'), 1);
  assert.equal(after('wc < nada'), 1);
  assert.equal(after('bg noexiste'), 127);
  // un renglón en blanco o un comentario no lo cambian
  m.run('cat nada');
  m.run('');
  m.run('   ');
  m.run('# nada');
  assert.equal(m.code(), 1);
  // en una tubería cuenta el último programa
  assert.equal(after('cat nada | wc'), 0);
  assert.equal(after('hola | sale 5'), 5);
  assert.equal(after('hola > copia'), 0);
  // a través de como, el de la orden
  m.run('usuario ana');
  assert.equal(after('como ana cat nada'), 1);
  assert.equal(after('como ana sale 7'), 7);
  assert.equal(after('como ana hola'), 0);
  assert.equal(after('como nadie hola'), 1);
  // la llamada misma rechaza un código o un número de proceso que no valen
  assert.equal(m.run('mal'), '-1 -1 -1 0\n');
  // buscar: 1 si no encontró nada, para usarlo en un si
  assert.equal(after('paq instalar texto'), 0);
  assert.equal(after('buscar hola nota'), 0);
  assert.equal(after('buscar chau nota'), 1);
});

test('un programa terminado por otro deja 129, y uno cortado con Ctrl+C deja 130', async () => {
  const CHK = 'func principal(args) { var p = ejecutar("bucle", ""); dormir(300); matar(p); esperar(p); escribir_num(codigo_de(p)); escribir("\\n"); }';
  const m = await machine({ g: 'bucle\nescribir sigue ya\n' }, { pampa: { chk: CHK } });
  assert.equal(m.run('chk'), '129\n');
  m.start('bucle');
  m.cpu.pushKey(3);
  m.until((s) => s.endsWith('pampa> '), LONG);
  assert.equal(m.code(), 130);
  // en un guion, Ctrl+C corta el programa y también el guion
  m.start('correr g');
  m.cpu.pushKey(3);
  assert.match(m.until((s) => s.endsWith('pampa> '), LONG), /\^C\ncorrer: cortado con Ctrl\+C\npampa> $/);
  assert.equal(m.file('sigue'), null);
  assert.equal(m.code(), 130);
  assert.equal(m.run('rm g'), ''); // el guion quedó cerrado
  m.clean();
});

test('si, sino y fin: se ejecuta una parte o la otra, y lo de la parte salteada no corre ni se expande', async () => {
  const guion = [
    '# elige',
    'si existe nota',
    '  escribir r1 hay nota',
    'sino',
    '  escribir r1 no hay',
    '  saltado=si',
    'fin',
    'si existe nada',
    '  escribir r2 mal',
    '  otro=si',
    '  cat $otro',
    'sino',
    '  escribir r2 bien',
    'fin',
    'si no existe nada',
    '  escribir r3 negado',
    'fin',
    'si cat nada',
    'fin',
    'escribir r4 despues $?',
    'si igual a a',
    '  si igual a b',
    '    escribir r5 mal',
    '    si hola',
    '      escribir r5 peor',
    '    fin',
    '  sino',
    '    si igual b b',
    '      escribir r5 adentro',
    '    fin',
    '  fin',
    'fin',
  ].join('\n');
  const m = await machine({ nota: 'x', guion });
  assert.equal(m.run('correr guion'), 'no existe ese archivo\n'); // el cat de la condición
  assert.equal(m.file('r1'), 'hay nota\n');
  assert.equal(m.file('r2'), 'bien\n');
  assert.equal(m.file('r3'), 'negado\n');
  assert.equal(m.file('r4'), 'despues 1\n'); // el fin no cambia $?: queda el de la condición
  assert.equal(m.file('r5'), 'adentro\n');
  assert.equal(m.run('vars'), ''); // las asignaciones salteadas no corrieron
  // y el shell sigue normal después
  assert.equal(m.run('hola'), HOLA);
  m.clean();
});

test('mientras repite mientras la condición se cumpla, también en un guion con fin de renglón de Windows', async () => {
  const cuenta = ['x=', 'mientras no igual $x 11111', '  x=1$x', '  hola >> salida', 'fin', 'escribir fin $x'].join('\n');
  const crlf = ['n=', 'mientras no igual $n ...', 'n=.$n', 'fin', 'escribir fin2 $n', ''].join('\r\n');
  const nunca = 'mientras existe nada\n  escribir r_mal x\nfin\nescribir bien x\n';
  const anidado = ['a=', 'mientras no igual $a ..', '  a=.$a', '  b=', '  mientras no igual $b ...', '    b=.$b', '    hola >> r_cuenta', '  fin', 'fin'].join('\n');
  const m = await machine({ cuenta, crlf, nunca, anidado });
  assert.equal(m.run('correr cuenta'), '');
  assert.equal(m.file('fin'), '11111\n');
  assert.equal(m.file('salida'), HOLA.repeat(5));
  assert.equal(m.run('correr crlf'), '');
  assert.equal(m.file('fin2'), '...\n');
  assert.equal(m.run('correr nunca'), '');
  assert.equal(m.file('r_mal'), null);
  assert.equal(m.file('bien'), 'x\n');
  assert.equal(m.run('correr anidado'), '');
  assert.equal(m.file('r_cuenta'), HOLA.repeat(6));
  m.clean();
});

test('correr ARCHIVO ARGS: $1 a $9 son los argumentos; fuera de un guion, $1 queda como está', async () => {
  const m = await machine({ args: 'escribir salida [$1] [$2] [$3] [$9]\nsi igual $1 ana\n  escribir saludo hola $1\nfin\n' });
  assert.equal(m.run('correr args ana  beto'), '');
  assert.equal(m.file('salida'), '[ana] [beto] [] []\n');
  assert.equal(m.file('saludo'), 'hola ana\n');
  assert.equal(m.run('correr args'), '');
  assert.equal(m.file('salida'), '[] [] [] []\n');
  assert.equal(m.run('correr args 1 2 3 4 5 6 7 8 9 10'), '');
  assert.equal(m.file('salida'), '[1] [2] [3] [9]\n');
  assert.equal(m.run('escribir f $1 $5'), '');
  assert.equal(m.file('f'), '$1 $5\n');
  // las variables entran a los argumentos
  assert.equal(m.run('quien=carla'), '');
  assert.equal(m.run('correr args $quien'), '');
  assert.equal(m.file('saludo'), 'hola ana\n');
  assert.equal(m.file('salida'), '[carla] [] [] []\n');
});

test('un guion corre otro: el de adentro tiene sus argumentos y el de afuera sigue donde estaba, con los suyos', async () => {
  const hijo = ['escribir h_$1 [$1] [$2]', 'si igual $1 uno', '  sale 3', 'sino', '  sale 4', 'fin', ''].join('\n');
  // el último renglón, sin fin de renglón, también corre otro guion
  const padre = ['escribir p1 [$1] [$2]', 'correr hijo uno', 'escribir p2 [$1] [$2] $?', 'correr hijo dos tres', 'escribir p3 [$1] [$2] $?',
    'correr nada', 'escribir p4 $?', 'correr hijo x'].join('\n');
  // un mientras del de afuera vuelve a su renglón después de cada vuelta del de adentro
  const vueltas = ['i=0', 'mientras menor $i 3', '  calc i $i + 1', '  correr hijo v$i', 'fin', 'escribir v $i', ''].join('\n');
  const m = await machine({ hijo, padre, vueltas, pasa: 'correr hijo $2 $1\n' });
  // los argumentos del de afuera se le pueden pasar al de adentro
  assert.equal(m.run('correr pasa ana beto'), '');
  assert.equal(m.file('h_beto'), '[beto] [ana]\n');
  assert.equal(m.run('rm pasa'), '');
  assert.equal(m.run('correr padre ana beto'), 'correr: no existe ese archivo\n'); // un guion que no existe no corta al que lo llama
  assert.equal(m.file('p1'), '[ana] [beto]\n');
  assert.equal(m.file('h_uno'), '[uno] []\n');
  assert.equal(m.file('p2'), '[ana] [beto] 3\n'); // $? es el código con que terminó el de adentro
  assert.equal(m.file('h_dos'), '[dos] [tres]\n');
  assert.equal(m.file('p3'), '[ana] [beto] 4\n');
  assert.equal(m.file('p4'), '1\n');
  assert.equal(m.file('h_x'), '[x] []\n');
  assert.equal(m.code(), 4);
  assert.equal(m.run('correr vueltas'), '');
  for (const n of [1, 2, 3]) assert.equal(m.file(`h_v${n}`), `[v${n}] []\n`);
  assert.equal(m.file('v'), '3\n');
  for (const g of ['hijo', 'padre', 'vueltas']) assert.equal(m.run(`rm ${g}`), '', g); // no quedó ninguno abierto
  m.clean();
});

test('correr sirve de condición de un si o de un mientras: decide el código con que termina el guion', async () => {
  const cond = ['si correr bien', '  escribir c1 si', 'sino', '  escribir c1 no', 'fin', 'si correr mal', '  escribir c2 si', 'sino', '  escribir c2 no', 'fin',
    'si no correr mal', '  escribir c3 negado', 'fin', 'si correr nada', '  escribir c4 mal', 'fin', 'n=', 'mientras correr menos', '  escribir c5 $n', 'fin', 'escribir c6 $n', ''].join('\n');
  const menos = ['n=.$n', 'si igual $n ...', '  sale 1', 'sino', '  sale 0', 'fin', ''].join('\n');
  const m = await machine({ cond, menos, bien: 'sale 0\n', mal: 'sale 2\n' });
  assert.equal(m.run('correr cond'), 'correr: no existe ese archivo\n');
  assert.equal(m.file('c1'), 'si\n');
  assert.equal(m.file('c2'), 'no\n');
  assert.equal(m.file('c3'), 'negado\n');
  assert.equal(m.file('c4'), null);
  assert.equal(m.file('c5'), '..\n'); // dos vueltas: a la tercera el de adentro termina con 1
  assert.equal(m.file('c6'), '...\n');
  m.clean();
});

test('hasta 4 guiones uno adentro de otro; un error o Ctrl+C en el de adentro los corta a todos', async () => {
  const m = await machine({
    yo: 'hola >> r_yo\ncorrer yo\nescribir r_fin $?\n',
    n1: 'correr n2\n', n2: 'correr n3\n', n3: 'correr n4\n', n4: 'wc < nota > r_wc\ncp nota r_cp\n', nota: 'uno dos\n',
    afuera: 'correr roto\nescribir r_sigue x\n', roto: 'hola\nfin\nescribir r_roto x\n',
    abre: 'si igual a a\n  correr sinfin\n  escribir r_abre x\nfin\n', sinfin: 'si igual a a\n  hola\n',
    eterno2: 'correr eterno\nescribir r_no x\n', eterno: 'mientras igual a a\nfin\n',
    gira: 'mientras igual a a\n  correr nadita\nfin\n', nadita: '# nada\n',
  });
  // un guion que se corre a sí mismo para en el cuarto, y los de afuera terminan
  assert.equal(m.run('correr yo'), 'correr: hay mas de 4 guiones uno adentro de otro\n');
  assert.equal(m.file('r_yo'), HOLA.repeat(4));
  assert.equal(m.file('r_fin'), '0\n');
  // con cuatro abiertos, el de más adentro todavía puede usar < y > y copiar un archivo
  assert.equal(m.run('correr n1'), '');
  assert.equal(m.file('r_wc'), '1 lineas, 2 palabras, 8 bytes\n');
  assert.equal(m.file('r_cp'), 'uno dos\n');
  // un bloque mal armado adentro corta también al de afuera
  assert.equal(m.run('correr afuera'), `${HOLA}correr: un fin sin su si ni su mientras\n`);
  assert.equal(m.file('r_sigue'), null);
  assert.equal(m.file('r_roto'), null);
  assert.equal(m.code(), 1);
  assert.equal(m.run('correr abre'), `${HOLA}correr: falta un fin\n`);
  assert.equal(m.file('r_abre'), null);
  assert.equal(m.run('hola'), HOLA); // no quedó salteando ni con un bloque abierto
  // Ctrl+C corta al de adentro y a los que lo lanzaron
  m.start('correr eterno2');
  m.cpu.pushKey(3);
  assert.match(m.until((s) => s.endsWith('pampa> '), LONG), /correr: cortado con Ctrl\+C\npampa> $/);
  assert.equal(m.code(), 130);
  assert.equal(m.file('r_no'), null);
  m.start('correr gira'); // entrar a otro guion no se come el Ctrl+C
  m.cpu.pushKey(3);
  assert.match(m.until((s) => s.endsWith('pampa> '), LONG), /correr: cortado con Ctrl\+C\npampa> $/);
  // después de cada corte todos quedaron cerrados: se pueden borrar
  for (const g of ['yo', 'n1', 'n2', 'n3', 'n4', 'afuera', 'roto', 'abre', 'sinfin', 'eterno2', 'eterno', 'gira', 'nadita']) assert.equal(m.run(`rm ${g}`), '', g);
  m.clean();
});

test('existe e igual sirven de condiciones y no muestran nada', async () => {
  const m = await machine({ nota: 'x' });
  m.run('mkdir docs');
  for (const [line, code] of [['existe nota', 0], ['existe docs', 0], ['existe nada', 1], ['existe docs/nada', 1], ['igual a a', 0], ['igual a b', 1], ['igual a', 1], ['igual', 0]]) {
    assert.equal(m.run(line), '', line);
    assert.equal(m.code(), code, line);
  }
  assert.equal(m.run('existe'), 'uso: existe RUTA (para un si o un mientras)\n');
  assert.equal(m.code(), 1);
});

test('un bloque mal armado corta el guion con un aviso, y el shell queda como siempre', async () => {
  const m = await machine({
    sinfin: 'si igual a a\n  escribir r1 x\n',
    sinfin2: 'si igual a b\n  escribir r2 x\n',
    sino: 'sino\nescribir r3 x\n',
    fin: 'fin\nescribir r4 x\n',
    vacio: 'si\nescribir r5 x\n',
    hondo: `${'si igual a a\n'.repeat(9)}escribir r6 x\n${'fin\n'.repeat(9)}`,
    ocho: `${'si igual a a\n'.repeat(8)}escribir r7 x\n${'fin\n'.repeat(8)}`,
  });
  assert.equal(m.run('correr sinfin'), 'correr: falta un fin\n');
  assert.equal(m.file('r1'), 'x\n');
  assert.equal(m.run('correr sinfin2'), 'correr: falta un fin\n');
  assert.equal(m.run('hola'), HOLA); // no quedó salteando lo que se escribe
  assert.equal(m.run('correr sino'), 'correr: un sino sin su si\n');
  assert.equal(m.file('r3'), null);
  assert.equal(m.run('correr fin'), 'correr: un fin sin su si ni su mientras\n');
  assert.equal(m.run('correr vacio'), 'correr: falta la orden despues de si o mientras\n');
  assert.equal(m.run('correr hondo'), 'correr: hay mas de 8 bloques uno adentro de otro\n');
  assert.equal(m.file('r6'), null);
  assert.equal(m.run('correr ocho'), '');
  assert.equal(m.file('r7'), 'x\n');
  assert.equal(m.code(), 0);
  // escritos en el teclado no hacen nada
  for (const w of ['si hola', 'sino', 'fin', 'mientras hola']) assert.equal(m.run(w), 'si, sino, mientras y fin van en un guion: escribilo en un archivo y correr ARCHIVO\n', w);
  assert.equal(m.run('sinonimo'), 'no existe ese comando o programa\n'); // solo la palabra sola
  for (const g of ['sinfin', 'sino', 'fin', 'hondo']) assert.equal(m.run(`rm ${g}`), '', g);
  m.clean();
});

test('Ctrl+C corta un mientras que no termina, y uno apretado antes no corta el guion que viene', async () => {
  const m = await machine({ eterno: 'mientras igual a a\nfin\n', espera: 'mientras igual a a\n  bucle\nfin\n', bien: 'hola\nescribir llego x\n' });
  m.start('correr eterno');
  m.cpu.pushKey(3);
  assert.match(m.until((s) => s.endsWith('pampa> '), LONG), /correr: cortado con Ctrl\+C\npampa> $/);
  assert.equal(m.code(), 130);
  assert.equal(m.run('rm eterno'), '');
  m.start('correr espera');
  m.cpu.pushKey(3);
  assert.match(m.until((s) => s.endsWith('pampa> '), LONG), /\^C\ncorrer: cortado con Ctrl\+C\npampa> $/);
  m.clean();
  // un Ctrl+C en el indicador no queda guardado para el guion siguiente
  m.cpu.pushKey(3);
  m.cpu.run(2_000_000);
  assert.equal(m.run('correr bien'), HOLA);
  assert.equal(m.file('llego'), 'x\n');
});

test('en una shell abierta con como, Ctrl+C corta su guion y no la saca', async () => {
  const m = await machine({ eterno: 'mientras igual a a\nfin\n' });
  m.run('usuario ana');
  m.mark = m.out.length;
  for (const ch of 'como ana\n') m.cpu.pushKey(ch.charCodeAt(0));
  m.until((s) => s.endsWith('ana> '), LONG);
  m.start('correr eterno');
  m.cpu.pushKey(3);
  assert.match(m.until((s) => s.endsWith('ana> '), LONG), /correr: cortado con Ctrl\+C\nana> $/);
  m.mark = m.out.length;
  for (const ch of 'quien\n') m.cpu.pushKey(ch.charCodeAt(0));
  assert.equal(m.until((s) => s.endsWith('ana> '), LONG), 'quien\nana\nana> ');
});

test('las variables del shell las heredan los programas que lanza, y una shell abierta con como', async () => {
  const LEE = 'func principal(args) { var b[12]; var n = variable(args, b); escribir_num(n); si (n >= 0) { escribir(" "); escribir(b); } escribir("\\n"); }';
  const HOSTIL = 'func principal(args) { escribir_num(variable("x", 4000000)); escribir(" "); escribir_num(variable(0, 4000000)); escribir(" "); escribir_num(variable(4000000, 0)); escribir("\\n"); }';
  const m = await machine({ g: 'lee d\ny=del guion\nentorno y\n' }, { pampa: { lee: LEE, hostil: HOSTIL } });
  assert.equal(m.run('entorno'), '');
  assert.equal(m.run('lee d'), '-1\n');
  m.run('d=docs/nota');
  m.run('x=hola mundo');
  assert.equal(m.run('entorno'), 'd=docs/nota\nx=hola mundo\n');
  assert.equal(m.run('entorno d'), 'docs/nota\n');
  assert.equal(m.run('entorno nada'), 'entorno: no hay una variable con ese nombre\n');
  assert.equal(m.code(), 1);
  assert.equal(m.run('lee x'), '10 hola mundo\n');
  assert.equal(m.run('lee xx'), '-1\n'); // el nombre entero, no el principio
  assert.equal(m.run('lee dd'), '-1\n');
  assert.equal(m.run('hola | lee d'), '9 docs/nota\n'); // en una tubería también
  assert.equal(m.run('correr g'), '9 docs/nota\ndel guion\n'); // y en un guion, con lo que el guion asigna
  // cambiar o borrar una se ve en el programa siguiente
  m.run('d=otra');
  assert.equal(m.run('lee d'), '4 otra\n');
  m.run('d=');
  assert.equal(m.run('lee d'), '-1\n');
  // una shell abierta con como empieza con las variables de la de afuera; lo que cambia queda adentro
  m.run('usuario ana');
  assert.equal(m.run('como ana lee x'), '10 hola mundo\n');
  m.mark = m.out.length;
  for (const ch of 'como ana\n') m.cpu.pushKey(ch.charCodeAt(0));
  m.until((s) => s.endsWith('ana> '), LONG);
  const inside = (line) => { m.mark = m.out.length; for (const ch of line + '\n') m.cpu.pushKey(ch.charCodeAt(0)); return m.until((s) => s.endsWith('ana> ') || s.endsWith('pampa> '), LONG).slice(line.length + 1).replace(/(ana|pampa)> $/, ''); };
  assert.equal(inside('vars'), 'x=hola mundo\ny=del guion\n');
  assert.equal(inside('escribir f $x'), '');
  assert.equal(inside('x=de ana'), '');
  assert.equal(inside('lee x'), '6 de ana\n');
  inside('salir');
  assert.equal(m.run('lee x'), '10 hola mundo\n');
  assert.equal(m.file('f'), 'hola mundo\n');
  // ocho variables con el nombre más largo y el valor más largo que entra en un renglón
  m.run('x=');
  m.run('y=');
  for (let i = 0; i < 8; i++) assert.equal(m.run(`${'n'.repeat(14)}${i}=${String(i).repeat(46)}`), '');
  assert.equal(m.run('entorno').split('\n').filter(Boolean).length, 8);
  assert.equal(m.run(`lee ${'n'.repeat(14)}7`), `46 ${'7'.repeat(46)}\n`);
  // punteros que no son del programa: error, y la máquina sigue
  assert.equal(m.run('hostil'), '-1 -1 -1\n');
  assert.equal(m.run('hola'), HOLA);
});

test('calc guarda una cuenta en una variable, y menor y mayor comparan numeros', async () => {
  const suma = ['i=0', 's=0', 'mientras menor $i 5', '  calc i $i + 1', '  calc s $s + $i', 'fin', 'escribir r suma $s en $i vueltas',
    'si mayor $s 10', '  escribir r2 grande', 'sino', '  escribir r2 chica', 'fin', 'si no menor $i 5', '  escribir r3 llego', 'fin'].join('\n');
  const m = await machine({ suma });
  const calc = (expr) => { assert.equal(m.run(`calc v ${expr}`), '', expr); assert.equal(m.code(), 0, expr); return m.run('entorno v'); };
  assert.equal(calc('2 + 3'), '5\n');
  assert.equal(calc('2 - 3'), '-1\n');
  assert.equal(calc('-4 * 5'), '-20\n');
  assert.equal(calc('-20 / 3'), '-6\n'); // descarta el resto
  assert.equal(calc('20 / 3'), '6\n');
  assert.equal(calc('20 % 3'), '2\n');
  assert.equal(calc('-7 % 3'), '-1\n');
  assert.equal(calc('0 - 0'), '0\n');
  assert.equal(calc('7   +   8'), '15\n');
  assert.equal(calc('2147483647 + 1'), '-2147483648\n'); // 32 bits: da la vuelta
  assert.equal(calc('-2147483648 - 1'), '2147483647\n');
  m.run('n=41');
  assert.equal(calc('$n + 1'), '42\n');
  assert.equal(m.run('calc n $n + 1'), '');
  assert.equal(m.run('entorno n'), '42\n'); // la heredan los programas, como cualquier variable
  // lo que no es una cuenta no cambia la variable y deja 1
  m.run('calc v 7 + 0');
  for (const [expr, out] of [
    ['1 / 0', 'calc: no se puede dividir por cero\n'], ['1 % 0', 'calc: no se puede dividir por cero\n'],
    ['a + 1', 'calc: eso no es un numero entero\n'], ['1 + b', 'calc: eso no es un numero entero\n'], ['1.5 + 1', 'calc: eso no es un numero entero\n'],
    ['12345678901 + 1', 'calc: eso no es un numero entero\n'], ['- + 1', 'calc: eso no es un numero entero\n'],
    ['1 +', 'uso: calc NOMBRE A OP B, con OP + - * / o %: calc i $i + 1\n'], ['1', 'uso: calc NOMBRE A OP B, con OP + - * / o %: calc i $i + 1\n'],
    ['1 ^ 2', 'uso: calc NOMBRE A OP B, con OP + - * / o %: calc i $i + 1\n'], ['1 +2', 'uso: calc NOMBRE A OP B, con OP + - * / o %: calc i $i + 1\n'],
    ['1 + 2 + 3', 'uso: calc NOMBRE A OP B, con OP + - * / o %: calc i $i + 1\n'],
  ]) {
    assert.equal(m.run(`calc v ${expr}`), out, expr);
    assert.equal(m.code(), 1, expr);
    assert.equal(m.run('entorno v'), '7\n', expr);
  }
  assert.match(m.run('calc'), /^uso: calc/);
  assert.match(m.run('calc 9x 1 + 1'), /^uso: calc/);
  assert.match(m.run('calc a.b 1 + 1'), /^uso: calc/);
  assert.equal(m.run(`calc ${'n'.repeat(16)} 1 + 1`), 'el nombre de una variable lleva hasta 15 letras\n');
  assert.equal(m.code(), 1);
  // menor y mayor: 0 si se cumple, 1 si no, 2 si no son numeros
  for (const [line, code] of [['menor 1 2', 0], ['menor 2 1', 1], ['menor 2 2', 1], ['mayor 2 1', 0], ['mayor 1 2', 1], ['mayor 2 2', 1],
    ['menor -5 3', 0], ['mayor -1 -2', 0], ['menor 9 10', 0], ['mayor 10 9', 0], ['menor   3   4', 0]]) {
    assert.equal(m.run(line), '', line);
    assert.equal(m.code(), code, line);
  }
  for (const line of ['menor', 'menor 1', 'menor a 1', 'mayor 1 b', 'menor 1 2 3']) {
    assert.equal(m.run(line), 'uso: menor A B, o mayor A B, con numeros enteros\n', line);
    assert.equal(m.code(), 2, line);
  }
  // en un guion: un contador de verdad
  assert.equal(m.run('correr suma'), '');
  assert.equal(m.file('r'), 'suma 15 en 5 vueltas\n');
  assert.equal(m.file('r2'), 'grande\n');
  assert.equal(m.file('r3'), 'llego\n');
  m.clean();
});
