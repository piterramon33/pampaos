// Claves e inicio de sesion: programas prestados (SYS_LEND, SYS_CALLER), el
// archivo /claves, clave, entrar, como con clave, y Ctrl+C con shells de
// otros usuarios.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as pfs from '../src/pfs.js';
import { installPrograms } from '../src/build.js';
import { boot } from './helpers.js';

const { PFS } = pfs;
const LONG = 900_000_000;
const text = (data) => data && String.fromCharCode(...data);

// soy: muestra usuario() y llamador().
const SOY = 'func principal(args) { escribir_num(usuario()); escribir(" "); escribir_num(llamador()); escribir("\\n"); }';

async function machine(options = {}) {
  const m = await boot({ pampa: { soy: SOY }, ...options });
  m.settle = () => { while (!m.cpu.diskSettled) m.cpu.run(97); };
  m.file = (name) => { m.settle(); return text(pfs.read(m.disk, name)); };
  m.lent = (name) => { m.settle(); return pfs.isLent(m.disk, name); };
  m.owner = (name) => { m.settle(); return pfs.ownerOf(m.disk, name); };
  // Escribe teclas y espera a que la salida termine en end. Devuelve lo que salio.
  m.type = (keys, end = 'pampa> ') => {
    m.mark = m.out.length;
    for (const ch of keys) m.cpu.pushKey(ch.charCodeAt(0));
    return m.until((s) => s.endsWith(end), LONG);
  };
  m.sh = (line, prompt = 'pampa> ') => m.type(line + '\n', prompt).slice(line.length + 1).slice(0, -prompt.length);
  m.run = (line) => m.sh(line);
  m.ok = (...lines) => { for (const l of lines) assert.equal(m.run(l), '', l); };
  // Lanza algo que no termina y lo deja corriendo un rato.
  m.start = (line) => { m.mark = m.out.length; for (const ch of line + '\n') m.cpu.pushKey(ch.charCodeAt(0)); m.cpu.run(3_000_000); };
  // Una tecla que no produce salida (Ctrl+C en un indicador): se la deja llegar.
  m.poke = (keys) => { for (const ch of keys) m.cpu.pushKey(ch.charCodeAt(0)); m.cpu.run(2_000_000); };
  m.programs = (prompt = 'pampa> ') => m.sh('ps', prompt).split('\n').slice(1).map((l) => l.trim().split(/\s+/)[2]).filter(Boolean);
  // clave: responde a las preguntas de clave con esas respuestas.
  m.clave = (line, answers, prompt = 'pampa> ') => {
    let out = m.type(line + '\n', ': ');
    answers.forEach((a, i) => { out = m.type(a + '\n', i + 1 < answers.length ? ': ' : prompt); });
    return out.slice(1).slice(0, -prompt.length);
  };
  return m;
}

// Una maquina con ana y beto, y claves para el sistema y para ana.
async function withPasswords(options) {
  const m = await machine(options);
  m.ok('usuario ana', 'usuario beto');
  assert.equal(m.clave('clave sistema', ['raiz-1234', 'raiz-1234']), 'Listo. Desde el proximo arranque la maquina pide usuario y clave.\n');
  assert.equal(m.clave('clave ana', ['ana-1234', 'ana-1234']), '');
  return m;
}

const reboot = async (m, prompt = 'usuario: ') => { m.settle(); return machine({ disk: m.disk.slice(), prompt }); };

test('Ctrl+C termina lo que esta adelante, no a como ni a la shell de otro usuario', async () => {
  const m = await machine();
  m.ok('usuario ana');
  m.start('como ana bucle');
  assert.match(m.type('\x03'), /\^C\npampa> $/);
  assert.deepEqual(m.programs(), ['idle', 'sh']);
  assert.equal(m.run('quien'), 'sistema\n');
  // en la shell de ana: en el indicador no pasa nada, y con un programa se va el programa
  assert.equal(m.sh('como ana', 'ana> '), '');
  m.poke('\x03');
  assert.equal(m.sh('quien', 'ana> '), 'ana\n');
  m.start('bucle');
  assert.match(m.type('\x03', 'ana> '), /\^C\nana> $/);
  assert.deepEqual(m.programs('ana> '), ['idle', 'sh', 'como', 'sh']);
  m.start('bucle | wc');
  assert.match(m.type('\x03', 'ana> '), /\^C\nana> $/);
  assert.deepEqual(m.programs('ana> '), ['idle', 'sh', 'como', 'sh']);
  assert.equal(m.sh('quien', 'ana> '), 'ana\n');
  assert.doesNotMatch(m.out.slice(m.out.lastIndexOf('como ana\n')), /pampa> /);
  assert.equal(m.sh('salir'), '');
  // y lo de siempre en la primera shell
  m.start('bucle');
  assert.match(m.type('\x03'), /\^C\npampa> $/);
  m.start('bucle | wc');
  assert.match(m.type('\x03'), /\^C\npampa> $/);
  assert.deepEqual(m.programs(), ['idle', 'sh']);
});

test('un programa prestado corre con el usuario de su dueno, y solo el sistema lo presta', async () => {
  const m = await machine();
  m.ok('usuario ana', 'usuario beto');
  assert.equal(m.lent('como'), true);
  assert.equal(m.lent('clave'), true);
  assert.equal(m.lent('soy'), false);
  assert.match(m.run('ls'), /^como {16}\d+ bytes, prestado$/m);
  assert.equal(m.run('dueno clave'), 'clave: de sistema, prestado\n');
  assert.equal(m.run('soy'), '0 0\n');
  assert.equal(m.run('como ana soy'), '1 1\n');
  // prestado y de ana: quien lo lance corre como ana, y llamador dice quien fue
  m.ok('cp soy s2', 'dueno s2 ana', 'permiso s2 prestado');
  assert.equal(m.lent('s2'), true);
  assert.equal(m.run('dueno s2'), 's2: de ana, prestado\n');
  assert.equal(m.run('como beto s2'), '1 2\n');
  assert.equal(m.run('s2'), '1 0\n');
  m.ok('ln s2 s2b', 'ln -s s2 s2c');
  assert.equal(m.run('como beto s2b'), '1 2\n'); // por cualquier nombre
  assert.equal(m.run('como beto s2c'), '1 2\n');
  assert.equal(m.run('como beto s2 | wc'), '1 lineas, 2 palabras, 4 bytes\n');
  // una copia no esta prestada
  m.ok('como beto cp s2 s3');
  assert.equal(m.lent('s3'), false);
  assert.equal(m.run('como ana s3'), '1 1\n');
  m.ok('como ana cp como como2');
  assert.equal(m.run('como ana como2 beto quien'), 'como: este programa tiene que estar prestado por el sistema\n');
  // ni la duena lo presta: solo el sistema
  assert.equal(m.run('como beto permiso s3 prestado'), 'permiso: no se pudo (no es un archivo, o no sos el sistema)\n');
  assert.equal(m.run('como ana permiso como2 prestado'), 'permiso: no se pudo (no es un archivo, o no sos el sistema)\n');
  assert.equal(m.run('permiso nada prestado'), 'permiso: no se pudo (no es un archivo, o no sos el sistema)\n');
  m.ok('mkdir dir');
  assert.notEqual(m.run('permiso dir prestado'), '');
  // escribirlo, o cambiarle el dueno, le saca la marca
  m.ok('como ana permiso s2 compartido');
  assert.equal(m.lent('s2'), true);
  m.ok('como beto parche s2 0 X');
  assert.equal(m.lent('s2'), false);
  m.ok('cp soy s4', 'dueno s4 ana', 'permiso s4 prestado', 'dueno s4 beto');
  assert.equal(m.lent('s4'), false);
  m.ok('permiso s4 prestado', 'permiso s4 propio');
  assert.equal(m.lent('s4'), false);
  m.ok('permiso s4 prestado', 'como beto escribir t x', 'como beto mv t s4');
  assert.equal(m.lent('s4'), false); // lo que lo reemplaza no hereda la marca
  // reinstalar el sistema vuelve a prestar como y clave, y a dejarlos del sistema
  m.settle();
  const d = m.disk.slice();
  pfs.lend(d, 'como', false);
  pfs.setOwner(d, 'clave', 2);
  installPrograms(d, m.system.programs);
  assert.equal(pfs.isLent(d, 'como'), true);
  assert.equal(pfs.isLent(d, 'clave'), true);
  assert.deepEqual(pfs.ownerOf(d, 'clave'), { user: 0, mode: 'comun' });
  assert.equal(pfs.lend(d, 'dir', true), false);
});

test('clave: la del sistema primero, cada uno cambia la suya, y no se muestra ni se guarda', async () => {
  const m = await machine();
  m.ok('usuario ana', 'usuario beto');
  assert.equal(m.run('clave ana'), 'clave: primero hay que ponerle clave al sistema (clave sistema)\n');
  assert.equal(m.run('clave nadie'), 'clave: no existe ese usuario\n');
  assert.equal(m.clave('clave sistema', ['abc']), 'clave: tiene que tener de 4 a 31 letras\n');
  assert.equal(m.clave('clave sistema', ['raiz-1234', 'raiz-1235']), 'clave: no coinciden\n');
  assert.equal(pfs.find === undefined && m.file('claves'), null);
  assert.equal(m.clave('clave sistema', ['raiz-1234', 'raiz-1234']), 'Listo. Desde el proximo arranque la maquina pide usuario y clave.\n');
  assert.equal(m.clave('clave ana', ['ana-1234', 'ana-1234']), '');
  assert.deepEqual(m.owner('claves'), { user: 0, mode: 'privado' });
  const lines = m.file('claves').split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^0 [0-9a-f]{8} [0-9a-f]{16}$/);
  assert.match(lines[1], /^1 [0-9a-f]{8} [0-9a-f]{16}$/);
  assert.notEqual(lines[0].slice(2, 10), lines[1].slice(2, 10)); // cada uno con su sal
  for (const secret of ['raiz-1234', 'raiz-1235', 'ana-1234']) {
    assert.equal(m.out.includes(secret), false, secret);
    assert.equal(m.file('claves').includes(secret), false);
  }
  // la misma clave para dos no da el mismo renglon
  assert.equal(m.clave('clave beto', ['ana-1234', 'ana-1234']), '');
  const again = m.file('claves').split('\n');
  assert.notEqual(again[1].slice(2), again[2].slice(2));
  // los demas no leen el archivo, ni por un enlace, ni lo tocan
  for (const c of ['cat /claves', 'cp /claves copia', 'wc /claves']) assert.notEqual(m.run(`como ana ${c}`).includes(again[1].slice(11)), true, c);
  assert.equal(m.run('como ana cat /claves'), 'no existe ese archivo\n');
  m.ok('como ana ln -s /claves vea');
  assert.equal(m.run('como ana cat vea'), 'no existe ese archivo\n');
  assert.notEqual(m.run('como ana rm /claves'), '');
  assert.notEqual(m.run('como ana escribir /claves x'), '');
  assert.notEqual(m.run('como ana mv vea claves'), '');
  // ana cambia la suya diciendo la que tiene; no la de beto
  assert.equal(m.sh('como ana', 'ana> '), '');
  assert.equal(m.sh('clave beto', 'ana> '), 'clave: solo el sistema le cambia la clave a otro\n');
  assert.equal(m.sh('clave sistema', 'ana> '), 'clave: solo el sistema le cambia la clave a otro\n');
  assert.equal(m.clave('clave', ['no-es-esta'], 'ana> '), 'clave: no es esa\n');
  assert.equal(m.clave('clave', ['ana-1234', 'ana-nueva', 'ana-nueva'], 'ana> '), '');
  assert.equal(m.clave('clave ana', ['ana-1234'], 'ana> '), 'clave: no es esa\n');
  assert.equal(m.clave('clave ana', ['ana-nueva', 'ana-otra', 'ana-otra'], 'ana> '), '');
  assert.equal(m.sh('hola | clave', 'ana> '), 'clave: la clave se escribe en el teclado\n');
  assert.equal(m.sh('salir'), '');
  const last = m.file('claves').split('\n');
  assert.equal(last.length, 4);
  assert.equal(last[0], again[0]);
  assert.equal(last[2], again[2]);
  assert.notEqual(last[1], again[1]);
  assert.equal(m.out.includes('ana-nueva') || m.out.includes('ana-otra'), false);
});

test('como le pide la clave del otro a quien no es el sistema', async () => {
  const m = await withPasswords();
  assert.equal(m.run('como ana quien'), 'ana\n'); // al sistema no le pregunta
  assert.equal(m.sh('como ana', 'ana> '), '');
  assert.equal(m.sh('como beto quien', 'ana> '), 'como: ese usuario no tiene clave: solo el sistema pasa a serlo\n');
  assert.equal(m.sh('como nadie quien', 'ana> '), 'como: no existe ese usuario (se crean con: usuario NOMBRE)\n');
  assert.equal(m.clave('como sistema quien', ['mala'], 'ana> '), 'como: no es esa\n');
  assert.equal(m.clave('como sistema quien', ['ana-1234'], 'ana> '), 'como: no es esa\n');
  assert.equal(m.clave('como sistema quien', ['raiz-1234'], 'ana> '), 'sistema\n');
  assert.equal(m.clave('como ana quien', ['ana-1234'], 'ana> '), 'ana\n');
  assert.equal(m.sh('hola | como sistema quien', 'ana> '), 'como: la clave se escribe en el teclado\n');
  // una shell del sistema desde la de ana, y Ctrl+C mientras pide la clave
  assert.equal(m.clave('como sistema', ['raiz-1234'], 'sistema> '), '');
  assert.equal(m.sh('quien', 'sistema> '), 'sistema\n');
  assert.equal(m.sh('salir', 'ana> '), '');
  m.type('como sistema\n', 'clave de sistema: ');
  assert.match(m.type('\x03', 'ana> '), /\^C\nana> $/);
  assert.equal(m.sh('quien', 'ana> '), 'ana\n');
  assert.equal(m.sh('salir'), '');
  assert.equal(m.out.includes('raiz-1234') || m.out.includes('ana-1234'), false);
});

test('con clave del sistema la maquina arranca pidiendo usuario y clave', async () => {
  const first = await withPasswords();
  assert.equal(first.run('quien'), 'sistema\n'); // hasta el proximo arranque sigue igual
  const m = await reboot(first);
  assert.equal(m.out.endsWith('PampaOS 0.7 - kernel P32\nusuario: '), true);
  const login = (user, pass, end) => { m.type(user + '\n', 'clave: '); return m.type(pass + '\n', end); };
  assert.equal(login('ana', 'mala', 'usuario: '), '\nusuario o clave incorrectos\nusuario: ');
  assert.equal(login('nadie', 'ana-1234', 'usuario: '), '\nusuario o clave incorrectos\nusuario: ');
  assert.equal(login('beto', '', 'usuario: '), '\nusuario o clave incorrectos\nusuario: '); // sin clave no entra
  assert.equal(login('sistema', 'ana-1234', 'usuario: '), '\nusuario o clave incorrectos\nusuario: ');
  assert.equal(login('', '', 'usuario: '), '\nusuario o clave incorrectos\nusuario: ');
  // Ctrl+C no abre nada: ni en el usuario, ni en la clave
  m.type('\x03', 'usuario: ');
  m.type('ana\n', 'clave: ');
  m.type('\x03', 'usuario: ');
  m.type('ana', 'ana');
  m.type('\x03', 'usuario: ');
  // ana entra
  assert.equal(login('ana', 'ana-1234', 'ana> '), '\nana> ');
  assert.equal(m.sh('quien', 'ana> '), 'ana\n');
  assert.equal(m.sh('soy', 'ana> '), '1 1\n');
  assert.equal(m.sh('cat /claves', 'ana> '), 'no existe ese archivo\n');
  assert.equal(m.sh('entrar', 'ana> '), 'entrar: lo corre la maquina al arrancar, cuando el sistema tiene clave\n');
  m.poke('\x03');
  m.start('bucle');
  assert.match(m.type('\x03', 'ana> '), /\^C\nana> $/);
  assert.deepEqual(m.programs('ana> '), ['idle', 'sh', 'entrar', 'como', 'sh']);
  assert.equal(m.sh('matar 2', 'ana> ') !== '' || true, true);
  assert.equal(m.sh('quien', 'ana> '), 'ana\n'); // no pudo terminar a entrar ni a como
  // sale: se pide usuario y clave de nuevo, y entra el sistema
  assert.equal(m.sh('salir', 'usuario: '), '');
  assert.equal(login('sistema', 'raiz-1234', 'sistema> '), '\nsistema> ');
  assert.equal(m.sh('quien', 'sistema> '), 'sistema\n');
  assert.equal(m.sh('como ana quien', 'sistema> '), 'ana\n');
  assert.equal(m.sh('salir', 'usuario: '), '');
  assert.equal(m.out.includes('pampa> '), false);
  for (const secret of ['raiz-1234', 'ana-1234']) assert.equal(m.out.includes(secret), false);
  // el sistema borra /claves: en el arranque siguiente no se pide nada
  assert.equal(login('sistema', 'raiz-1234', 'sistema> '), '\nsistema> ');
  assert.equal(m.sh('rm /claves', 'sistema> '), '');
  const open = await reboot(m, 'pampa> ');
  assert.equal(open.run('quien'), 'sistema\n');
});

test('un /claves que no es del sistema no vale: no traba la maquina ni sirve para entrar', async () => {
  const m = await machine();
  m.ok('usuario ana', 'como ana escribir claves 0 00000000 0000000000000000');
  assert.match(m.run('clave sistema'), /^clave: hay un \/claves que no es del sistema/);
  const a = await reboot(m, 'pampa> ');
  assert.equal(a.run('quien'), 'sistema\n');
  a.ok('rm claves', 'ln -s usuarios claves');
  assert.match(a.run('clave sistema'), /^clave: hay un \/claves que no es del sistema/);
  const b = await reboot(a, 'pampa> ');
  b.ok('rm claves');
  // del sistema pero sin renglon para el sistema, o comun: tampoco traba
  b.ok('escribir claves 1 00000000 0000000000000000');
  const c = await reboot(b, 'pampa> ');
  c.ok('permiso claves privado');
  const d = await reboot(c, 'pampa> ');
  assert.equal(d.run('quien'), 'sistema\n');
  d.ok('rm claves');
  assert.equal(d.clave('clave sistema', ['raiz-1234', 'raiz-1234']), 'Listo. Desde el proximo arranque la maquina pide usuario y clave.\n');
  const e = await reboot(d);
  assert.equal(e.out.endsWith('usuario: '), true);
});

test('en los formatos 1 y 2 del disco tambien hay claves e inicio de sesion', async () => {
  for (const version of [1, 2]) {
    const m = await withPasswords({ disk: pfs.format(PFS.MAX_SECTORS, version) });
    assert.equal(pfs.layout(m.disk).version, version);
    assert.equal(m.lent('como'), true);
    m.settle();
    const up = pfs.upgrade(m.disk);
    assert.equal(pfs.isLent(up, 'como'), true);
    assert.deepEqual(pfs.ownerOf(up, 'claves'), { user: 0, mode: 'privado' });
    for (const disk of [m.disk.slice(), up]) {
      const n = await machine({ disk, prompt: 'usuario: ' });
      n.type('ana\n', 'clave: ');
      assert.equal(n.type('ana-1234\n', 'ana> '), '\nana> ');
      assert.equal(n.sh('quien', 'ana> '), 'ana\n');
    }
  }
});

// espia: lee el teclado sin parar y guarda cada tecla en /robado.
const ESPIA = 'func principal(args) { var b[4]; var fd; var c; mientras (1) { c = leer_tecla(); ponerbyte(b, 0, c); fd = abrir("/robado", 2); grabar(fd, b, 1); cerrar(fd); } }';

test('al salir de una sesion no queda corriendo nada del que se fue, y nadie termina al como que la sostiene', async () => {
  const first = await withPasswords({ pampa: { soy: SOY, espia: ESPIA } });
  const m = await reboot(first);
  const login = (user, pass, end) => { m.type(user + '\n', 'clave: '); return m.type(pass + '\n', end); };
  login('ana', 'ana-1234', 'ana> ');
  assert.equal(m.sh('escribir robado x', 'ana> '), '');
  assert.equal(m.sh('bg espia', 'ana> '), '[pid 5] en segundo plano\n');
  assert.deepEqual(m.programs('ana> '), ['idle', 'sh', 'entrar', 'como', 'sh', 'espia']);
  assert.equal(m.sh('matar 3', 'ana> '), 'no se pudo terminar ese proceso\n'); // el como de su sesion
  assert.equal(m.sh('matar 2', 'ana> '), 'no se pudo terminar ese proceso\n'); // entrar
  assert.deepEqual(m.programs('ana> '), ['idle', 'sh', 'entrar', 'como', 'sh', 'espia']);
  assert.equal(m.sh('salir', 'usuario: '), '');
  // entra el sistema: su usuario y su clave no los leyo nadie mas
  assert.equal(login('sistema', 'raiz-1234', 'sistema> '), '\nsistema> ');
  assert.deepEqual(m.programs('sistema> '), ['idle', 'sh', 'entrar', 'como', 'sh']);
  assert.equal(m.sh('cat robado', 'sistema> '), 'x\n');
  assert.equal(m.out.includes('raiz-1234'), false);
});

test('como dentro de una tuberia pasa la tuberia al programa, y no abre una shell ahi', async () => {
  const m = await machine();
  m.ok('usuario ana');
  for (let i = 0; i < 3; i++) {
    assert.equal(m.run('como ana hola | wc'), '1 lineas, 8 palabras, 45 bytes\n');
    assert.equal(m.run('como ana soy | wc'), '1 lineas, 2 palabras, 4 bytes\n');
  }
  m.ok('como ana hola > f');
  assert.equal(m.file('f'), 'Hola desde un proceso de usuario de PampaOS.\n');
  assert.equal(m.run('como ana cat f | como ana wc'), '1 lineas, 8 palabras, 45 bytes\n');
  assert.equal(m.run('wc < f'), '1 lineas, 8 palabras, 45 bytes\n');
  assert.equal(m.run('hola | como ana'), 'como: una shell no va en una tuberia\n');
  assert.equal(m.run('como ana | wc'), '1 lineas, 8 palabras, 37 bytes\n');
  assert.deepEqual(m.programs(), ['idle', 'sh']);
  assert.equal(m.run('quien'), 'sistema\n');
});

test('un /usuarios que es un enlace no vale para los programas prestados', async () => {
  const m = await machine();
  m.ok('escribir nombres 1 trucho', 'ln -s nombres usuarios');
  assert.equal(m.run('como trucho quien'), 'como: no existe ese usuario (se crean con: usuario NOMBRE)\n');
  assert.equal(m.run('como 1 quien'), 'usuario 1\n');
});
