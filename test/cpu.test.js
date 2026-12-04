import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assemble } from '../src/asm.js';
import { CPU } from '../src/cpu.js';

function run(source, cycles = 100_000) {
  const cpu = new CPU({ memSize: 1 << 16 });
  cpu.loadImage(assemble(source).bytes);
  cpu.run(cycles);
  return cpu;
}

test('suma del 1 al 10 con un bucle', () => {
  const cpu = run(`
      LI r1, 0
      LI r2, 1
  loop:
      ADD r1, r1, r2
      ADDI r2, r2, 1
      CMPI r2, 10
      JLE loop
      HALT
  `);
  assert.equal(cpu.halted, true);
  assert.equal(cpu.panic, null);
  assert.equal(cpu.r[1], 55);
});

test('aritmética, desplazamientos y comparaciones con y sin signo', () => {
  const cpu = run(`
      LI r1, -7
      LI r2, 2
      DIV r3, r1, r2        ; -3
      MOD r4, r1, r2        ; -1
      MUL r5, r1, r2        ; -14
      SHR r6, r1, r2        ; 0x3FFFFFFE
      SAR r7, r1, r2        ; -2
      LI r8, 0
      CMPI r1, 1
      JGE fin               ; -7 < 1 con signo: no salta
      ADDI r8, r8, 1
      CMPI r1, 1
      JLTU fin              ; sin signo -7 es enorme: no salta
      ADDI r8, r8, 1
  fin:
      HALT
  `);
  assert.deepEqual([...cpu.r.slice(3, 9)], [-3, -1, -14, 0x3ffffffe, -2, 2]);
});

test('pila, llamadas y memoria', () => {
  const cpu = run(`
      LI sp, 0x1000
      LI r1, 5
      CALL doble
      LI r2, dato
      SW r1, [r2]
      LB r3, [r2+0]
      LW r4, [r2-4+4]
      HALT
  doble:
      PUSH r1
      ADD r1, r1, r1
      POP r5
      RET
  dato: .word 0
  `);
  assert.equal(cpu.r[1], 10);
  assert.equal(cpu.r[3], 10);
  assert.equal(cpu.r[4], 10);
  assert.equal(cpu.r[5], 5);
  assert.equal(cpu.r[14], 0x1000);
});

test('una falla en modo kernel detiene la máquina con un mensaje', () => {
  const cpu = run(`
      LI r1, 0
      LI r2, 0
      DIV r3, r1, r2
      HALT
  `);
  assert.equal(cpu.halted, true);
  assert.match(cpu.panic, /falla 6/);
});

test('el ensamblador avisa la línea de un error', () => {
  assert.throws(() => assemble('NOP\nSALTAR r1\n'), /línea 2: instrucción desconocida/);
  assert.throws(() => assemble('JMP nada\n'), /símbolo no definido "nada"/);
  assert.throws(() => assemble('ADD r1, r2\n'), /lleva 3 operando/);
});

test('directivas de datos y expresiones', () => {
  const { bytes, symbols } = assemble(`
  .equ N, 3
  a:  .byte 1, 'A', N*2+1
      .align 4
  b:  .word b, 0x10 - (2 + 1)
  c:  .asciz "hi\\n"
  `);
  assert.deepEqual([...bytes.slice(0, 3)], [1, 65, 7]);
  assert.equal(symbols.b, 4);
  assert.deepEqual([...bytes.slice(4, 12)], [4, 0, 0, 0, 13, 0, 0, 0]);
  assert.deepEqual([...bytes.slice(12)], [104, 105, 10, 0]);
});
