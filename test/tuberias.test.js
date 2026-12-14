// Tuberías: lo que un programa escribe lo lee el siguiente (A | B | C).

import test from 'node:test';
import assert from 'node:assert/strict';
import * as pfs from '../src/pfs.js';
import { boot } from './helpers.js';

const LONG = 600_000_000;
const bytes = (text) => Uint8Array.from(text, (c) => c.charCodeAt(0));
// Lo que mostró una orden, sin su eco ni el indicador del final.
const shown = (m, line) => m.command(line, LONG).slice(line.length + 1).replace(/pampa> $/, '');
const IDLE = /^ {2}PID {2}ESTADO {6}PROGRAMA\n {2}0 {4}listo {7}idle\n {2}1 {4}ejecutando {2}sh\n$/;

// Programas de prueba en ensamblador.
const ASM = (body) => `.include "os/lib/sys.inc"\n${body}\n.align 4\n.include "os/lib/ulib.inc"\n`;
const EXTRA = {
  // Escribe sin parar, con putc.
  sinfin: ASM(`
loop:
    LI r1, 'x'
    CALL u_putc
    JMP loop`),
  // Escribe sin parar, con puts.
  sinfin2: ASM(`
loop:
    LI r1, texto
    CALL u_puts
    JMP loop
texto: .asciz "abcdefghijklmnopqrstuvwxyz\\n"`),
  // Muestra dos veces un texto más largo que la cola, sin volver a cargar r1:
  // una llamada no le puede cambiar los registros al programa.
  doble: ASM(`
    LI r1, texto
    LI r0, SYS_PUTS
    SYSCALL
    LI r0, SYS_PUTS
    SYSCALL
    LI r0, SYS_EXIT
    SYSCALL
texto: .asciz "${'0123456789'.repeat(70)}\\n"`),
  // Lee tres letras y se queda dando vueltas sin leer más.
  sordo: ASM(`
    LI r0, SYS_GETC
    SYSCALL
    LI r0, SYS_GETC
    SYSCALL
    LI r0, SYS_GETC
    SYSCALL
loop:
    JMP loop`),
  // Pide las letras de a una y las muestra entre corchetes; el final, como "!".
  letras: ASM(`
loop:
    LI r0, SYS_GETC
    SYSCALL
    CMPI r0, 0
    JLT fin
    MOV r8, r0
    LI r1, '['
    CALL u_putc
    MOV r1, r8
    CALL u_putc
    LI r1, ']'
    CALL u_putc
    JMP loop
fin:
    LI r1, '!'
    CALL u_putc
    LI r1, 10
    CALL u_putc
    LI r0, SYS_EXIT
    SYSCALL`),
  // Escribe todos los bytes del 1 al 255.
  todos: ASM(`
    LI r8, 1
loop:
    MOV r1, r8
    CALL u_putc
    ADDI r8, r8, 1
    CMPI r8, 256
    JNE loop
    LI r0, SYS_EXIT
    SYSCALL`),
  // Cuenta y suma los bytes que le llegan.
  suma: ASM(`
    LI r8, 0                  ; suma
    LI r9, 0                  ; cuantos
loop:
    LI r0, SYS_GETC
    SYSCALL
    CMPI r0, 0
    JLT fin
    ADD r8, r8, r0
    ADDI r9, r9, 1
    JMP loop
fin:
    MOV r1, r9
    CALL u_putdec
    LI r1, ' '
    CALL u_putc
    MOV r1, r8
    CALL u_putdec
    LI r1, 10
    CALL u_putc
    LI r0, SYS_EXIT
    SYSCALL`),
  // Usa mal las llamadas: muestra lo que devuelve cada una.
  abusa: ASM(`
    LI r1, 1                  ; soltar una tuberia que no existe
    LI r0, SYS_PCLOSE
    SYSCALL
    CALL num
    LI r1, s_hola             ; lanzar con una tuberia que no existe
    LI r2, 0
    LI r3, 2
    LI r0, SYS_SPAWNIO
    SYSCALL
    CALL num
    LI r1, s_hola             ; con numeros disparatados
    LI r2, 0
    LI r3, -1
    LI r0, SYS_SPAWNIO
    SYSCALL
    CALL num
    LI r1, s_hola
    LI r2, 0
    LI r3, 0x7FFFFF00
    LI r0, SYS_SPAWNIO
    SYSCALL
    CALL num
    LI r0, SYS_PIPE           ; crear todas las que hay, y una mas
    SYSCALL
    CALL num
    LI r0, SYS_PIPE
    SYSCALL
    CALL num
    LI r0, SYS_PIPE
    SYSCALL
    CALL num
    LI r0, SYS_PIPE
    SYSCALL
    CALL num
    LI r1, 0                  ; su entrada y su salida no son tuberias
    LI r0, SYS_PIPED
    SYSCALL
    CALL num
    LI r1, 1
    LI r0, SYS_PIPED
    SYSCALL
    CALL num
    LI r1, 10
    CALL u_putc
    LI r0, SYS_EXIT           ; termina sin soltar ninguna
    SYSCALL
num:                          ; muestra r0 como -1 o como un digito
    CMPI r0, 0
    JGE num_pos
    LI r1, '-'
    CALL u_putc
    LI r0, 1
num_pos:
    ADDI r1, r0, 48
    CALL u_putc
    LI r1, ' '
    CALL u_putc
    RET
s_hola: .asciz "hola"`),
  // Quiere usar y soltar una tubería que creó otro proceso (la 1, de la shell).
  ajeno: ASM(`
    LI r1, s_hola
    LI r2, 0
    LI r3, 1
    LI r0, SYS_SPAWNIO
    SYSCALL
    MOV r8, r0
    LI r1, 1
    LI r0, SYS_PCLOSE
    SYSCALL
    ADD r8, r8, r0            ; -1 + -1
    LI r1, s_no
    CMPI r8, -2
    JEQ dice
    LI r1, s_si
dice:
    CALL u_puts
    LI r0, SYS_EXIT
    SYSCALL
s_hola: .asciz "hola"
s_no: .asciz "no pudo"
s_si: .asciz "pudo"`),
};

const LARGO = Array.from({ length: 120 }, (_, i) => `renglon numero ${i} con algo de texto para pasar de largo la cola`).join('\n') + '\n';
const withFiles = (d) => { pfs.write(d, 'largo', bytes(LARGO)); pfs.write(d, 'corto', bytes('uno dos\ntres\n')); };

test('tubería: lo que escribe un programa lo lee el siguiente, sin perder ni repetir nada', async () => {
  const m = await boot({ prepare: withFiles });
  const ls = shown(m, 'ls');
  assert.ok(ls.length > 600, 'la lista tiene que ser más larga que la cola de la tubería');
  assert.equal(shown(m, 'ls | cat'), ls);
  assert.equal(shown(m, 'ls | cat | cat | cat'), ls);
  // cat escribe de a tramos de 256 con puts: se bloquea a mitad de un texto y sigue donde quedó.
  assert.equal(shown(m, 'cat largo'), LARGO);
  assert.equal(shown(m, 'cat largo | cat'), LARGO);
  assert.equal(shown(m, 'cat largo | cat | cat | cat'), LARGO);
  const lines = ls.split('\n').length - 1;
  assert.equal(shown(m, 'ls | wc'), `${lines} lineas, ${lines * 3 + 2} palabras, ${ls.length} bytes\n`); // como y clave dicen ", prestado"
  assert.equal(shown(m, 'cat largo | wc'), `120 lineas, ${LARGO.split(/\s+/).length - 1} palabras, ${LARGO.length} bytes\n`);
  assert.equal(shown(m, 'cat corto | wc'), '2 lineas, 3 palabras, 13 bytes\n');
  assert.equal(shown(m, 'fib | wc'), '1 lineas, 20 palabras, 65 bytes\n');
  // Con espacios de más, o sin ninguno.
  assert.equal(shown(m, '  cat corto   |   wc  '), '2 lineas, 3 palabras, 13 bytes\n');
  assert.equal(shown(m, 'cat corto|wc'), '2 lineas, 3 palabras, 13 bytes\n');
  assert.match(shown(m, 'ps'), IDLE);
});

test('tubería: pasan los 255 valores de un byte, y el final llega una sola vez', async () => {
  const m = await boot({ extra: EXTRA, prepare: withFiles });
  assert.equal(shown(m, 'todos | suma'), `255 ${(255 * 256) / 2}\n`);
  assert.equal(shown(m, 'todos | cat | suma'), `255 ${(255 * 256) / 2}\n`);
  const twice = `${'0123456789'.repeat(70)}\n`.repeat(2);
  assert.equal(shown(m, 'doble'), twice);
  assert.equal(shown(m, 'doble | cat'), twice);
  assert.equal(shown(m, 'doble | cat | cat | cat'), twice);
  assert.equal(shown(m, 'cat corto | letras'), `${[...'uno dos\ntres\n'].map((c) => `[${c}]`).join('')}!\n`);
  assert.equal(shown(m, 'hola | letras | wc'), `2 lineas, 9 palabras, ${'Hola desde un proceso de usuario de PampaOS.\n'.length * 3 + 2} bytes\n`);
});

test('tubería: guardar deja en un archivo lo que le llega', async () => {
  const m = await boot({ prepare: withFiles });
  assert.equal(shown(m, 'fib | guardar serie'), '65 bytes guardados\n');
  assert.equal(shown(m, 'cat serie'), shown(m, 'fib'));
  assert.equal(shown(m, 'cat largo | guardar copia'), `${LARGO.length} bytes guardados\n`);
  assert.deepEqual(Buffer.from(pfs.read(m.disk, 'copia')), Buffer.from(bytes(LARGO)));
  assert.equal(shown(m, 'cat largo | cat | guardar copia2'), `${LARGO.length} bytes guardados\n`);
  assert.equal(shown(m, 'cat copia2'), LARGO);
  // Sobre el mismo archivo que se está leyendo no se puede: queda como estaba.
  assert.equal(shown(m, 'cat largo | guardar largo'), 'guardar: no se pudo crear ese archivo\n');
  assert.equal(shown(m, 'cat largo'), LARGO);
  assert.match(shown(m, 'ps'), IDLE);
  assert.equal(shown(m, 'guardar algo'), 'uso: PROGRAMA | guardar ARCHIVO\n');
  assert.equal(shown(m, 'fib | guardar'), 'uso: PROGRAMA | guardar ARCHIVO\n');
});

test('tubería: sin tubería, los programas que leen de una dicen cómo se usan en vez de esperar al teclado', async () => {
  const m = await boot();
  assert.match(shown(m, 'wc'), /^uso: wc ARCHIVO/);
  assert.match(shown(m, 'cat'), /^uso: cat ARCHIVO/);
  m.command('paq instalar texto', LONG);
  assert.match(shown(m, 'buscar'), /^uso: buscar PALABRA ARCHIVO/);
  assert.match(shown(m, 'buscar algo'), /^uso: buscar PALABRA ARCHIVO/);
  assert.match(shown(m, 'cabeza'), /^uso: cabeza ARCHIVO/);
});

test('tubería: buscar y cabeza, del paquete texto, también leen de una', async () => {
  const m = await boot({ prepare: withFiles });
  m.command('paq instalar texto', LONG);
  assert.equal(shown(m, 'cat largo | buscar 11'), [11, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119].map((i) => `${i + 1}: renglon numero ${i} con algo de texto para pasar de largo la cola\n`).join(''));
  assert.equal(shown(m, 'cat largo | cabeza 2'), LARGO.split('\n').slice(0, 2).join('\n') + '\n');
  assert.equal(shown(m, 'cat largo | cabeza'), LARGO.split('\n').slice(0, 10).join('\n') + '\n');
  assert.match(shown(m, 'cat largo | buscar 9 | cabeza 3 | wc'), /^3 lineas, /);
  // Con archivo siguen andando como antes, también adentro de una tubería.
  assert.equal(shown(m, 'buscar tres corto'), '2: tres\n');
  assert.equal(shown(m, 'cabeza corto 1'), 'uno dos\n');
  assert.equal(shown(m, 'buscar tres corto | wc'), '1 lineas, 2 palabras, 8 bytes\n');
  assert.match(shown(m, 'cat corto | buscar tres noesta'), /^uso: buscar/);
  assert.match(shown(m, 'ps'), IDLE);
});

test('tubería: si el que lee termina antes, al que escribe se lo termina', async () => {
  const m = await boot({ extra: EXTRA, prepare: withFiles });
  m.command('paq instalar texto', LONG);
  assert.equal(shown(m, 'ls | hola'), 'Hola desde un proceso de usuario de PampaOS.\n');
  assert.equal(shown(m, 'sinfin | hola'), 'Hola desde un proceso de usuario de PampaOS.\n');
  assert.equal(shown(m, 'sinfin2 | cabeza 2'), 'abcdefghijklmnopqrstuvwxyz\nabcdefghijklmnopqrstuvwxyz\n');
  assert.equal(shown(m, 'sinfin2 | cat | cat | cabeza 1'), 'abcdefghijklmnopqrstuvwxyz\n');
  assert.equal(shown(m, 'sinfin | sinfin2 | cabeza 1'), 'abcdefghijklmnopqrstuvwxyz\n');
  assert.match(shown(m, 'ps'), IDLE);
});

test('tubería: si el que escribe se rompe, el que lee recibe el final igual', async () => {
  const m = await boot();
  const out = shown(m, 'crash | wc');
  assert.match(out, /\[kernel\] proceso 2 \(crash\) terminado: acceso a memoria fuera de su region\n/);
  assert.match(out, /\n1 lineas, 7 palabras, 38 bytes\n$/);
  assert.match(shown(m, 'ps'), IDLE);
});

test('tubería: un programa que sigue pidiendo teclas después del final no queda dando vueltas', async () => {
  const m = await boot();
  const out = shown(m, 'hola | adivina');
  assert.match(out, /^Pense un numero del 1 al 100\.\n/);
  assert.match(shown(m, 'ps'), IDLE);
  assert.match(shown(m, 'hola'), /Hola/);
});

test('tubería: errores al escribirla', async () => {
  const m = await boot();
  const mem = shown(m, 'mem');
  for (const line of ['ls |', '| wc', 'ls | | wc', '|', 'ls |   ', ' | ']) assert.equal(shown(m, line), 'falta un programa a un lado de la barra o de la flecha\n', line);
  assert.equal(shown(m, 'ls | cat | cat | cat | wc'), 'una tuberia admite hasta 4 programas, contando < y >\n');
  for (const line of ['ls | noexiste', 'noexiste | wc', 'ls | cat | noexiste', 'ls | ps', 'ayuda | wc', 'ls | bg hola']) {
    assert.match(shown(m, line), /^no se pudo armar la tuberia/, line);
    assert.match(shown(m, 'ps'), IDLE, line);
  }
  // Nada de eso dejó tuberías ni memoria tomadas.
  for (let i = 0; i < 4; i++) assert.match(shown(m, 'ls | cat | cat | wc'), / lineas, /);
  assert.equal(shown(m, 'mem'), mem);
});

test('tubería: si no entran todos los procesos, no queda ninguno a medias', async () => {
  const m = await boot({ prepare: withFiles });
  for (let i = 0; i < 4; i++) m.command('bg bucle');
  // Quedan dos lugares en la tabla: una tubería de tres no entra.
  assert.match(shown(m, 'cat largo | cat | wc'), /^no se pudo armar la tuberia/);
  assert.doesNotMatch(shown(m, 'ps'), /cat|wc/);
  assert.equal(shown(m, 'cat largo | wc').split(' lineas')[0], '120');
  for (let pid = 2; pid < 6; pid++) m.command(`matar ${pid}`);
  assert.equal(shown(m, 'cat largo | cat | wc').split(' lineas')[0], '120');
  assert.match(shown(m, 'ps'), IDLE);
});

test('tubería: Ctrl+C la corta entera', async () => {
  const m = await boot({ extra: EXTRA });
  const mem = shown(m, 'mem');
  const cut = (line, ms = 60) => {
    m.mark = m.out.length;
    for (const ch of `${line}\n`) m.cpu.pushKey(ch.charCodeAt(0));
    m.step(ms * 15_000);
    assert.ok(!m.out.endsWith('pampa> '), `${line} terminó sola`);
    m.cpu.pushKey(3);
    const out = m.until((s) => s.endsWith('pampa> '), LONG);
    assert.match(out, /\^C\npampa> $/, line);
    assert.match(shown(m, 'ps'), IDLE, line);
  };
  cut('bucle | wc');
  cut('fib | bucle');
  cut('sinfin | bucle');
  cut('sinfin | sordo');
  cut('sinfin2 | cat | cat | sordo');
  cut('bucle | bucle | bucle | bucle');
  cut('hola | sordo');
  assert.equal(shown(m, 'mem'), mem);
  assert.match(shown(m, 'ls | wc'), / lineas, /);
});

test('tubería: el primero sigue leyendo del teclado', async () => {
  const m = await boot({ extra: EXTRA });
  m.mark = m.out.length;
  for (const ch of 'sordo | wc\nabc') m.cpu.pushKey(ch.charCodeAt(0));
  m.step(3_000_000);
  m.cpu.pushKey(3);
  assert.match(m.until((s) => s.endsWith('pampa> '), LONG), /\^C\npampa> $/);
  assert.match(shown(m, 'ps'), IDLE);
  assert.equal(shown(m, 'mem').length > 0, true);
});

test('tubería: un programa no puede usar las de otro ni dejarlas tomadas', async () => {
  const m = await boot({ extra: EXTRA });
  // -1 al soltar o usar una que no existe; hay tres; ni su entrada ni su salida son tuberías.
  assert.equal(shown(m, 'abusa'), '-1 -1 -1 -1 1 2 3 -1 0 0 \n');
  // Terminó sin soltarlas, y quedaron libres igual.
  assert.equal(shown(m, 'abusa'), '-1 -1 -1 -1 1 2 3 -1 0 0 \n');
  assert.match(shown(m, 'ls | cat | cat | wc'), / lineas, /);
  // Adentro de una tubería, la de la shell no se le da a quien no la creó.
  assert.equal(shown(m, 'ajeno | cat'), 'no pudo');
  assert.match(shown(m, 'ps'), IDLE);
});

test('tubería: un proceso en segundo plano sigue escribiendo en la consola mientras corre una', async () => {
  const m = await boot({ prepare: withFiles });
  m.command('bg contar');
  assert.match(shown(m, 'cat largo | wc'), /120 lineas, /);
  m.until(() => /\] cuenta 5\n/.test(m.out), LONG);
  assert.match(m.out, /\[pid 2\] cuenta 1\n/);
});
