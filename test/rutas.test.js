// Enlaces por ruta (simbolicos): SYS_SYMLINK y SYS_READLINK, enlazar_ruta y
// destino_de en Pampa, ln -s en el shell. Un nombre que lleva a una ruta:
// sirve para archivos y carpetas, y puede quedar roto.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as pfs from '../src/pfs.js';
import { installPrograms } from '../src/build.js';
import { boot } from './helpers.js';

const { PFS } = pfs;
const LONG = 900_000_000;
const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const text = (data) => data && String.fromCharCode(...data);
const DIR_AT = PFS.DIR_START * 512;

// dest RUTA: muestra destino_de(); liga DESTINO NOMBRE: muestra enlazar_ruta().
const DEST = 'func principal(args) { var b[16]; var n; n = destino_de(args, b); escribir_num(n); si (n > 0) { escribir(" "); escribir(b); } escribir("\\n"); }';
const LIGA = 'func principal(args) { var i = 0; mientras (byte(args, i) != 32 && byte(args, i) != 0) { i = i + 1; } si (byte(args, i) == 32) { ponerbyte(args, i, 0); i = i + 1; } escribir_num(enlazar_ruta(args, args + i)); escribir("\\n"); }';

async function machine(options = {}) {
  const m = await boot({ pampa: { dest: DEST, liga: LIGA }, ...options });
  m.settle = () => { while (!m.cpu.diskSettled) m.cpu.run(100); };
  m.file = (name) => { m.settle(); return text(pfs.read(m.disk, name)); };
  m.free = () => { m.settle(); return pfs.freeSectors(m.disk); };
  m.list = (dir) => { m.settle(); return pfs.list(m.disk, dir); };
  m.names = (dir) => m.list(dir).map((f) => (f.dir ? `${f.name}/` : f.to ? `${f.name}@` : f.name)).sort();
  m.own = (dir) => m.names(dir).filter((n) => dir || !Object.hasOwn(m.system.programs, n));
  m.used = () => { m.settle(); let n = 0; for (let i = 0; i < pfs.layout(m.disk).entries; i++) if (m.disk[DIR_AT + i * 32 + 28] === 1) n++; return n; };
  m.sh = (line, prompt = 'pampa> ') => {
    m.mark = m.out.length;
    for (const ch of line + '\n') m.cpu.pushKey(ch.charCodeAt(0));
    return m.until((s) => s.endsWith(prompt), LONG).slice(line.length + 1).slice(0, -prompt.length);
  };
  m.run = (line) => m.sh(line);
  m.ok = (...lines) => { for (const l of lines) assert.equal(m.run(l), '', l); };
  return m;
}

const basics = (d) => {
  pfs.write(d, 'nota', bytes('hola\n'));
  pfs.mkdir(d, 'docs');
  pfs.write(d, 'docs/a', bytes('adentro\n'));
  pfs.mkdir(d, 'docs/sub');
  pfs.write(d, 'docs/sub/h', bytes('hondo\n'));
};

test('un enlace por ruta lleva a un archivo: se lee, se escribe y se corre por el', async () => {
  const m = await machine({ prepare: basics });
  const free = m.free();
  const used = m.used();
  m.ok('ln -s nota n');
  assert.equal(m.free(), free - 1); // el destino ocupa un sector
  assert.equal(m.used(), used + 1);
  assert.equal(pfs.readlink(m.disk, 'n'), 'nota');
  assert.equal(pfs.readlink(m.disk, 'nota'), null);
  assert.deepEqual(m.list().find((f) => f.name === 'n'), { name: 'n', size: 4, to: 'nota' });
  assert.equal(m.run('cat n'), 'hola\n');
  assert.equal(m.run('dest n'), '4 nota\n');
  assert.equal(m.run('dest nota'), '-1\n');
  assert.equal(m.run('dest nada'), '-1\n');
  assert.match(m.run('ls'), /^n {19}enlace a nota$/m);
  m.ok('parche n 0 H', 'escribir n otra cosa');
  assert.equal(m.file('nota'), 'otra cosa\n');
  assert.equal(pfs.readlink(m.disk, 'n'), 'nota'); // escribir por el enlace no lo reemplaza
  m.ok('hola >> n', 'hola > n');
  assert.match(m.file('nota'), /^Hola desde/);
  assert.match(m.run('wc < n'), /^1 lineas/);
  m.ok('cp n copia');
  assert.equal(m.file('copia'), m.file('nota')); // la copia es del contenido, no otro enlace
  assert.equal(pfs.readlink(m.disk, 'copia'), null);
  // proteger, fecha, dueno y nombres hablan del destino
  m.ok('proteger n');
  assert.equal(pfs.isLocked(m.disk, 'nota'), true);
  assert.notEqual(m.run('parche nota 0 x'), '');
  m.ok('proteger -n n', 'ln n duro');
  assert.match(m.run('ls'), /^nota {16}\d+ bytes, 2 nombres$/m);
  assert.equal(pfs.names(m.disk, 'nota'), 2);
  // un programa por un enlace, en la raiz, en una carpeta y por ruta
  m.ok('ln -s hola h', 'ln -s /hola docs/h2', 'ln -s ../hola docs/h3');
  for (const c of ['h', 'docs/h2', 'docs/h3', '/docs/h3']) assert.match(m.run(c), /^Hola desde/, c);
  assert.match(m.sh('cd docs', '/docs pampa> '), /^$/);
  assert.match(m.sh('h2', '/docs pampa> '), /^Hola desde/);
  assert.match(m.sh('h3 | wc', '/docs pampa> '), /^1 lineas/);
  m.sh('cd');
  // borrar el enlace no toca el destino
  m.ok('rm n', 'rm h');
  assert.equal(m.free(), free - 3); // quedan docs/h2, docs/h3 y la copia (1 sector)
  assert.match(m.file('nota'), /^Hola desde/);
  assert.match(m.run('hola'), /^Hola desde/);
});

test('un enlace a una carpeta: se pasa por el, se entra, y rm -r saca solo el enlace', async () => {
  const m = await machine({ prepare: basics });
  m.ok('ln -s docs d', 'ln -s /docs/sub s', 'ln -s sub docs/s2', 'ln -s .. docs/arriba', 'ln -s . aca');
  assert.equal(m.run('cat d/a'), 'adentro\n');
  assert.equal(m.run('cat s/h'), 'hondo\n');
  assert.equal(m.run('cat d/s2/h'), 'hondo\n');
  assert.equal(m.run('cat docs/arriba/nota'), 'hola\n');
  assert.equal(m.run('cat aca/aca/aca/nota'), 'hola\n');
  assert.equal(m.run('cat d/arriba/d/sub/../a'), 'adentro\n');
  assert.equal(m.run('ls d'), m.run('ls docs'));
  assert.match(m.run('ls d'), /^s2 {18}enlace a sub$/m);
  m.ok('escribir d/nuevo x', 'mkdir d/otra', 'cp nota s/copia');
  assert.equal(m.file('docs/nuevo'), 'x\n');
  assert.deepEqual(m.own('docs'), ['a', 'arriba@', 'nuevo', 'otra/', 's2@', 'sub/']);
  assert.equal(m.file('docs/sub/copia'), 'hola\n');
  // cd por un enlace queda en la carpeta de verdad
  assert.equal(m.sh('cd s', '/docs/sub pampa> '), '');
  assert.equal(m.sh('cat h', '/docs/sub pampa> '), 'hondo\n');
  assert.equal(m.sh('cd ..', '/docs pampa> '), '');
  m.sh('cd');
  // un enlace no es una carpeta para lo que trabaja sobre el
  assert.equal(m.run('ln -s docs d'), 'no se pudo (ya hay algo con ese nombre, el destino pasa de 63 letras o no hay lugar)\n');
  assert.notEqual(m.run('mkdir d'), '');
  const free = m.free();
  m.ok('rm -r d');
  assert.equal(m.free(), free + 1);
  assert.deepEqual(m.own('docs'), ['a', 'arriba@', 'nuevo', 'otra/', 's2@', 'sub/']);
  assert.deepEqual(m.own('docs/sub'), ['copia', 'h']);
  m.ok('rm s', 'rm aca');
  assert.deepEqual(m.own(), ['docs/', 'nota']);
  // y borrar la carpeta se lleva los enlaces de adentro, no lo que nombran
  m.ok('rm -r docs/sub', 'rm -r docs');
  assert.deepEqual(m.own(), ['nota']);
  assert.equal(m.file('nota'), 'hola\n');
  assert.equal(m.run('quien'), 'sistema\n');
});

test('un destino sin barra sale de la carpeta del enlace, no de donde uno esta', async () => {
  const m = await machine({ prepare: (d) => { basics(d); pfs.write(d, 'a', bytes('senuelo\n')); } });
  m.ok('ln -s a docs/rel', 'ln -s ../a docs/arr', 'ln -s sub/h docs/hh');
  assert.equal(m.run('cat docs/rel'), 'adentro\n'); // docs/a, no /a
  assert.equal(m.run('cat docs/arr'), 'senuelo\n');
  assert.equal(m.run('cat docs/hh'), 'hondo\n');
  assert.equal(m.sh('cd docs/sub', '/docs/sub pampa> '), '');
  assert.equal(m.sh('cat ../rel', '/docs/sub pampa> '), 'adentro\n');
  assert.equal(m.sh('cat /docs/hh', '/docs/sub pampa> '), 'hondo\n');
  m.sh('cd');
  // al mudarlo, sale de la carpeta nueva
  m.ok('mv docs/rel r2');
  assert.equal(m.run('cat r2'), 'senuelo\n');
  assert.equal(pfs.readlink(m.disk, 'r2'), 'a');
});

test('un enlace roto: no lleva a nada, se ve, se borra, y escribir por el crea el destino', async () => {
  const m = await machine({ prepare: basics });
  m.ok('ln -s nada roto', 'ln -s docs/no/esta lejos', 'ln -s / raiz', 'ln -s .. arriba');
  assert.equal(m.run('cat roto'), 'no existe ese archivo\n');
  assert.equal(m.run('cat lejos'), 'no existe ese archivo\n');
  assert.equal(m.run('cat raiz'), 'no existe ese archivo\n');
  assert.equal(m.run('cat raiz/nota'), 'hola\n'); // como carpeta si sirve
  assert.equal(m.run('cat arriba/nota'), 'hola\n');
  assert.equal(m.run('roto'), 'no existe ese comando o programa\n');
  assert.match(m.run('ls'), /^roto {16}enlace a nada$/m);
  assert.equal(m.run('dest lejos'), '12 docs/no/esta\n');
  assert.notEqual(m.run('escribir lejos x'), ''); // la carpeta del destino no existe
  m.ok('escribir roto creado');
  assert.equal(m.file('nada'), 'creado\n');
  assert.equal(pfs.readlink(m.disk, 'roto'), 'nada');
  m.ok('rm nada');
  assert.equal(m.run('cat roto'), 'no existe ese archivo\n');
  m.ok('rm roto', 'rm lejos', 'rm raiz', 'rm arriba');
  assert.deepEqual(m.own(), ['docs/', 'nota']);
});

test('un enlace que da vueltas no cuelga nada, y se siguen hasta ocho por llamada', async () => {
  const m = await machine({ prepare: basics });
  m.ok('ln -s yo yo', 'ln -s b2 b1', 'ln -s b1 b2', 'ln -s vuelta/x vuelta');
  for (const c of ['cat yo', 'cat b1', 'cat b2/x', 'cat vuelta', 'cat vuelta/y']) assert.equal(m.run(c), 'no existe ese archivo\n', c);
  assert.equal(m.run('yo'), 'no existe ese comando o programa\n');
  assert.notEqual(m.run('escribir yo x'), '');
  assert.notEqual(m.run('ls b1'), '');
  assert.equal(m.run('cat nota'), 'hola\n');
  // una cadena: e1 -> e2 -> ... -> e8 -> nota anda; con uno mas, no
  m.ok('ln -s nota e8');
  for (let i = 7; i >= 0; i--) m.ok(`ln -s e${i + 1} e${i}`);
  assert.equal(m.run('cat e1'), 'hola\n');
  assert.equal(m.run('cat e0'), 'no existe ese archivo\n');
  assert.equal(m.run('cat e5'), 'hola\n');
  m.ok('rm yo', 'rm b1', 'rm b2', 'rm vuelta');
  // una ruta que no entra en 63 letras al seguirla, tampoco
  m.ok('ln -s docs/sub/../sub/../sub/.. largo');
  assert.equal(m.run('cat largo/a'), 'adentro\n');
  assert.equal(m.run('cat largo/' + 'sub/../'.repeat(4) + 'a'), 'adentro\n');
  assert.equal(m.run('cat largo/' + 'sub/../'.repeat(6) + 'a'), 'no existe ese archivo\n');
  assert.equal(m.run('cat docs/' + 'sub/../'.repeat(6) + 'a'), 'adentro\n');
  assert.equal(m.run('quien'), 'sistema\n');
});

test('mv y ln trabajan sobre el enlace; lo que lo reemplaza no hereda nada de el', async () => {
  const m = await machine({ prepare: basics });
  m.ok('ln -s nota n', 'mv n m');
  assert.equal(pfs.readlink(m.disk, 'm'), 'nota');
  assert.equal(m.file('nota'), 'hola\n');
  m.ok('mv m docs/m'); // mudado: "nota" ahora se busca en docs
  assert.equal(m.run('cat docs/m'), 'no existe ese archivo\n');
  m.ok('mv docs/m n');
  assert.equal(m.run('cat n'), 'hola\n');
  // un archivo sobre un enlace: el enlace se va, el destino queda
  m.ok('escribir t nuevo', 'mv t n');
  assert.equal(pfs.readlink(m.disk, 'n'), null);
  assert.equal(m.file('n'), 'nuevo\n');
  assert.equal(m.file('nota'), 'hola\n');
  // un enlace sobre un archivo
  m.ok('ln -s docs/a e', 'mv e n');
  assert.equal(pfs.readlink(m.disk, 'n'), 'docs/a');
  assert.equal(m.run('cat n'), 'adentro\n');
  // ln a secas por un enlace le da otro nombre al archivo de destino
  m.ok('ln n duro', 'rm n');
  assert.equal(m.run('cat duro'), 'adentro\n');
  assert.equal(pfs.names(m.disk, 'docs/a'), 2);
  assert.deepEqual(m.own(), ['docs/', 'duro', 'nota']);
});

test('los permisos son los del destino, y el enlace es de quien lo crea', async () => {
  const m = await machine({ prepare: basics });
  m.ok('usuario ana', 'usuario beto', 'como ana escribir diario secreto', 'como ana permiso diario privado', 'como ana mkdir cueva', 'como ana escribir cueva/x adentro', 'como ana permiso cueva privado');
  m.ok('como beto ln -s diario d', 'como beto ln -s cueva/x cx', 'como beto ln -s cueva c');
  assert.equal(m.run('como beto cat d'), 'no existe ese archivo\n');
  assert.equal(m.run('como beto cat cx'), 'no existe ese archivo\n');
  assert.equal(m.run('como beto cat c/x'), 'no existe ese archivo\n');
  assert.notEqual(m.run('como beto escribir d pisado'), '');
  assert.notEqual(m.run('como beto escribir c/y z'), '');
  assert.equal(m.run('como ana cat d'), 'secreto\n');
  assert.equal(m.run('como ana cat c/x'), 'adentro\n');
  assert.equal(m.file('diario'), 'secreto\n');
  // el enlace de beto no lo saca ana (en la raiz), y beto si aunque no pueda con el destino
  assert.notEqual(m.run('como ana rm d'), '');
  m.ok('como ana proteger diario', 'como beto rm d', 'como beto rm cx', 'como beto rm c');
  assert.equal(m.file('diario'), 'secreto\n');
  // en una carpeta comun de ana, beto no crea enlaces
  m.ok('como ana permiso cueva comun');
  assert.notEqual(m.run('como beto ln -s /nota cueva/n'), '');
  assert.deepEqual(m.own('cueva'), ['x']);
});

test('crear un enlace pasando por otro guarda bien el destino, y mv sobre un enlace lo reemplaza', async () => {
  const m = await machine({ prepare: basics });
  m.ok('ln -s docs d', 'ln -s nota d/n', 'ln -s /nota d/sub/n2', 'ln -s sub d/s');
  assert.equal(pfs.readlink(m.disk, 'docs/n'), 'nota');
  assert.equal(pfs.readlink(m.disk, 'docs/sub/n2'), '/nota');
  assert.equal(pfs.readlink(m.disk, 'docs/s'), 'sub');
  assert.equal(m.run('cat d/s/n2'), 'hola\n');
  assert.equal(m.run('dest d/n'), '4 nota\n');
  assert.deepEqual(m.own(), ['d@', 'docs/', 'nota']);
  // mv a un enlace que lleva a una carpeta no muda el archivo adentro: reemplaza el enlace
  m.ok('escribir t x', 'mv t d');
  assert.equal(pfs.readlink(m.disk, 'd'), null);
  assert.equal(m.file('d'), 'x\n');
  assert.deepEqual(m.own('docs'), ['a', 'n@', 's@', 'sub/']);
});

test('un enlace en la raiz que no lleva a un programa no cambia lo que se busca en la carpeta actual', async () => {
  const m = await machine({ prepare: (d) => { basics(d); pfs.write(d, 'docs/nada', pfs.read(d, 'hola')); pfs.write(d, 'docs/x', pfs.read(d, 'contar')); } });
  m.ok('ln -s nada x', 'ln -s /hola docs/saludo', 'usuario ana', 'usuario beto');
  assert.equal(m.sh('cd docs', '/docs pampa> '), '');
  const inside = (line) => m.sh(line, '/docs pampa> ');
  assert.doesNotMatch(inside('x'), /^Hola desde/); // /x esta roto: corre docs/x (contar), no docs/nada
  assert.match(inside('x'), /cuenta 1\n/);
  assert.match(inside('nada'), /^Hola desde/);
  assert.match(inside('saludo'), /^Hola desde/); // un enlace de la carpeta actual a un programa
  // y parado en una carpeta privada de otro, el enlace roto de la raiz no abre la puerta
  m.sh('cd');
  m.ok('dueno docs ana', 'dueno docs/nada ana', 'dueno docs/x ana', 'como ana permiso docs privado');
  assert.equal(m.sh('cd docs', '/docs pampa> '), '');
  assert.equal(inside('como beto x'), 'como: no existe ese programa\n');
  assert.equal(inside('como beto nada'), 'como: no existe ese programa\n');
  assert.match(inside('como beto hola'), /^Hola desde/);
  assert.match(inside('como ana x'), /cuenta 1\n/);
  m.sh('cd');
});

test('enlazar_ruta y destino_de en Pampa, y lo que no se puede crear', async () => {
  const m = await machine({ prepare: basics });
  assert.equal(m.run('liga nota n'), '0\n');
  assert.equal(m.run('liga nota n'), '-1\n'); // ya existe
  assert.equal(m.run('liga nota nota'), '-1\n');
  assert.equal(m.run('liga nota docs'), '-1\n');
  assert.equal(m.run('liga nota nohay/n'), '-1\n');
  assert.equal(m.run('liga nota'), '-1\n'); // sin nombre
  const largo = 'x'.repeat(63);
  assert.equal(m.run('ln -s ' + 'y'.repeat(40) + ' l40'), '');
  assert.equal(m.run('dest l40'), `40 ${'y'.repeat(40)}\n`);
  m.settle();
  const d = m.disk.slice();
  assert.equal(pfs.symlink(d, largo, 'l63'), true);
  assert.equal(pfs.symlink(d, 'nota', 'l63'), false);
  assert.throws(() => pfs.symlink(d, 'x'.repeat(64), 'l64'));
  assert.throws(() => pfs.symlink(d, '', 'vacio'));
  assert.equal(pfs.symlink(d, 'docs/a', 'docs/ea'), true);
  const n = await machine({ disk: d });
  assert.equal(n.run('dest l63'), `63 ${largo}\n`);
  assert.equal(n.run('cat docs/ea'), 'no existe ese archivo\n'); // docs/docs/a
  assert.equal(n.run('cat n'), 'hola\n');
  // desde afuera no se siguen: leer da el destino, escribir lo reemplaza
  assert.equal(text(pfs.read(d, 'n')), 'nota');
  pfs.write(d, 'n', bytes('ya no'));
  assert.equal(pfs.readlink(d, 'n'), null);
  assert.equal(text(pfs.read(d, 'nota')), 'hola\n');
  assert.equal(pfs.link(d, 'l63', 'otro'), false); // no hay otro nombre para un enlace por ruta
  // un archivo escrito desde afuera sobre un enlace no hereda su dueno
  assert.equal(pfs.setOwner(d, 'docs/ea', 2), true);
  pfs.write(d, 'docs/ea', bytes('z'));
  assert.deepEqual(pfs.ownerOf(d, 'docs/ea'), { user: 0, mode: 'comun' });
});

test('el directorio lleno o el disco lleno no dejan un enlace a medias', async () => {
  const full = await machine({ prepare: (d) => { basics(d); let i = 0; while (true) { try { pfs.write(d, `r${i++}`, bytes('x')); } catch { break; } } } });
  const free = full.free();
  const used = full.used();
  assert.notEqual(full.run('ln -s nota n'), '');
  assert.equal(full.free(), free);
  assert.equal(full.used(), used);
  const m = await machine({ prepare: (d) => { basics(d); pfs.write(d, 'gordo', new Uint8Array(pfs.freeSectors(d) * 512)); } });
  assert.equal(m.free(), 0);
  const count = m.used();
  assert.notEqual(m.run('ln -s nota n'), '');
  assert.equal(m.used(), count);
  assert.equal(m.run('cat nota'), 'hola\n');
});

test('un enlace danado en el disco no confunde al kernel', async () => {
  const at = (d, name) => { for (let i = 0; i < pfs.layout(d).entries; i++) { const a = DIR_AT + i * 32; if (d[a + 28] === 1 && text(d.subarray(a, a + name.length + 1)) === `${name}\0`) return a; } throw new Error(name); };
  const m = await machine({
    prepare: (d) => {
      basics(d);
      for (const n of ['s0', 's1', 's2', 's3']) pfs.symlink(d, 'nota', n);
      const v = new DataView(d.buffer, d.byteOffset);
      v.setInt32(at(d, 's0') + 20, 0, true); // largo 0
      v.setInt32(at(d, 's1') + 20, 500, true); // largo imposible
      v.setInt32(at(d, 's2') + 24, 3, true); // el sector no es de datos
      v.setInt32(at(d, 's3') + 20, 20, true); // mas largo que el texto: hay un 0 antes
    },
  });
  for (const n of ['s0', 's1', 's2', 's3']) {
    assert.equal(m.run(`cat ${n}`), 'no existe ese archivo\n', n);
    assert.equal(m.run(`dest ${n}`), '-1\n', n);
    assert.equal(m.run(`cat ${n}/x`), 'no existe ese archivo\n', n);
  }
  assert.match(m.run('ls'), /^s1 {18}enlace a $/m);
  m.ok('rm s0', 'rm s1', 'rm s3');
  assert.equal(m.run('cat nota'), 'hola\n');
  assert.equal(m.run('quien'), 'sistema\n');
});

test('en los formatos 1 y 2 tambien hay enlaces por ruta, la conversion los conserva y reinstalar no los rompe', async () => {
  for (const version of [1, 2]) {
    const m = await machine({ disk: pfs.format(PFS.MAX_SECTORS, version) });
    m.ok('escribir nota hola', 'mkdir docs', 'escribir docs/a adentro', 'ln -s nota n', 'ln -s docs d', 'ln -s nada roto');
    assert.equal(m.run('cat n'), 'hola\n');
    assert.equal(m.run('cat d/a'), 'adentro\n');
    m.settle();
    const up = pfs.upgrade(m.disk);
    assert.equal(pfs.layout(up).version, PFS.VERSION);
    assert.equal(pfs.readlink(up, 'n'), 'nota');
    assert.equal(pfs.readlink(up, 'roto'), 'nada');
    const n = await machine({ disk: up });
    assert.equal(n.run('cat n'), 'hola\n');
    assert.equal(n.run('cat d/a'), 'adentro\n');
    assert.match(n.run('ls'), /^roto {16}enlace a nada/m);
  }
  // un programa del sistema reemplazado por un enlace vuelve al reinstalar; los enlaces propios quedan
  const m = await machine({ prepare: basics });
  m.ok('rm contar', 'ln -s hola contar', 'ln -s hola saludo');
  assert.match(m.run('contar'), /^Hola desde/);
  m.settle();
  const again = installPrograms(m.disk.slice(), m.system.programs);
  assert.equal(pfs.readlink(again, 'contar'), null);
  assert.equal(pfs.readlink(again, 'saludo'), 'hola');
  assert.deepEqual(pfs.read(again, 'hola'), m.system.programs.hola);
  const n = await machine({ disk: again });
  assert.match(n.run('saludo'), /^Hola desde/);
  assert.doesNotMatch(n.run('contar'), /^Hola desde/);
});
