// Usuarios y permisos: cada proceso tiene un usuario (SYS_GETUID, SYS_SETUID),
// cada archivo y cada carpeta un dueno (SYS_CHOWN, SYS_OWNER) y un permiso
// para los demas (SYS_CHMOD): comun, privado o compartido. El kernel lo
// respeta en todo lo que lee, cambia, crea o borra.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as pfs from '../src/pfs.js';
import { boot } from './helpers.js';

const { PFS } = pfs;
const LONG = 900_000_000;
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const text = (data) => data && String.fromCharCode(...data);
const DIR_AT = PFS.DIR_START * 512;

// mata PID: intenta terminar ese proceso, y despues volver a ser el sistema.
const MATA = 'func principal(args) { escribir_num(matar(byte(args, 0) - 48)); escribir(" "); escribir_num(ser_usuario(0)); escribir(" "); escribir_num(usuario()); escribir("\\n"); }';

async function machine(options = {}) {
  const m = await boot({ pampa: { mata: MATA }, ...options });
  m.settle = () => { while (!m.cpu.diskSettled) m.cpu.run(97); };
  m.file = (name) => { m.settle(); return text(pfs.read(m.disk, name)); };
  m.owner = (name) => { m.settle(); return pfs.ownerOf(m.disk, name); };
  m.names = (dir) => { m.settle(); return pfs.list(m.disk, dir).map((f) => (f.dir ? `${f.name}/` : f.name)).sort(); };
  m.own = (dir) => m.names(dir).filter((n) => dir || !Object.hasOwn(m.system.programs, n));
  m.sh = (line, prompt = 'pampa> ') => {
    m.mark = m.out.length;
    for (const ch of line + '\n') m.cpu.pushKey(ch.charCodeAt(0));
    return m.until((s) => s.endsWith(prompt), LONG).slice(line.length + 1).slice(0, -prompt.length);
  };
  m.run = (line) => m.sh(line);
  m.flags = (name) => {
    m.settle();
    for (let i = 0; i < pfs.layout(m.disk).entries; i++) {
      const at = DIR_AT + i * 32;
      if (m.disk[at + 28] === 1 && text(m.disk.subarray(at, at + name.length + 1)) === `${name}\0`) return m.disk[at + 31];
    }
    throw new Error(name);
  };
  return m;
}

// Una maquina con ana (1) y beto (2), y cosas de ana: un archivo y una carpeta con otro adentro.
async function withUsers(options) {
  const m = await machine(options);
  for (const c of ['usuario ana', 'usuario beto', 'como ana escribir nota hola', 'como ana mkdir cosas', 'como ana escribir cosas/x adentro']) assert.equal(m.run(c), '', c);
  return m;
}

// Lo que se ve del disco, para comprobar que una orden rechazada no cambio nada.
const state = (m) => JSON.stringify([m.own(), m.own('cosas'), m.file('nota'), m.file('cosas/x'), m.flags('nota'), m.flags('cosas'), m.flags('x')]);

test('usuario crea usuarios, quien dice cual sos y como corre una orden con otro', async () => {
  const m = await machine();
  assert.equal(m.run('quien'), 'sistema\n');
  assert.equal(m.run('usuario'), '0 sistema\n');
  assert.equal(m.run('como ana quien'), 'como: no existe ese usuario (se crean con: usuario NOMBRE)\n');
  assert.equal(m.run('usuario ana'), '');
  assert.equal(m.run('usuario beto'), '');
  assert.equal(m.file('usuarios'), '1 ana\n2 beto\n');
  assert.deepEqual(m.owner('usuarios'), { user: 0, mode: 'comun' });
  assert.equal(m.run('usuario'), '0 sistema\n1 ana\n2 beto\n');
  assert.equal(m.run('como ana quien'), 'ana\n');
  assert.equal(m.run('como beto quien'), 'beto\n');
  assert.equal(m.run('como 2 quien'), 'beto\n');
  assert.equal(m.run('como 5 quien'), 'usuario 5\n');
  assert.equal(m.run('como sistema quien'), 'sistema\n');
  assert.equal(m.run('quien'), 'sistema\n'); // el cambio fue de como, no de la shell
  assert.equal(m.run('usuario ana'), 'usuario: ya existe\n');
  assert.equal(m.run('usuario sistema'), 'usuario: ya existe\n');
  assert.match(m.run('usuario Ana'), /^usuario: el nombre va en minusculas/);
  assert.match(m.run('usuario 9a'), /^usuario: el nombre va en minusculas/);
  assert.match(m.run('usuario abcdefghijklmnop'), /^usuario: el nombre va en minusculas/);
  assert.equal(m.run('como'), 'uso: como USUARIO [ORDEN]\n');
  assert.equal(m.run('como ana noexiste'), 'como: no existe ese programa\n');
  for (const n of ['c', 'd', 'e', 'f', 'g']) assert.equal(m.run(`usuario ${n}`), '');
  assert.equal(m.run('usuario h'), 'usuario: no hay lugar para mas (son siete)\n');
  assert.equal(m.run('como g quien'), 'g\n');
  assert.equal(m.file('usuarios'), '1 ana\n2 beto\n3 c\n4 d\n5 e\n6 f\n7 g\n');
});

test('solo el sistema cambia de usuario, crea usuarios o cambia duenos, y no hay vuelta', async () => {
  const m = await withUsers();
  assert.equal(m.run('como ana como beto quien'), 'como: ese usuario no tiene clave: solo el sistema pasa a serlo\n');
  assert.equal(m.run('como ana como sistema quien'), 'como: ese usuario no tiene clave: solo el sistema pasa a serlo\n');
  assert.equal(m.run('como ana como ana quien'), 'como: ese usuario no tiene clave: solo el sistema pasa a serlo\n');
  assert.equal(m.run('como ana usuario carla'), 'usuario: solo el sistema crea usuarios\n');
  assert.equal(m.run('como ana mata 9'), '-1 -1 1\n'); // ser_usuario(0) falla y sigue siendo ana
  assert.equal(m.run('como ana dueno nota beto'), 'dueno: no se pudo (no existe, o no sos el sistema)\n');
  assert.equal(m.run('como beto dueno nota beto'), 'dueno: no se pudo (no existe, o no sos el sistema)\n');
  // ni el archivo de los nombres: es del sistema
  assert.equal(m.run('como ana escribir usuarios 1 beto'), 'no se pudo crear el archivo\n');
  assert.notEqual(m.run('como ana rm usuarios'), '');
  assert.equal(m.file('usuarios'), '1 ana\n2 beto\n');
  assert.deepEqual(m.owner('nota'), { user: 1, mode: 'comun' });
});

test('lo que alguien crea es suyo, y ls y dueno lo dicen; lo del sistema se ve como siempre', async () => {
  const m = await withUsers();
  assert.deepEqual(m.owner('nota'), { user: 1, mode: 'comun' });
  assert.deepEqual(m.owner('cosas'), { user: 1, mode: 'comun' });
  assert.deepEqual(m.owner('cosas/x'), { user: 1, mode: 'comun' });
  assert.equal(m.flags('nota'), 2);
  assert.equal(m.run('como beto escribir deb soy beto'), '');
  assert.equal(m.run('escribir desis soy el sistema'), '');
  const ls = m.run('ls');
  assert.match(ls, /^nota {16}5 bytes, de ana$/m);
  assert.match(ls, /^cosas\/ {14}carpeta, de ana$/m);
  assert.match(ls, /^deb {17}9 bytes, de beto$/m);
  assert.match(ls, /^desis {15}15 bytes$/m);
  assert.match(ls, /^hola +\d+ bytes$/m);
  assert.match(ls, /^usuarios {12}13 bytes$/m);
  assert.equal(m.run('ls cosas'), 'x                   8 bytes, de ana\n');
  assert.equal(m.run('dueno nota'), 'nota: de ana\n');
  assert.equal(m.run('dueno hola'), 'hola: de sistema\n');
  assert.equal(m.run('dueno cosas/x'), 'cosas/x: de ana\n');
  assert.equal(m.run('dueno nada'), 'dueno: no existe\n');
  assert.equal(m.run('permiso nota'), 'nota: de ana\n');
  // un usuario sin nombre se muestra por el numero
  assert.equal(m.run('como 5 escribir decinco x'), '');
  assert.match(m.run('ls'), /^decinco {13}2 bytes, de usuario 5$/m);
  assert.deepEqual(pfs.list(m.disk).find((f) => f.name === 'nota'), { name: 'nota', size: 5, user: 1 });
});

test('un archivo comun de otro se lee, pero no se cambia, no se borra ni se le toca nada', async () => {
  const m = await withUsers();
  assert.equal(m.run('como beto cat nota'), 'hola\n');
  assert.equal(m.run('como beto cp nota copia'), '');
  assert.deepEqual(m.owner('copia'), { user: 2, mode: 'comun' }); // la copia es de quien la hace
  assert.equal(m.run('como beto rm copia'), '');
  assert.equal(m.run('como beto escribir otro x'), '');
  const before = state(m);
  for (const cmd of [
    'escribir nota x', 'parche nota 0 X', 'cortar nota 1', 'rm nota', 'rm -r nota', 'mv nota otra', 'mv otro nota', 'cp otro nota',
    'proteger nota', 'ln nota n2', 'permiso nota compartido', 'permiso nota privado', 'dueno nota beto',
    'escribir cosas/y z', 'mkdir cosas/d', 'ln otro cosas/o', 'mv otro cosas/o', 'cp otro cosas/o', 'rm cosas/x', 'mv cosas/x cosas/z', 'parche cosas/x 0 X',
    'rm cosas', 'rm -r cosas', 'mv cosas otras', 'permiso cosas compartido',
  ]) {
    assert.notEqual(m.run(`como beto ${cmd}`), '', cmd);
    assert.equal(state(m), before, cmd);
  }
  assert.equal(m.file('otro'), 'x\n');
  // la duena si, y el sistema tambien
  assert.equal(m.run('como ana parche nota 0 H'), '');
  assert.equal(m.run('parche nota 1 O'), '');
  assert.equal(m.file('nota'), 'HOla\n');
  assert.equal(m.run('como ana ln nota alias'), '');
  assert.equal(m.run('como ana mv nota carta'), '');
  assert.equal(m.run('como ana escribir cosas/y z'), '');
  assert.equal(m.run('como ana rm -r cosas'), '');
  assert.equal(m.run('como ana rm carta'), '');
  assert.equal(m.file('alias'), 'HOla\n');
  assert.deepEqual(m.owner('alias'), { user: 1, mode: 'comun' }); // el nombre que queda hereda la duena
  assert.equal(m.run('rm alias'), '');
  assert.deepEqual(m.own(), ['otro', 'usuarios']);
});

test('privado: los demas no lo leen, no lo copian ni lo corren, y a una carpeta privada no entran', async () => {
  const m = await withUsers();
  assert.equal(m.run('como ana permiso nota privado'), '');
  assert.deepEqual(m.owner('nota'), { user: 1, mode: 'privado' });
  assert.equal(m.flags('nota'), 2 | 16);
  assert.match(m.run('ls'), /^nota {16}5 bytes, de ana, privado$/m);
  assert.equal(m.run('dueno nota'), 'nota: de ana, privado\n');
  assert.equal(m.run('como beto cat nota'), 'no existe ese archivo\n');
  assert.equal(m.run('como beto cp nota copia'), 'no existe el archivo de origen\n');
  assert.notEqual(m.run('como beto wc nota'), m.run('como ana wc nota'));
  assert.notEqual(m.run('como beto parche nota 0 X'), '');
  assert.notEqual(m.run('como beto rm nota'), '');
  assert.equal(m.run('como ana cat nota'), 'hola\n');
  assert.equal(m.run('cat nota'), 'hola\n');
  assert.equal(m.run('como ana ln nota alias'), ''); // por otro nombre tampoco
  assert.equal(m.run('como beto cat alias'), 'no existe ese archivo\n');
  // un programa privado
  assert.equal(m.run('como ana cp hola mio'), '');
  assert.match(m.run('como beto mio'), /^Hola desde/);
  assert.equal(m.run('como ana permiso mio privado'), '');
  assert.equal(m.run('como beto mio'), 'como: no existe ese programa\n');
  assert.match(m.run('como ana mio'), /^Hola desde/);
  assert.match(m.run('mio'), /^Hola desde/);
  // una carpeta privada: ni entrar, ni pasar por ella
  assert.equal(m.run('como beto cat cosas/x'), 'adentro\n');
  assert.equal(m.run('como ana permiso cosas privado'), '');
  assert.equal(m.run('como beto cat cosas/x'), 'no existe ese archivo\n');
  assert.equal(m.run('como beto ls cosas'), 'no existe esa carpeta\n');
  assert.notEqual(m.run('como beto escribir cosas/y z'), '');
  assert.notEqual(m.run('como beto rm -r cosas'), '');
  assert.equal(m.run('como ana ls cosas'), 'x                   8 bytes, de ana\n');
  assert.equal(m.run('ls cosas'), 'x                   8 bytes, de ana\n');
  assert.deepEqual(m.own('cosas'), ['x']);
  // y vuelve a comun
  assert.equal(m.run('como ana permiso cosas comun'), '');
  assert.equal(m.run('como beto cat cosas/x'), 'adentro\n');
  assert.equal(m.flags('cosas'), 2);
  assert.equal(m.run('permiso nota comun'), ''); // el sistema tambien lo cambia
  assert.equal(m.run('como beto cat nota'), 'hola\n');
  assert.equal(m.run('permiso nota raro'), 'uso: permiso ARCHIVO [comun|privado|compartido|grupo|prestado|propio]\n');
});

test('compartido: los demas tambien lo cambian, y en una carpeta compartida crean y borran', async () => {
  const m = await withUsers();
  assert.equal(m.run('como ana permiso nota compartido'), '');
  assert.match(m.run('ls'), /^nota {16}5 bytes, de ana, compartido$/m);
  assert.equal(m.run('como beto parche nota 0 H'), '');
  assert.equal(m.file('nota'), 'Hola\n');
  assert.deepEqual(m.owner('nota'), { user: 1, mode: 'compartido' }); // sigue siendo de ana
  assert.notEqual(m.run('como beto permiso nota privado'), ''); // el permiso lo cambia la duena
  assert.equal(m.run('como beto proteger nota'), '');
  assert.equal(m.flags('nota'), 2 | 32 | 1);
  assert.equal(m.run('como beto proteger -n nota'), '');
  assert.equal(m.flags('nota'), 2 | 32);
  assert.equal(m.run('como beto rm nota'), '');

  assert.equal(m.run('como ana permiso cosas compartido'), '');
  assert.equal(m.run('como beto escribir cosas/deb soy beto'), '');
  assert.equal(m.run('como beto mkdir cosas/sub'), '');
  assert.deepEqual(m.owner('cosas/deb'), { user: 2, mode: 'comun' });
  assert.notEqual(m.run('como beto parche cosas/x 0 X'), ''); // lo de adentro sigue siendo de cada uno
  assert.equal(m.file('cosas/x'), 'adentro\n');
  assert.notEqual(m.run('como ana parche cosas/deb 0 X'), '');
  // borrar la carpeta entera: beto no puede, porque adentro hay algo de ana
  assert.notEqual(m.run('como beto rm -r cosas'), '');
  assert.deepEqual(m.own('cosas'), ['deb', 'sub/', 'x']);
  // la duena de la carpeta saca lo que haya adentro, sea de quien sea
  assert.equal(m.run('como ana rm cosas/deb'), '');
  assert.equal(m.run('como beto escribir cosas/sub/hondo z'), '');
  assert.equal(m.run('como ana rm -r cosas'), '');
  assert.deepEqual(m.own(), ['usuarios']);
});

test('el sistema le da un archivo a otro, y la marca de solo lectura es aparte del dueno', async () => {
  const m = await withUsers();
  assert.equal(m.run('dueno nota beto'), '');
  assert.deepEqual(m.owner('nota'), { user: 2, mode: 'comun' });
  assert.equal(m.run('dueno nota'), 'nota: de beto\n');
  assert.notEqual(m.run('como ana parche nota 0 X'), '');
  assert.equal(m.run('como beto parche nota 0 H'), '');
  assert.equal(m.run('dueno nota nadie'), 'dueno: no existe ese usuario\n');
  assert.equal(m.run('dueno nada ana'), 'dueno: no se pudo (no existe, o no sos el sistema)\n');
  assert.equal(m.run('dueno cosas beto'), '');
  assert.equal(m.run('como beto escribir cosas/y z'), '');
  assert.notEqual(m.run('como ana escribir cosas/w z'), '');
  assert.equal(m.run('dueno nota sistema'), '');
  assert.equal(m.flags('nota'), 0);

  // solo lectura: frena tambien a la duena y al sistema, y no toca el dueno
  assert.equal(m.run('dueno nota ana'), '');
  assert.equal(m.run('como ana permiso nota compartido'), '');
  assert.equal(m.run('como ana proteger nota'), '');
  assert.equal(m.flags('nota'), 2 | 32 | 1);
  assert.match(m.run('ls'), /^nota {16}5 bytes, solo lectura, de ana, compartido$/m);
  assert.notEqual(m.run('como ana parche nota 0 X'), '');
  assert.notEqual(m.run('parche nota 0 X'), '');
  assert.notEqual(m.run('rm nota'), '');
  assert.equal(m.run('dueno nota beto'), ''); // el dueno se cambia igual
  assert.equal(m.flags('nota'), 4 | 32 | 1);
  assert.equal(m.run('proteger -n nota'), '');
  assert.equal(m.flags('nota'), 4 | 32);
  assert.equal(m.file('nota'), 'Hola\n');
});

test('cada uno termina sus procesos y no los de otro; el sistema, los de cualquiera', async () => {
  const m = await withUsers();
  assert.equal(m.run('bg como ana bucle'), '[pid 2] en segundo plano\n');
  m.cpu.run(5_000_000); // como tarda en lanzar a bucle
  assert.match(m.run('ps'), /^ {2}3 +\S+ +bucle$/m);
  assert.equal(m.run('como beto mata 3'), '-1 -1 2\n');
  assert.equal(m.run('como beto mata 2'), '-1 -1 2\n');
  assert.match(m.run('ps'), /^ {2}3 +\S+ +bucle$/m);
  assert.equal(m.run('como ana mata 3'), '0 -1 1\n');
  assert.doesNotMatch(m.run('ps'), /bucle/);
  assert.equal(m.run('bg como beto bucle'), '[pid 2] en segundo plano\n');
  m.cpu.run(5_000_000);
  assert.equal(m.run('matar 3'), '');
  assert.doesNotMatch(m.run('ps'), /bucle/);
});

test('como sin orden abre una shell de ese usuario, y salir vuelve a la primera', async () => {
  const m = await withUsers();
  assert.equal(m.sh('como ana', 'ana> '), '');
  assert.equal(m.sh('quien', 'ana> '), 'ana\n');
  assert.equal(m.sh('escribir mia de ana', 'ana> '), '');
  assert.equal(m.sh('como beto quien', 'ana> '), 'como: ese usuario no tiene clave: solo el sistema pasa a serlo\n');
  assert.equal(m.sh('usuario carla', 'ana> '), 'usuario: solo el sistema crea usuarios\n');
  assert.equal(m.sh('hola > salida', 'ana> '), ''); // lo que redirige la shell de ana tambien es de ana
  assert.equal(m.sh('cd cosas', '/cosas ana> '), '');
  assert.equal(m.sh('ls', '/cosas ana> '), 'x                   8 bytes, de ana\n');
  assert.equal(m.sh('cd', 'ana> '), '');
  assert.equal(m.sh('salir'), '');
  assert.equal(m.run('quien'), 'sistema\n');
  assert.deepEqual(m.owner('mia'), { user: 1, mode: 'comun' });
  assert.deepEqual(m.owner('salida'), { user: 1, mode: 'comun' });
  assert.equal(m.run('salir'), 'salir: esta es la primera shell, no hay adonde volver\n');
  assert.doesNotMatch(m.run('ps'), /como|sh\n.*sh\n/s);
  // un usuario sin nombre
  assert.equal(m.sh('como 5', 'usuario 5> '), '');
  assert.equal(m.sh('quien', 'usuario 5> '), 'usuario 5\n');
  assert.equal(m.sh('salir'), '');
});

test('un archivo de nombres que no es del sistema no vale', async () => {
  const m = await machine();
  assert.equal(m.run('como 3 escribir usuarios 1 trucho'), '');
  assert.deepEqual(m.owner('usuarios'), { user: 3, mode: 'comun' });
  assert.equal(m.run('como trucho quien'), 'como: no existe ese usuario (se crean con: usuario NOMBRE)\n');
  assert.equal(m.run('como 1 quien'), 'usuario 1\n');
  assert.equal(m.run('como 1 escribir deuno x'), '');
  assert.match(m.run('ls'), /^deuno {15}2 bytes, de usuario 1$/m);
  assert.equal(m.run('usuario'), '0 sistema\n');
  assert.match(m.run('usuario ana'), /^usuario: el archivo \/usuarios no es del sistema/);
  assert.equal(m.file('usuarios'), '1 trucho\n');
  assert.equal(m.run('rm usuarios'), '');
  assert.equal(m.run('usuario ana'), '');
  assert.equal(m.run('como ana quien'), 'ana\n');
});

test('en una carpeta privada de otro tampoco se trabaja estando ya adentro', async () => {
  const m = await withUsers();
  assert.equal(m.run('como ana permiso cosas privado'), '');
  assert.equal(m.sh('cd cosas', '/cosas pampa> '), '');
  const inside = (line) => m.sh(line, '/cosas pampa> ');
  assert.equal(inside('cat x'), 'adentro\n');
  assert.equal(inside('como beto cat x'), 'no existe ese archivo\n');
  assert.equal(inside('como beto ls'), '');
  assert.notEqual(inside('como beto escribir y z'), '');
  assert.notEqual(inside('como beto rm x'), '');
  assert.equal(inside('como beto cat /nota'), 'hola\n'); // una ruta desde la raiz si
  assert.equal(inside('como ana cat x'), 'adentro\n');
  assert.equal(inside('como ana ls'), 'x                   8 bytes, de ana\n');
  // una shell de beto abierta ahi adentro no ve nada, y puede irse
  assert.equal(m.sh('como beto', '/cosas beto> '), '');
  assert.equal(m.sh('ls', '/cosas beto> '), '');
  assert.equal(m.sh('cat x', '/cosas beto> '), 'no existe ese archivo\n');
  assert.equal(m.sh('cd /', 'beto> '), '');
  assert.equal(m.sh('cd cosas', 'beto> '), 'no existe esa carpeta\n');
  assert.equal(m.sh('salir', '/cosas pampa> '), '');
  assert.equal(m.sh('cd', 'pampa> '), '');
  assert.deepEqual(m.own('cosas'), ['x']);
});

test('guardar armando un archivo aparte y renombrandolo conserva el dueno y el permiso', async () => {
  const m = await withUsers();
  assert.equal(m.run('como ana permiso nota privado'), '');
  assert.equal(m.run('como ana escribir nota.tmp nuevo'), '');
  assert.equal(m.run('como ana mv nota.tmp nota'), '');
  assert.equal(m.file('nota'), 'nuevo\n');
  assert.deepEqual(m.owner('nota'), { user: 1, mode: 'privado' });
  assert.equal(m.run('como beto cat nota'), 'no existe ese archivo\n');
  // sobre uno compartido, el que lo reemplaza no se lo queda
  assert.equal(m.run('como ana permiso nota compartido'), '');
  assert.equal(m.run('como beto escribir t de beto'), '');
  assert.equal(m.run('como beto mv t nota'), '');
  assert.equal(m.file('nota'), 'de beto\n');
  assert.deepEqual(m.owner('nota'), { user: 1, mode: 'compartido' });
  assert.deepEqual(m.own(), ['cosas/', 'nota', 'usuarios']);
  // y escribirlo desde cero o agregarle tampoco le cambia el dueno
  assert.equal(m.run('como beto escribir nota otra vez'), '');
  assert.deepEqual(m.owner('nota'), { user: 1, mode: 'compartido' });
  assert.equal(m.run('escribir nota del sistema'), '');
  assert.equal(m.run('hola >> nota'), '');
  assert.deepEqual(m.owner('nota'), { user: 1, mode: 'compartido' });
  assert.match(m.file('nota'), /^del sistema\nHola desde/);
  // un nombre nuevo (sin reemplazar nada) es de quien lo mueve... sigue siendo suyo
  assert.equal(m.run('como beto escribir t x'), '');
  assert.equal(m.run('como beto mv t u'), '');
  assert.deepEqual(m.owner('u'), { user: 2, mode: 'comun' });
});

test('una carpeta vacia de otro no se borra, y un disco danado no confunde a los permisos', async () => {
  const m = await withUsers();
  assert.equal(m.run('como ana mkdir vacia'), '');
  assert.notEqual(m.run('como beto rm vacia'), '');
  assert.notEqual(m.run('como beto rm -r vacia'), '');
  assert.notEqual(m.run('como beto mv vacia mia'), '');
  assert.deepEqual(m.own(), ['cosas/', 'nota', 'usuarios', 'vacia/']);
  assert.equal(m.run('como ana rm vacia'), '');
  m.settle();
  // la carpeta de cosas/x pasa a ser un numero que no existe
  const d = m.disk.slice();
  for (let i = 0; i < pfs.layout(d).entries; i++) {
    const at = DIR_AT + i * 32;
    if (d[at + 28] === 1 && d[at] === 'x'.charCodeAt(0) && d[at + 1] === 0) d[at + 30] = 200;
  }
  const bad = await machine({ disk: d });
  assert.notEqual(bad.run('como beto rm cosas/x'), '');
  assert.notEqual(bad.run('como beto rm -r cosas'), '');
  assert.equal(bad.run('como beto cat nota'), 'hola\n');
  assert.equal(bad.run('quien'), 'sistema\n');
});

test('lo que se escribe desde afuera de la maquina conserva el dueno, y setOwner arma discos', async () => {
  const m = await withUsers();
  assert.equal(m.run('como ana permiso nota privado'), '');
  m.settle();
  const d = m.disk.slice();
  pfs.write(d, 'nota', bytes('desde afuera'));
  assert.deepEqual(pfs.ownerOf(d, 'nota'), { user: 1, mode: 'privado' });
  pfs.write(d, 'nueva', bytes('x'));
  assert.deepEqual(pfs.ownerOf(d, 'nueva'), { user: 0, mode: 'comun' });
  assert.equal(pfs.setOwner(d, 'nueva', 2), true);
  assert.equal(pfs.setOwner(d, 'nueva', 8), false);
  assert.equal(pfs.setOwner(d, 'nada', 2), false);
  assert.equal(pfs.ownerOf(d, 'nada'), null);
  assert.equal(pfs.protect(d, 'nueva', true), true);
  assert.deepEqual(pfs.ownerOf(d, 'nueva'), { user: 2, mode: 'comun' });
  assert.equal(pfs.isLocked(d, 'nueva'), true);
  assert.equal(pfs.protect(d, 'nueva', false), true);
  assert.deepEqual(pfs.ownerOf(d, 'nueva'), { user: 2, mode: 'comun' });
  const again = await machine({ disk: d });
  assert.equal(again.run('como beto cat nota'), 'no existe ese archivo\n');
  assert.equal(again.run('como ana cat nota'), 'desde afuera');
  assert.equal(again.run('como beto parche nueva 0 y'), '');
  assert.notEqual(again.run('como ana parche nueva 0 z'), '');
});

test('en los formatos 1 y 2 del disco tambien hay duenos, y la conversion los conserva', async () => {
  for (const version of [1, 2]) {
    const m = await withUsers({ disk: pfs.format(PFS.MAX_SECTORS, version) });
    assert.equal(pfs.layout(m.disk).version, version);
    assert.equal(m.run('como ana permiso nota privado'), '');
    assert.equal(m.run('como beto cat nota'), 'no existe ese archivo\n');
    assert.notEqual(m.run('como beto escribir cosas/y z'), '');
    assert.equal(m.run('como ana proteger cosas/x'), '');
    m.settle();
    const up = pfs.upgrade(m.disk);
    assert.equal(pfs.layout(up).version, PFS.VERSION);
    assert.deepEqual(pfs.ownerOf(up, 'nota'), { user: 1, mode: 'privado' });
    assert.deepEqual(pfs.ownerOf(up, 'cosas'), { user: 1, mode: 'comun' });
    assert.equal(pfs.isLocked(up, 'cosas/x'), true);
    const n = await machine({ disk: up });
    assert.equal(n.run('como beto cat nota'), 'no existe ese archivo\n');
    assert.equal(n.run('como ana cat nota'), 'hola\n');
    assert.match(n.run('ls cosas'), /^x {19}8 bytes, solo lectura, de ana/);
  }
});
