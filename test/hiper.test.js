// El hipervisor (os/hiper.asm): varios PampaOS invitados en una sola máquina.

import test from 'node:test';
import assert from 'node:assert/strict';
import { boot, bootHyper } from './helpers.js';
import { assemble } from '../src/asm.js';
import { HYPER } from '../src/build.js';
import { CPU } from '../src/cpu.js';
import { CAUSE, CR, CYCLES_PER_MS, PAD, STATUS } from '../src/isa.js';

const GMEM = HYPER.GUEST_MEM;
const ms = (m, n) => m.step(n * CYCLES_PER_MS);
const type = (m, line) => {
  m.mark = m.out.length;
  for (const ch of line + '\n') m.cpu.pushKey(ch.charCodeAt(0));
};
const prompt = (s) => s.endsWith('pampa> ');

// ---------------------------------------------------------------
// El procesador: el bit que atrapa WFI
// ---------------------------------------------------------------

test('procesador: con el bit TW un WFI en modo usuario es una falla; sin él, o en modo kernel, espera', () => {
  const source = (estatus) => `
        LI r1, trap
        MTC ivt, r1
        LI r1, user
        MTC epc, r1
        LI r1, 0x10000
        MTC limit, r1
        LI r1, ${estatus}
        MTC estatus, r1
        IRET
    user:
        WFI
        LI r5, 77
    spin:
        JMP spin
    trap:
        MFC r6, cause
        MFC r7, epc
        HALT
  `;
  const run = (estatus) => {
    const cpu = new CPU({ memSize: 1 << 16 });
    const { bytes, symbols } = assemble(source(estatus));
    cpu.loadImage(bytes);
    cpu.run(10_000);
    return { cpu, symbols };
  };
  const trapped = run(STATUS.USER | STATUS.TW);
  assert.equal(trapped.cpu.halted, true);
  assert.equal(trapped.cpu.r[6], CAUSE.ILLEGAL);
  assert.equal(trapped.cpu.r[7], trapped.symbols.user);
  assert.equal(trapped.cpu.cr[CR.badaddr], trapped.symbols.user);

  const waits = run(STATUS.USER);
  assert.equal(waits.cpu.halted, false);
  assert.equal(waits.cpu.waiting, true);

  // En modo kernel el bit no cambia nada.
  const cpu = new CPU({ memSize: 1 << 16 });
  cpu.loadImage(assemble('LI r1, 4\nMTC status, r1\nWFI\nHALT').bytes);
  cpu.run(10_000);
  assert.equal(cpu.halted, false);
  assert.equal(cpu.waiting, true);
});

// ---------------------------------------------------------------
// Dos PampaOS
// ---------------------------------------------------------------

test('hipervisor: arrancan dos PampaOS sin modificar, cada uno con su consola, su disco y sus procesos', async () => {
  const m = await bootHyper();
  assert.match(m.out, /^Hipervisor de PampaOS: 2 invitados de 4 MB\. Se ve el 1\.\nPampaOS 0\.7 - kernel P32\n/);
  assert.match(m.command('hola'), /Hola desde un proceso de usuario/);
  m.command('escribir secreto esto es del invitado uno');
  assert.match(m.command('cat secreto'), /esto es del invitado uno/);
  assert.match(m.command('bg bucle'), /pid 2/);
  assert.match(m.command('ps'), /bucle/);

  // El otro arranco a la par; lo que escribio mientras no se lo veia aparece ahora.
  const seen = m.swap();
  assert.match(seen, /\[invitado 2\]\n/);
  assert.match(m.until(prompt), /\[invitado 2\]\nPampaOS 0\.7 - kernel P32\nEscribi 'ayuda' para ver los comandos\.\npampa> $/);
  assert.match(m.command('cat secreto'), /no se pudo abrir|no existe/);
  assert.doesNotMatch(m.command('ls'), /secreto/);
  assert.doesNotMatch(m.command('ps'), /bucle/);
  m.command('escribir otro esto es del dos');
  assert.match(m.command('fib', 400_000_000), /\n0 1 1 2 3 5 8 13 21 34 55 89 144 233 377 610 987 1597 2584 4181 \n/);

  m.swap();
  assert.match(m.command('ls'), /secreto/);
  assert.doesNotMatch(m.command('ls'), /otro /);
  assert.match(m.command('ps'), /bucle/);
  assert.notDeepEqual(Buffer.from(m.disks[0]), Buffer.from(m.disks[1]));
  assert.equal(m.cpu.halted, false);
});

test('hipervisor: lo que un invitado escribe mientras no se lo ve queda guardado y aparece al volver', async () => {
  const duerme = String.raw`func principal() { dormir(400); escribir("desperte\n"); }`;
  const m = await bootHyper({ pampa: { duerme } });
  type(m, 'duerme');
  ms(m, 20);
  m.swap();
  m.until(prompt);
  assert.match(m.command('hola'), /Hola/);
  ms(m, 800);
  assert.doesNotMatch(m.out.slice(m.out.lastIndexOf('[invitado 2]')), /desperte/);
  const back = m.swap();
  m.until(prompt);
  assert.match(m.out.slice(m.out.lastIndexOf('[invitado 1]')), /^\[invitado 1\]\ndesperte\npampa> $/);
  assert.ok(back.includes('[invitado 1]\n'));
});

// Las mismas órdenes, en una máquina sola y adentro de un invitado.
const SCRIPT = [
  'ayuda', 'ls', 'hola', 'fib', 'primos', 'contar', 'escribir nota uno dos  tres', 'cat nota', 'cp nota otra',
  'wc otra', 'rm nota', 'df', 'crash', 'cero', 'privada', 'ps', 'mem', 'resumen otra',
  'cifra cerrar mate otra otra.cif', 'cifra abrir mate otra.cif otra2', 'cat otra2', 'cifra abrir malo otra.cif x',
  'bd crear gente nombre edad', 'bd agregar gente Ana 31', 'bd agregar gente Luis 27', 'bd ver gente donde edad \\> 30',
  'vc', 'paq lista', 'paq instalar juegos', 'ls', 'navegador 2/', 'noexiste',
  'ls | wc', 'cat otra2 | cat | wc', 'ls | noexiste',
  'mkdir docs', 'escribir docs/nota adentro', 'cd docs', 'ls | wc', 'mv nota /nota2', 'cd /', 'rm docs', 'ls',
  'hola > saludo', 'wc < saludo', 'q=saludo', 'cat $q | wc', 'vars',
  'hola >> saludo', 'wc < saludo',
];
const EXTRA = {
  cero: String.raw`func principal() { var a = 0; escribir("divido\n"); escribir_num(7 / a); escribir("no\n"); }`,
  privada: String.raw`func principal() { escribir("leo un dispositivo\n"); escribir_num(byte(0 - 65536, 0)); escribir("no\n"); }`,
};

test('hipervisor: un invitado responde igual, letra por letra, que la máquina sola', async () => {
  const bare = await boot({ pampa: EXTRA });
  const guest = await bootHyper({ pampa: EXTRA });
  for (const line of SCRIPT) {
    const want = bare.command(line, 400_000_000);
    const got = guest.command(line, 1_500_000_000);
    assert.equal(got, want, `"${line}" dio otra cosa adentro del invitado`);
  }
});

test('hipervisor: los dos invitados trabajan a la vez y Ctrl+C corta solo en el que se ve', async () => {
  const m = await bootHyper();
  type(m, 'bucle');
  ms(m, 50);
  m.swap();
  m.until(prompt);
  assert.match(m.command('primos', 600_000_000), /2 3 5 7 11 13/);
  type(m, 'bucle');
  ms(m, 50);
  m.swap(); // el 1 sigue en su bucle
  m.cpu.pushKey(3);
  m.until(prompt);
  assert.match(m.command('hola', 200_000_000), /Hola/);
  m.swap(); // y el 2 en el suyo: el Ctrl+C no era para el
  ms(m, 100);
  assert.ok(!prompt(m.out));
  m.cpu.pushKey(3);
  m.until(prompt);
  assert.match(m.command('hola'), /Hola/);
});

test('hipervisor: la pantalla y el mando son del invitado que se ve', async () => {
  const m = await bootHyper();
  const tero = () => {
    const s = m.cpu.screen;
    const i = s ? s.indexOf(7) : -1;
    return i < 0 ? null : i % 320;
  };
  type(m, 'tero');
  m.until('Esc sale\n', 400_000_000);
  ms(m, 300);
  const x0 = tero();
  assert.ok(x0 !== null, 'el juego del invitado 1 no se ve en la pantalla real');
  assert.ok(m.cpu.frames > 3);
  m.cpu.setPad(PAD.LEFT);
  ms(m, 400);
  m.cpu.setPad(0);
  assert.ok(tero() < x0, 'el mando no le llego');

  // Se pasa a ver el 2: pantalla de texto, y el mando ya no es del juego.
  m.swap();
  assert.equal(m.cpu.screen, null);
  m.until(prompt);
  m.cpu.setPad(PAD.QUIT);
  ms(m, 400);
  m.cpu.setPad(0);
  assert.match(m.command('hola'), /Hola/);

  // De vuelta en el 1, el juego sigue ahi.
  m.swap();
  ms(m, 200);
  assert.ok(tero() !== null, 'al volver al invitado 1 no volvio su pantalla');
  m.cpu.setPad(PAD.QUIT);
  m.until(prompt);
  m.cpu.setPad(0);
  ms(m, 50);
  assert.equal(m.cpu.screen, null);
  assert.match(m.out, /tero: juntaste \d+ huevos\npampa> $/);
});

test('hipervisor: si el kernel de un invitado se rompe, se detiene ese solo y el aviso dice dónde', async () => {
  const m = await bootHyper();
  m.command('hola');
  // Le pisan al invitado 1 su manejador de trampas.
  const at = GMEM + m.system.symbols.trap;
  m.cpu.m8.fill(0xff, at, at + 64);
  ms(m, 20);
  assert.match(m.out, /\n\[el invitado 1 se detuvo: instruccion invalida en su kernel, pc=0x[0-9a-f]{8} dir=0x[0-9a-f]{8}\]\n/);
  const pc = Number.parseInt(/pc=0x([0-9a-f]{8})/.exec(m.out)[1], 16);
  assert.equal(pc, m.system.symbols.trap);
  assert.equal(m.cpu.halted, false);
  m.swap();
  m.until(prompt);
  assert.match(m.command('fib', 400_000_000), /4181/);
  // Las teclas para el que ya no esta no rompen nada.
  m.swap();
  for (const ch of 'hola\n') m.cpu.pushKey(ch.charCodeAt(0));
  ms(m, 50);
  m.swap();
  assert.match(m.command('hola'), /Hola/);
});

// ---------------------------------------------------------------
// Invitados hechos a mano
// ---------------------------------------------------------------

const PRELUDE = `
.equ CONSOLE, 0xFFFF0000
_start:
    LI sp, stack_top
    LI r1, trap
    MTC ivt, r1
    JMP main
trap:                         ; escribe T y la causa, y para la maquina
    LI r2, CONSOLE
    LI r1, 84
    SW r1, [r2]
    MFC r1, cause
    ADDI r1, r1, 48
    SW r1, [r2]
    HALT
putc:
    LI r2, CONSOLE
    SW r1, [r2]
    RET
main:
`;
const TAIL = `
.align 4
buf:   .space 512
stack: .space 256
stack_top:
`;
const guestImage = (body) => assemble(PRELUDE + body + TAIL).bytes;

// Arranca con un invitado hecho a mano en el lugar del 1 y PampaOS en el 2,
// lo deja correr, y revisa que al 2 y al hipervisor no les paso nada.
async function hostile(body, { run = 100, check = () => {} } = {}) {
  const image = body instanceof Uint8Array ? body : guestImage(body);
  const m = await bootHyper({ guests: [image, 'pampaos'] });
  const disk = Buffer.from(m.disks[1]);
  ms(m, run);
  check(m);
  assert.equal(m.cpu.halted, false, `la máquina se detuvo: ${m.cpu.panic}`);
  const first = m.out;
  m.swap();
  m.until(prompt);
  assert.match(m.command('hola', 200_000_000), /Hola desde un proceso de usuario/);
  assert.match(m.command('fib', 600_000_000), /4181/);
  // El codigo del kernel del otro invitado y el del hipervisor siguen intactos.
  const code = m.system.symbols.cur_pcb;
  assert.deepEqual(Buffer.from(m.cpu.m8.subarray(2 * GMEM, 2 * GMEM + code)), Buffer.from(m.system.image.subarray(0, code)));
  const hcode = m.hyper.symbols.cur;
  assert.deepEqual(Buffer.from(m.cpu.m8.subarray(0, hcode)), Buffer.from(m.hyper.image.subarray(0, hcode)));
  assert.deepEqual(Buffer.from(m.disks[1]), disk);
  return first;
}

const USER = `
    LI r1, user
    MTC epc, r1
    LI r1, 2
    MTC estatus, r1
    IRET
`;

test('invitado hostil: una ventana de usuario más grande que su memoria no llega a la del vecino', async () => {
  const out = await hostile(`
    LI r1, 0
    MTC base, r1
    LI r1, -1
    MTC limit, r1
    ${USER}
user:
    LI r1, 0x400100           ; justo despues de su tramo: el kernel del vecino
    LI r2, 0x41414141
    SW r2, [r1]
    LI r1, 0x7FFFFFF0
    SW r2, [r1]
    SYSCALL
  `);
  assert.match(out, /T5\n\[el invitado 1 se detuvo: su kernel paro la maquina \(HALT\)/);
});

test('invitado hostil: bases que dan la vuelta a los 32 bits', async () => {
  for (const [base, limit] of [['0xFFFFF000', '0x100000'], ['0x400000', '0x1000'], ['0x3FFFFC', '-1'], ['-4', '-1']]) {
    const out = await hostile(`
    LI r1, ${base}
    MTC base, r1
    LI r1, ${limit}
    MTC limit, r1
    LI r1, 4
    MTC epc, r1
    LI r1, 2
    MTC estatus, r1
    IRET
    `);
    assert.match(out, /T5\n\[el invitado 1 se detuvo/, `base ${base}, limit ${limit}`);
  }
});

test('invitado hostil: pedidos de disco fuera de su tramo o de su memoria', async () => {
  const cmd = (sector, addr, c) => `
    LI r1, 0xFFFF0020
    LI r2, ${sector}
    SW r2, [r1]
    LI r1, 0xFFFF0024
    LI r2, ${addr}
    SW r2, [r1]
    LI r1, 0xFFFF0028
    LI r2, ${c}
    SW r2, [r1]
    LI r1, 0xFFFF002C
    LW r1, [r1]
    ADDI r1, r1, 48
    CALL putc
  `;
  const out = await hostile(`
    ${cmd(2048 + 3, 'buf', 2)}
    ${cmd(2048, 'buf', 1)}
    ${cmd(-1, 'buf', 2)}
    ${cmd(4095, 'buf', 2)}
    ${cmd(0, '0x400000', 2)}
    ${cmd(0, '0x3FFE01', 2)}
    ${cmd(0, '-512', 1)}
    ${cmd(0, '0x800000', 2)}
    ${cmd(0, 'buf', 7)}
    ${cmd(0, 'buf', 1)}
    ${cmd(2047, '0x3FFE00', 2)}
    LI r1, 0xFFFF0030
    LW r1, [r1]
    CMPI r1, 2048
    JNE main
    LI r1, 33
    CALL putc
    HALT
  `);
  assert.match(out, /\n11111111100!\n\[el invitado 1 se detuvo/);
});

test('invitado hostil: una pantalla apuntada fuera de su memoria no se muestra', async () => {
  await hostile(`
    LI r1, 0xFFFF0044
    LI r2, 0x3F0601
    SW r2, [r1]
    LI r1, 0xFFFF0040
    LI r2, 1
    SW r2, [r1]
    LI r1, 0xFFFF0048
    SW r2, [r1]
    LI r1, 0xFFFF0044
    LI r2, 0x400000
    SW r2, [r1]
    LI r2, -64000
    SW r2, [r1]
    LI r1, 97
    CALL putc
spin:
    JMP spin
  `, { check: (m) => { assert.match(m.out, /a$/); assert.equal(m.cpu.screen, null); } });

  // Y una bien apuntada si: muestra su memoria, no la de otro.
  await hostile(`
    LI r1, 0x3F0000
    LI r2, 0x09090909
    SW r2, [r1]
    LI r1, 0xFFFF0044
    LI r2, 0x3F0000
    SW r2, [r1]
    LI r1, 0xFFFF0040
    LI r2, 1
    SW r2, [r1]
spin:
    JMP spin
  `, { check: (m) => { assert.equal(m.cpu.videoAddr, GMEM + 0x3f0000); assert.equal(m.cpu.screen[0], 9); } });
});

test('invitado hostil: manejador de trampas o dirección de vuelta disparatados', async () => {
  let out = await hostile(`
    LI r1, 0x12345679
    MTC ivt, r1
    SYSCALL
  `);
  assert.match(out, /\[el invitado 1 se detuvo: su kernel salto fuera de su memoria, pc=0x12345679/);
  out = await hostile(`
    LI r1, 0x00500000
    MTC ivt, r1
    SYSCALL
  `);
  assert.match(out, /\[el invitado 1 se detuvo: acceso invalido a memoria en su kernel, pc=0x00500000/);
  out = await hostile(`
    LI r1, 0xFFFFFFF0
    MTC epc, r1
    LI r1, 0
    MTC estatus, r1
    IRET
  `);
  assert.match(out, /\[el invitado 1 se detuvo: acceso invalido a memoria en su kernel, pc=0xfffffff0/);
  out = await hostile(`
    LI r1, 0x3FFFFC
    JR r1
  `);
  assert.match(out, /\[el invitado 1 se detuvo/);
});

test('invitado hostil: la pila en la zona de dispositivos, escrituras fuera de su memoria y divisiones por cero', async () => {
  let out = await hostile(`
    LI sp, 0xFFFF0004
    PUSH r1
  `);
  assert.match(out, /\[el invitado 1 se detuvo: acceso invalido a memoria en su kernel/);
  out = await hostile(`
    LI sp, 0xFFFF0008
    CALL putc
  `);
  assert.match(out, /\[el invitado 1 se detuvo: acceso invalido a memoria en su kernel/);
  out = await hostile(`
    LI r1, 0x400000
    SW r1, [r1]
  `);
  assert.match(out, /\[el invitado 1 se detuvo: acceso invalido a memoria en su kernel, pc=0x[0-9a-f]+ dir=0x00400000\]/);
  out = await hostile(`
    LI r1, 0
    DIV r2, r1, r1
  `);
  assert.match(out, /\[el invitado 1 se detuvo: division por cero en su kernel/);
  out = await hostile(`
    .word 0xEE000000
  `);
  assert.match(out, /\[el invitado 1 se detuvo: instruccion invalida en su kernel/);
});

test('invitado hostil: un bucle sin interrupciones no le saca el procesador al vecino', async () => {
  await hostile(`
spin:
    JMP spin
  `);
  // Tampoco uno que espera para siempre con las interrupciones apagadas.
  await hostile(`
    WFI
    LI r1, 33
    CALL putc
  `, { check: (m) => assert.doesNotMatch(m.out, /!/) });
});

test('invitado hostil: basura en lugar de un kernel', async () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const image = new Uint8Array(4096);
    let x = seed * 2654435761;
    for (let i = 0; i < image.length; i++) {
      x = (Math.imul(x, 1103515245) + 12345) >>> 0;
      // La mitad de las veces, un codigo de operacion que existe.
      image[i] = i % 4 === 3 && (x & 0x100) ? (x >>> 16) % 42 : x >>> 24;
    }
    await hostile(image, { run: 30 });
  }
});

test('invitado hostil: llenar la consola sin que lo vean, y todos los registros de control', async () => {
  const m = await bootHyper({ guests: [guestImage(`
    LI r5, 0                  ; los 16 registros de control se dejan escribir y leer
    LI r6, 0
cr_loop:
    LI r1, 0x5A5A0000
    MTC s1, r1
    MFC r2, s1
    CMP r1, r2
    JNE bad
    LI r4, 3000000            ; hace tiempo hasta que dejen de mirarlo
wait:
    ADDI r4, r4, -1
    CMPI r4, 0
    JGT wait
    LI r4, 10000
flood:
    LI r1, 120
    CALL putc
    ADDI r4, r4, -1
    CMPI r4, 0
    JGT flood
    LI r1, 70
    CALL putc
    LI r1, 73
    CALL putc
    LI r1, 78
    CALL putc
spin:
    JMP spin
bad:
    HALT
  `), 'pampaos'] });
  m.swap();
  m.until(prompt);
  ms(m, 1500);
  assert.match(m.command('hola'), /Hola/);
  const back = m.swap();
  ms(m, 50);
  const shown = m.out.slice(m.out.lastIndexOf('[invitado 1]\n') + 13);
  assert.equal(shown, `${'x'.repeat(2045)}FIN`);
  assert.ok(back.includes('[invitado 1]\n'));
  assert.equal(m.cpu.halted, false);
  m.swap();
  assert.match(m.command('fib', 600_000_000), /4181/);
});

test('hipervisor: una lluvia de teclas llena la cola del invitado y no pasa nada más', async () => {
  const m = await bootHyper();
  for (let i = 0; i < 500; i++) m.cpu.pushKey(97);
  ms(m, 100);
  for (let k = 0; k < 8; k++) {
    for (let i = 0; i < 20; i++) m.cpu.pushKey(8);
    ms(m, 30);
  }
  assert.match(m.command('hola'), /Hola/);
  m.swap();
  m.until(prompt);
  assert.match(m.command('hola'), /Hola/);
});

// ---------------------------------------------------------------
// Lo mismo en la máquina sola y adentro de un invitado
// ---------------------------------------------------------------

// Un kernel mínimo que prueba una por una las cosas que el hipervisor emula
// y escribe lo que ve. Tiene que escribir lo mismo corriendo solo.
const TRACE = `
.equ CONSOLE, 0xFFFF0000
_start:
    LI sp, stack_top
    LI r1, trap
    MTC ivt, r1
    MFC r1, status
    CALL hex
    LI r1, 5
    CMPI r1, 9
    MFC r1, status            ; las banderas de la comparacion
    CALL hex
    LI r1, 0x12345678
    MTC s1, r1
    MTC s0, r1
    MFC r1, s1
    CALL hex
    MFC r1, ivt
    LI r2, trap
    SUB r1, r1, r2
    CALL hex
    CALL nl

    LI r1, u_sys              ; una llamada al sistema, con banderas
    LI r2, 0x100
    LI r3, 2
    LI r4, t2
    JMP go_user
t2:
    LI r1, u_mem              ; escribe fuera de su limite
    LI r2, 0x100
    LI r3, 0x302
    LI r4, t3
    JMP go_user
t3:
    LI r1, u_div
    LI r2, 0x100
    LI r3, 2
    LI r4, t4
    JMP go_user
t4:
    LI r1, u_priv             ; una privilegiada en modo usuario
    LI r2, 0x100
    LI r3, 2
    LI r4, t5
    JMP go_user
t5:
    LI r1, u_bad              ; una instruccion que no existe
    LI r2, 0x100
    LI r3, 2
    LI r4, t6
    JMP go_user
t6:
    LI r1, u_mmio             ; un proceso que quiere tocar un dispositivo
    LI r2, 0x100
    LI r3, 2
    LI r4, t7
    JMP go_user
t7:
    LI r1, 0x3FFFF8           ; codigo en las ultimas dos palabras de la memoria
    LI r2, 0x01000000
    SW r2, [r1]
    SW r2, [r1+4]
    LI r2, 0x100
    LI r3, 2
    LI r4, t8
    JMP go_user
t8:
    LI r1, 0xFFFFFF00         ; una base que no existe
    LI r2, 0x100
    LI r3, 2
    LI r4, t9
    JMP go_user
t9:
    LI r1, u_sys              ; un limite de cero
    LI r2, 0
    LI r3, 2
    LI r4, t10
    JMP go_user
t10:
    LI r1, u_odd              ; salta a una direccion impar
    LI r2, 0x100
    LI r3, 2
    LI r4, t11
    JMP go_user
t11:
    LI r1, quiet              ; desde aca solo la causa: el momento exacto cambia
    LI r2, 1
    SW r2, [r1]
    LI r1, 0xFFFF0010
    LI r2, 5000
    SW r2, [r1]
    LI r1, u_spin             ; el temporizador interrumpe un bucle
    LI r2, 0x100
    LI r3, 3
    LI r4, t12
    JMP go_user
t12:
    LI r1, u_wfi              ; y a un proceso que espera
    LI r2, 0x100
    LI r3, 3
    LI r4, t13
    JMP go_user
t13:
    LI r1, next               ; y al kernel que espera
    LI r2, t14
    SW r2, [r1]
    LI r1, 1
    MTC status, r1
    WFI
    NOP
    NOP
t14:
    MFC r1, estatus
    LI r2, 3
    AND r1, r1, r2
    CALL hex
    LI r1, 0xFFFF0010
    LW r1, [r1]               ; el temporizador se deja leer
    CALL hex
    LI r1, 0xFFFF0010
    LI r2, 0
    SW r2, [r1]
    CALL nl

    LI r1, 0xFFFF0004         ; teclado vacio
    LW r1, [r1]
    CALL hex
    LI r1, 0xFFFF0008
    LW r1, [r1]
    CALL hex
    LI r1, 0xFFFF0008
    LB r1, [r1]               ; leido de a un byte
    CALL hex
    LI r1, 0xFFFF0030         ; tamano del disco
    LW r1, [r1]
    CALL hex
    LI r1, 0xFFFF0F00         ; un registro que no existe
    LW r1, [r1]
    CALL hex
    LI r1, 0xFFFF0060         ; sin red
    LW r1, [r1]
    CALL hex
    CALL nl

    LI r1, 0xFFFF0020         ; lee el primer sector del disco
    LI r2, 0
    SW r2, [r1]
    LI r1, 0xFFFF0024
    LI r2, buf
    SW r2, [r1]
    LI r1, 0xFFFF0028
    LI r2, 1
    SW r2, [r1]
    LI r1, 0xFFFF002C
    LW r1, [r1]
    CALL hex
    LI r1, buf
    LW r1, [r1]
    CALL hex
    LI r1, buf                ; lo cambia, lo escribe en el ultimo sector y lo relee
    LI r2, 0x600DF00D
    SW r2, [r1]
    LI r1, 0xFFFF0020
    LI r2, 2047
    SW r2, [r1]
    LI r1, 0xFFFF0028
    LI r2, 2
    SW r2, [r1]
    LI r1, buf
    LI r2, 0
    SW r2, [r1]
    LI r1, 0xFFFF0028
    LI r2, 1
    SW r2, [r1]
    LI r1, buf
    LW r1, [r1]
    CALL hex
    LI r1, 0xFFFF0020         ; un sector que no existe
    LI r2, 2048
    SW r2, [r1]
    LI r1, 0xFFFF0028
    LI r2, 1
    SW r2, [r1]
    LI r1, 0xFFFF002C
    LW r1, [r1]
    CALL hex
    LI r1, 0xFFFF0020         ; un comando que no existe
    LI r2, 0
    SW r2, [r1]
    LI r1, 0xFFFF0028
    LI r2, 9
    SW r2, [r1]
    LI r1, 0xFFFF002C
    LW r1, [r1]
    CALL hex
    CALL nl

    LI r1, 0xFFFF0044         ; la pantalla
    LI r2, 0x3F0000
    SW r2, [r1]
    LW r1, [r1]
    CALL hex
    LI r1, 0xFFFF0040
    LI r2, 1
    SW r2, [r1]
    LW r1, [r1]
    CALL hex
    LI r1, 0xFFFF0040
    LI r2, 5
    SW r2, [r1]
    LW r1, [r1]
    CALL hex
    LI r1, 0xFFFF0048
    LI r2, 1
    SB r2, [r1]               ; escrito de a un byte
    LW r1, [r1]
    CALL hex
    LI r1, 0xFFFF0048
    LI r2, 0
    SW r2, [r1]
    LW r1, [r1]
    CALL hex
    CALL nl
    LI r1, 70
    CALL putc
    LI r1, 73
    CALL putc
    LI r1, 78
    CALL putc
    CALL nl
    HALT

; Pasa a modo usuario: r1 = base, r2 = limite, r3 = status, r4 = por donde
; sigue el kernel despues de la trampa.
go_user:
    MTC base, r1
    MTC limit, r2
    MTC estatus, r3
    LI r1, next
    SW r4, [r1]
    LI r1, 0
    MTC epc, r1
    LI r1, 0
    LI r2, 0
    LI r3, 0
    LI r4, 0
    IRET

trap:
    LI sp, stack_top
    MFC r1, cause
    CALL hex
    LI r1, quiet
    LW r1, [r1]
    CMPI r1, 0
    JNE trap_end
    MFC r1, epc
    CALL hex
    MFC r1, estatus
    CALL hex
    MFC r1, badaddr
    CALL hex
    MFC r1, status
    CALL hex
trap_end:
    CALL nl
    LI r1, next
    LW r1, [r1]
    JR r1

putc:
    LI r2, CONSOLE
    SW r1, [r2]
    RET
nl:
    LI r1, 10
    JMP putc
hex:
    LI r2, CONSOLE
    LI r3, 28
hex_loop:
    SHR r4, r1, r3
    LI r5, 15
    AND r4, r4, r5
    CMPI r4, 10
    JLT hex_digit
    ADDI r4, r4, 39
hex_digit:
    ADDI r4, r4, 48
    SW r4, [r2]
    ADDI r3, r3, -4
    CMPI r3, 0
    JGE hex_loop
    LI r4, 32
    SW r4, [r2]
    RET

.align 4
u_sys:
    LI r1, 7
    CMPI r1, 7
    SYSCALL
.align 4
u_mem:
    LI r1, 0x5000
    SW r1, [r1]
.align 4
u_div:
    LI r1, 1
    LI r2, 0
    DIV r1, r1, r2
.align 4
u_priv:
    NOP
    MFC r1, status
.align 4
u_bad:
    NOP
    NOP
    .word 0xEE000000
.align 4
u_mmio:
    LI r1, 0xFFFF0000
    LW r2, [r1]
.align 4
u_odd:
    LI r1, 0x22
    JR r1
.align 4
u_spin:
    ADDI r1, r1, 1
    JMP 0
.align 4
u_wfi:
    WFI
    JMP 0

.align 4
next:  .word 0
quiet: .word 0
buf:   .space 512
stack: .space 256
stack_top:
`;

test('hipervisor: un kernel de prueba ve exactamente lo mismo adentro de un invitado que en la máquina sola', async () => {
  const image = assemble(TRACE).bytes;
  const m = await bootHyper({ guests: [image, 'pampaos'] });

  let bare = '';
  const cpu = new CPU({ onConsole: (c) => { bare += String.fromCharCode(c); } });
  cpu.attachDisk(Uint8Array.from(m.disks[0]));
  cpu.loadImage(image);
  cpu.run(5_000_000);
  assert.equal(cpu.halted, true);
  assert.equal(cpu.panic, null);
  assert.match(bare, /FIN\n$/);
  assert.equal(bare.split('\n').length, 20);

  m.until('se detuvo', 100_000_000);
  const guest = m.out.slice(m.out.indexOf('\n') + 1, m.out.indexOf('\n[el invitado 1 se detuvo'));
  assert.equal(guest, bare);
  assert.match(m.out, /\[el invitado 1 se detuvo: su kernel paro la maquina \(HALT\)/);
  // El sector que escribio quedo en su tramo del disco y no en el del otro.
  assert.equal(m.disks[0][2047 * 512], 0x0d);
  assert.notEqual(m.disks[1][2047 * 512], 0x0d);
});

// ---------------------------------------------------------------
// Cuanto mas lento va un invitado
// ---------------------------------------------------------------

test('hipervisor: lo que cuesta correr adentro de un invitado queda dentro de lo medido', async (t) => {
  const measure = async (make) => {
    const m = await make();
    const cost = { arranque: m.cpu.cycles };
    for (const line of ['hola', 'fib', 'ls']) {
      const from = m.cpu.cycles;
      m.command(line, 900_000_000);
      cost[line] = m.cpu.cycles - from;
    }
    // El juego: cuantos cuadros muestra en dos segundos de la maquina.
    type(m, 'tero');
    while (m.cpu.frames < 1) m.step(10_000);
    const first = m.cpu.frames;
    ms(m, 2000);
    cost.cuadros = m.cpu.frames - first;
    return cost;
  };
  const alone = await measure(boot);
  const guest = await measure(bootHyper);
  // Cada entrada al kernel del invitado son unas diez trampas al hipervisor:
  // lo que mas se nota es un programa que escribe letra por letra (ls).
  const most = { arranque: 4, hola: 4, fib: 2.5, ls: 25 };
  for (const [what, limit] of Object.entries(most)) {
    const times = guest[what] / alone[what];
    t.diagnostic(`${what}: ${alone[what]} ciclos sola, ${guest[what]} de invitado (${times.toFixed(1)} veces)`);
    assert.ok(times < limit, `${what} tardo ${times.toFixed(1)} veces mas`);
  }
  t.diagnostic(`tero: ${alone.cuadros} cuadros en 2 s sola, ${guest.cuadros} de invitado`);
  assert.ok(guest.cuadros >= alone.cuadros * 0.9, `tero mostro ${guest.cuadros} cuadros y sola ${alone.cuadros}`);
});
