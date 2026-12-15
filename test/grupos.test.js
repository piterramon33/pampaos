// Grupos: cada usuario esta en un grupo o en ninguno (SYS_GROUP, en el
// superbloque), y un archivo puede ser del grupo de su dueno (SYS_CHMOD en 3):
// lo leen y lo cambian los de ese grupo, y nadie mas.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as pfs from '../src/pfs.js';
import { boot } from './helpers.js';

const { PFS } = pfs;
const LONG = 900_000_000;
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const text = (data) => data && String.fromCharCode(...data);
const DIR_AT = PFS.DIR_START * 512;

// pone U G: muestra grupo(U, G) (G puede ser -, que es -1) y despues grupo(U, -1).
const PONE = 'func principal(args) { var g = byte(args, 2) - 48; si (byte(args, 2) == 45) { g = 0 - 1; } escribir_num(grupo(byte(args, 0) - 48, g)); escribir(" "); escribir_num(grupo(byte(args, 0) - 48, 0 - 1)); escribir("\\n"); }';
// modo RUTA N: muestra permiso(RUTA, N) y dueno_de(RUTA).
const MODO = 'func principal(args) { var i = 0; mientras (byte(args, i) != 32) { i = i + 1; } ponerbyte(args, i, 0); escribir_num(permiso(args, byte(args, i + 1) - 48)); escribir(" "); escribir_num(dueno_de(args)); escribir("\\n"); }';
const SOY = 'func principal(args) { var fd = abrir(args, 0); escribir_num(usuario()); escribir(" "); escribir_num(fd); escribir("\\n"); }';

async function machine(options = {}) {
  const m = await boot({ pampa: { pone: PONE, modo: MODO, soy: SOY }, ...options });
  m.settle = () => { while (!m.cpu.diskSettled) m.cpu.run(97); };
  m.file = (name) => { m.settle(); return text(pfs.read(m.disk, name)); };
  m.owner = (name) => { m.settle(); return pfs.ownerOf(m.disk, name); };
  m.group = (user) => { m.settle(); return pfs.groupOf(m.disk, user); };
  m.names = (dir) => { m.settle(); return pfs.list(m.disk, dir).map((f) => (f.dir ? `${f.name}/` : f.name)).sort(); };
  m.own = (dir) => m.names(dir).filter((n) => dir || !Object.hasOwn(m.system.programs, n));
  m.flags = (name) => {
    m.settle();
    for (let i = 0; i < pfs.layout(m.disk).entries; i++) {
      const at = DIR_AT + i * 32;
      if (m.disk[at + 28] === 1 && text(m.disk.subarray(at, at + name.length + 1)) === `${name}\0`) return m.disk[at + 31];
    }
    throw new Error(name);
  };
  m.sh = (line, prompt = 'pampa> ') => {
    m.mark = m.out.length;
    for (const ch of line + '\n') m.cpu.pushKey(ch.charCodeAt(0));
    return m.until((s) => s.endsWith(prompt), LONG).slice(line.length + 1).slice(0, -prompt.length);
  };
  m.run = (line) => m.sh(line);
  m.ok = (...lines) => { for (const l of lines) assert.equal(m.run(l), '', l); };
  return m;
}

// ana (1) y beto (2) en ventas, carla (3) en taller, dora (4) sin grupo.
// De ana: un archivo y una carpeta con otro adentro, los dos del grupo.
async function team(options) {
  const m = await machine(options);
  m.ok('usuario ana', 'usuario beto', 'usuario carla', 'usuario dora', 'grupo ana ventas', 'grupo beto ventas', 'grupo carla taller',
    'como ana escribir informe datos', 'como ana mkdir sala', 'como ana escribir sala/x adentro', 'como ana permiso informe grupo', 'como ana permiso sala grupo');
  return m;
}

const state = (m) => JSON.stringify([m.own(), m.own('sala'), m.file('informe'), m.file('sala/x'), m.flags('informe'), m.flags('sala'), m.flags('x')]);

test('grupo pone a cada usuario en un grupo, lo muestra, y solo el sistema los arma', async () => {
  const m = await machine();
  m.ok('usuario ana', 'usuario beto', 'usuario carla');
  assert.equal(m.run('grupo'), 'ana: ninguno\nbeto: ninguno\ncarla: ninguno\n');
  m.ok('grupo ana ventas', 'grupo beto ventas', 'grupo carla taller');
  assert.equal(m.run('grupo'), 'ana: ventas\nbeto: ventas\ncarla: taller\n');
  assert.equal(m.run('grupo beto'), 'beto: ventas\n');
  assert.equal(m.file('grupos'), '1 ventas\n2 taller\n');
  assert.deepEqual(m.owner('grupos'), { user: 0, mode: 'comun' });
  assert.deepEqual([1, 2, 3, 4].map(m.group), [1, 1, 2, 0]);
  assert.equal(m.disk[16], 0); // el sistema no tiene grupo
  // lo que no se puede
  assert.equal(m.run('como ana grupo ana taller'), 'grupo: solo el sistema arma los grupos\n');
  assert.equal(m.run('como ana grupo carla ninguno'), 'grupo: solo el sistema arma los grupos\n');
  assert.equal(m.run('como ana pone 1 2'), '-1 1\n'); // la llamada misma, no solo el programa
  assert.equal(m.run('como ana pone 3 0'), '-1 2\n');
  assert.equal(m.run('como ana grupo beto'), 'beto: ventas\n'); // preguntar si
  assert.equal(m.run('grupo nadie ventas'), 'grupo: no existe ese usuario (el sistema no tiene grupo)\n');
  assert.equal(m.run('grupo sistema ventas'), 'grupo: no existe ese usuario (el sistema no tiene grupo)\n');
  assert.match(m.run('grupo ana Ventas'), /^grupo: el nombre va en minusculas/);
  for (const [args, out] of [['0 1', '-1 0\n'], ['8 1', '-1 -1\n'], ['1 8', '-1 1\n'], ['1 -', '1 1\n'], ['5 3', '3 3\n'], ['5 0', '0 0\n']]) assert.equal(m.run(`pone ${args}`), out, args);
  assert.deepEqual([1, 2, 3], [1, 2, 3].map((u) => [1, 1, 2][u - 1] === m.group(u) ? u : 0));
  // sacar y cambiar
  m.ok('grupo beto ninguno', 'grupo carla ventas');
  assert.equal(m.run('grupo'), 'ana: ventas\nbeto: ninguno\ncarla: ventas\n');
  assert.equal(m.file('grupos'), '1 ventas\n2 taller\n');
  // siete grupos, no mas
  for (const g of ['c', 'd', 'e', 'f', 'g']) m.ok(`grupo beto ${g}`);
  assert.equal(m.run('grupo beto h'), 'grupo: no hay lugar para mas grupos (son siete)\n');
  assert.equal(m.run('grupo beto'), 'beto: g\n');
  // queda en el disco: sigue despues de reiniciar
  m.settle();
  const again = await machine({ disk: m.disk.slice() });
  assert.equal(again.run('grupo'), 'ana: ventas\nbeto: g\ncarla: ventas\n');
});

test('un archivo del grupo: lo leen y lo cambian los companeros del dueno, y nadie mas', async () => {
  const m = await team();
  assert.deepEqual(m.owner('informe'), { user: 1, mode: 'grupo' });
  assert.equal(m.flags('informe'), 2 | 16 | 128);
  assert.match(m.run('ls'), /^informe {13}6 bytes, de ana, del grupo$/m);
  assert.match(m.run('ls'), /^sala\/ {15}carpeta, de ana, del grupo$/m);
  assert.equal(m.run('dueno informe'), 'informe: de ana, del grupo\n');
  assert.equal(m.run('modo informe /'), '3 73\n'); // preguntar: 3, y dueno_de = 1 + 8 + 64
  assert.deepEqual(pfs.list(m.disk).find((f) => f.name === 'informe'), { name: 'informe', size: 6, user: 1, group: true });
  // carla (otro grupo) y dora (sin grupo): nada
  const before = state(m);
  for (const who of ['carla', 'dora']) {
    for (const cmd of ['cat informe', 'cp informe copia', 'escribir informe x', 'parche informe 0 X', 'cortar informe 1', 'rm informe', 'mv informe otro', 'proteger informe',
      'ln informe n2', 'permiso informe comun', 'ls sala', 'cat sala/x', 'escribir sala/y z', 'mkdir sala/d', 'rm sala/x', 'rm -r sala', 'mv sala otra']) {
      const out = m.run(`como ${who} ${cmd}`);
      assert.notEqual(out, '', `${who} ${cmd}`);
      assert.doesNotMatch(out, /^(datos|adentro)$/m, `${who} ${cmd}`);
      assert.equal(state(m), before, `${who} ${cmd}`);
    }
  }
  assert.equal(m.run('como dora soy informe'), '4 -1\n');
  // beto (el mismo grupo): lee, cambia, crea y borra adentro; el permiso no lo cambia
  assert.equal(m.run('como beto cat informe'), 'datos\n');
  m.ok('como beto parche informe 0 D', 'como beto escribir sala/deb soy beto', 'como beto mkdir sala/sub');
  assert.notEqual(m.run('como beto parche sala/x 0 A'), ''); // lo de adentro es de cada uno: x es de ana y comun
  assert.notEqual(m.run('como beto rm sala/x'), '');
  assert.equal(m.run('como beto ls sala').split('\n').length, 4);
  assert.equal(m.file('informe'), 'Datos\n');
  assert.equal(m.file('sala/x'), 'adentro\n');
  assert.deepEqual(m.owner('sala/deb'), { user: 2, mode: 'comun' }); // lo que crea es suyo y nace comun
  for (const c of ['permiso informe comun', 'permiso informe privado', 'permiso sala compartido', 'dueno informe beto']) assert.notEqual(m.run(`como beto ${c}`), '', c);
  assert.deepEqual(m.owner('informe'), { user: 1, mode: 'grupo' });
  m.ok('como beto proteger informe', 'como beto proteger -n informe', 'como beto rm sala/deb', 'como beto rm informe');
  assert.deepEqual(m.own(), ['grupos', 'sala/', 'usuarios']);
  // el sistema, como siempre
  m.ok('escribir sala/s x', 'rm -r sala');
});

test('el grupo se mira cada vez: sacar a alguien lo deja afuera enseguida, y sin grupo nadie es companero', async () => {
  const m = await team();
  assert.equal(m.run('como beto cat informe'), 'datos\n');
  m.ok('grupo beto ninguno');
  assert.equal(m.run('como beto cat informe'), 'no existe ese archivo\n');
  m.ok('grupo beto taller');
  assert.equal(m.run('como beto cat informe'), 'no existe ese archivo\n');
  m.ok('grupo carla ventas');
  assert.equal(m.run('como carla cat informe'), 'datos\n');
  // la duena sin grupo: el archivo del grupo es privado para todos
  m.ok('grupo ana ninguno');
  assert.equal(m.run('como carla cat informe'), 'no existe ese archivo\n');
  assert.equal(m.run('como dora cat informe'), 'no existe ese archivo\n'); // dos sin grupo no son companeros
  assert.equal(m.run('como ana cat informe'), 'datos\n');
  // parado adentro de la carpeta del grupo cuando lo sacan
  m.ok('grupo ana ventas', 'grupo beto ventas');
  assert.equal(m.sh('como beto', 'beto> '), '');
  assert.equal(m.sh('cd sala', '/sala beto> '), '');
  assert.equal(m.sh('cat x', '/sala beto> '), 'adentro\n');
  assert.equal(m.sh('cd', 'beto> '), '');
  assert.equal(m.sh('salir'), '');
  assert.equal(m.sh('cd sala', '/sala pampa> '), '');
  assert.equal(m.sh('como carla cat x', '/sala pampa> '), 'adentro\n');
  assert.equal(m.sh('como dora cat x', '/sala pampa> '), 'no existe ese archivo\n');
  assert.equal(m.sh('como dora ls', '/sala pampa> '), '');
  m.sh('cd');
});

test('comun, privado y compartido sacan la marca de grupo; guardar por renombre y cambiar de dueno la conservan', async () => {
  const m = await team();
  for (const [word, mode, flags] of [['privado', 'privado', 2 | 16], ['grupo', 'grupo', 2 | 16 | 128], ['compartido', 'compartido', 2 | 32], ['grupo', 'grupo', 2 | 16 | 128], ['comun', 'comun', 2]]) {
    m.ok(`como ana permiso informe ${word}`);
    assert.deepEqual(m.owner('informe'), { user: 1, mode });
    assert.equal(m.flags('informe'), flags, word);
  }
  assert.equal(m.run('como carla cat informe'), 'datos\n'); // comun otra vez
  assert.equal(m.run('modo informe 4'), '-1 1\n');
  m.ok('como ana permiso informe grupo');
  // beto guarda armando un archivo aparte y renombrandolo: sigue siendo de ana y del grupo
  m.ok('como beto escribir t nuevo', 'como beto mv t informe');
  assert.equal(m.file('informe'), 'nuevo\n');
  assert.deepEqual(m.owner('informe'), { user: 1, mode: 'grupo' });
  assert.equal(m.run('como carla cat informe'), 'no existe ese archivo\n');
  // la marca de solo lectura y el grupo no se pisan
  m.ok('como ana proteger informe');
  assert.equal(m.flags('informe'), 2 | 16 | 128 | 1);
  assert.match(m.run('ls'), /^informe {13}6 bytes, solo lectura, de ana, del grupo$/m);
  m.ok('como ana proteger -n informe');
  assert.equal(m.flags('informe'), 2 | 16 | 128);
  // al cambiar de dueno pasa a ser del grupo del nuevo
  m.ok('dueno informe carla');
  assert.deepEqual(m.owner('informe'), { user: 3, mode: 'grupo' });
  assert.equal(m.run('como beto cat informe'), 'no existe ese archivo\n');
  assert.equal(m.run('como carla cat informe'), 'nuevo\n');
  m.ok('grupo dora taller');
  assert.equal(m.run('como dora cat informe'), 'nuevo\n');
  // un nombre de mas y un enlace por ruta llevan al mismo permiso
  m.ok('como carla ln informe otro', 'como carla ln -s informe atajo');
  assert.equal(m.run('como dora cat otro'), 'nuevo\n');
  assert.equal(m.run('como dora cat atajo'), 'nuevo\n');
  assert.equal(m.run('como beto cat otro'), 'no existe ese archivo\n');
  assert.equal(m.run('como beto cat atajo'), 'no existe ese archivo\n');
});

test('un usuario nuevo en un numero usado empieza sin grupo, y /claves no puede ser de un grupo', async () => {
  const m = await team();
  m.ok('rm usuarios', 'usuario eva'); // eva queda con el numero 1, el de ana
  assert.equal(m.run('como eva quien'), 'eva\n');
  assert.equal(m.group(1), 0);
  assert.equal(m.run('grupo eva'), 'eva: ninguno\n');
  assert.equal(m.run('como 2 cat informe'), 'no existe ese archivo\n'); // beto ya no es companero del dueno
  // un /claves marcado del grupo no vale: ni para entrar ni para trabar la maquina
  m.ok('escribir claves 0 00000000 0000000000000000', 'permiso claves grupo');
  assert.match(m.run('clave sistema'), /^clave: hay un \/claves que no es del sistema/);
  m.settle();
  const again = await machine({ disk: m.disk.slice() });
  assert.equal(again.run('quien'), 'sistema\n');
});

test('un programa prestado tiene el grupo de su dueno, y desde afuera el grupo se arma con setGroup', async () => {
  const m = await team();
  m.ok('cp soy s2', 'dueno s2 beto', 'permiso s2 prestado');
  assert.equal(m.run('como carla s2 informe'), '2 0\n'); // corre como beto, que es del grupo de ana
  assert.equal(m.run('como carla soy informe'), '3 -1\n');
  m.settle();
  const d = m.disk.slice();
  assert.equal(pfs.groupOf(d, 3), 2);
  assert.equal(pfs.setGroup(d, 3, 1), true);
  assert.equal(pfs.setGroup(d, 0, 1), false);
  assert.equal(pfs.setGroup(d, 3, 8), false);
  assert.equal(pfs.groupOf(d, 0), 0);
  d[16 + 4] = 200; // un numero que no es un grupo
  assert.equal(pfs.groupOf(d, 4), 0);
  pfs.write(d, 'informe', bytes('desde afuera'));
  assert.deepEqual(pfs.ownerOf(d, 'informe'), { user: 1, mode: 'grupo' });
  const n = await machine({ disk: d });
  assert.equal(n.run('como carla cat informe'), 'desde afuera');
  assert.equal(n.run('grupo dora'), 'dora: ninguno\n');
  assert.equal(n.run('como dora cat informe'), 'no existe ese archivo\n');
  // formatear deja a todos sin grupo
  const blank = pfs.format();
  assert.deepEqual([...blank.subarray(16, 24)], [0, 0, 0, 0, 0, 0, 0, 0]);
});

test('en los formatos 1 y 2 del disco tambien hay grupos, y la conversion los conserva', async () => {
  for (const version of [1, 2]) {
    const m = await team({ disk: pfs.format(PFS.MAX_SECTORS, version) });
    assert.equal(pfs.layout(m.disk).version, version);
    assert.equal(m.run('como beto cat informe'), 'datos\n');
    assert.equal(m.run('como carla cat informe'), 'no existe ese archivo\n');
    m.settle();
    const up = pfs.upgrade(m.disk);
    assert.equal(pfs.layout(up).version, PFS.VERSION);
    assert.deepEqual([1, 2, 3, 4].map((u) => pfs.groupOf(up, u)), [1, 1, 2, 0]);
    assert.deepEqual(pfs.ownerOf(up, 'informe'), { user: 1, mode: 'grupo' });
    const n = await machine({ disk: up });
    assert.equal(n.run('grupo'), 'ana: ventas\nbeto: ventas\ncarla: taller\ndora: ninguno\n');
    assert.equal(n.run('como beto cat sala/x'), 'adentro\n');
    assert.equal(n.run('como carla cat sala/x'), 'no existe ese archivo\n');
  }
});

test('borrar /grupos no mezcla los grupos, y un /grupos que no es del sistema no vale', async () => {
  const m = await team();
  m.ok('rm grupos', 'grupo dora nuevo');
  assert.equal(m.group(4), 3); // ni el 1 (ana y beto) ni el 2 (carla): siguen teniendo gente
  assert.equal(m.file('grupos'), '3 nuevo\n');
  assert.equal(m.run('grupo'), 'ana: grupo 1\nbeto: grupo 1\ncarla: grupo 2\ndora: nuevo\n');
  assert.equal(m.run('como dora cat informe'), 'no existe ese archivo\n');
  assert.equal(m.run('como beto cat informe'), 'datos\n');
  // plantado por un usuario
  m.ok('rm grupos', 'como ana escribir grupos 1 trucho');
  assert.match(m.run('grupo dora trucho'), /^grupo: el archivo \/grupos no es del sistema/);
  assert.match(m.run('grupo dora otro'), /^grupo: el archivo \/grupos no es del sistema/);
  assert.equal(m.group(4), 3);
  assert.equal(m.run('grupo dora'), 'dora: grupo 3\n');
  m.ok('grupo dora ninguno'); // sacar de un grupo no necesita nombres
  assert.equal(m.group(4), 0);
  m.ok('rm grupos', 'ln -s usuarios grupos');
  assert.match(m.run('grupo dora ana'), /^grupo: el archivo \/grupos no es del sistema/);
  assert.equal(m.group(4), 0);
});
