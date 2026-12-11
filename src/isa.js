// P32: arquitectura del conjunto de instrucciones de PampaOS.
//
// Cada instrucción ocupa una palabra de 32 bits:
//   [ opcode:8 | ra:4 | rb:4 | rc:4 | sin uso:12 ]
// Las que llevan un inmediato ('i') o una dirección de memoria ('m')
// van seguidas de una segunda palabra con el valor de 32 bits.
//
// Formato de operandos:
//   a, b, c  registros en los campos ra, rb, rc
//   i        inmediato de 32 bits (palabra extra)
//   m        memoria [rb + inmediato] (palabra extra)
//   x        registro de control (campo rb)
//
// El opcode es la posición en esta tabla; el emulador (cpu.js) usa los
// mismos números en su switch.

export const INSTR = [
  ['HALT', ''],     // 0  detiene la máquina (privilegiada)
  ['NOP', ''],      // 1
  ['MOV', 'ab'],    // 2  ra = rb
  ['LI', 'ai'],     // 3  ra = inmediato
  ['ADD', 'abc'],   // 4  ra = rb + rc
  ['SUB', 'abc'],   // 5
  ['MUL', 'abc'],   // 6
  ['DIV', 'abc'],   // 7  con signo; dividir por cero es una falla
  ['MOD', 'abc'],   // 8
  ['AND', 'abc'],   // 9
  ['OR', 'abc'],    // 10
  ['XOR', 'abc'],   // 11
  ['SHL', 'abc'],   // 12
  ['SHR', 'abc'],   // 13 desplazamiento lógico
  ['SAR', 'abc'],   // 14 desplazamiento aritmético
  ['ADDI', 'abi'],  // 15 ra = rb + inmediato
  ['LW', 'am'],     // 16 ra = palabra en memoria
  ['SW', 'am'],     // 17 memoria = ra (palabra)
  ['LB', 'am'],     // 18 ra = byte en memoria (sin signo)
  ['SB', 'am'],     // 19 memoria = byte bajo de ra
  ['CMP', 'ab'],    // 20 compara ra con rb y guarda las banderas
  ['CMPI', 'ai'],   // 21 compara ra con un inmediato
  ['JMP', 'i'],     // 22
  ['JEQ', 'i'],     // 23
  ['JNE', 'i'],     // 24
  ['JLT', 'i'],     // 25 con signo
  ['JGE', 'i'],     // 26
  ['JGT', 'i'],     // 27
  ['JLE', 'i'],     // 28
  ['JLTU', 'i'],    // 29 sin signo
  ['JGEU', 'i'],    // 30
  ['CALL', 'i'],    // 31 apila la dirección de retorno y salta
  ['CALLR', 'a'],   // 32 igual, pero el destino está en ra
  ['RET', ''],      // 33
  ['JR', 'a'],      // 34 salta a la dirección en ra
  ['PUSH', 'a'],    // 35
  ['POP', 'a'],     // 36
  ['SYSCALL', ''],  // 37 trampa hacia el kernel
  ['IRET', ''],     // 38 vuelve de una trampa (privilegiada)
  ['MFC', 'ax'],    // 39 ra = registro de control (privilegiada)
  ['MTC', 'xa'],    // 40 registro de control = ra (privilegiada)
  ['WFI', ''],      // 41 espera la próxima interrupción
];

export const OPCODE = new Map(INSTR.map(([name, fmt], op) => [name, { op, fmt }]));

// Registros de control.
export const CR = {
  status: 0,   // bit 0: interrupciones habilitadas; bit 1: modo usuario; bit 2: atrapar WFI; bits 8-10: banderas
  estatus: 1,  // copia de status al entrar a una trampa
  epc: 2,      // dirección a la que vuelve IRET
  cause: 3,    // motivo de la trampa
  ivt: 4,      // dirección del manejador de trampas
  base: 5,     // base de memoria del proceso en modo usuario
  limit: 6,    // tamaño de la memoria del proceso en modo usuario
  s0: 7,       // registros auxiliares para el kernel
  s1: 8,
  badaddr: 9,  // dirección que provocó una falla de memoria
};

export const CAUSE = { SYSCALL: 1, TIMER: 2, KEYBOARD: 3, ILLEGAL: 4, MEMORY: 5, DIVZERO: 6, NET: 7 };

// TW ("atrapar WFI"): con este bit, un WFI en modo usuario es una falla en vez
// de una espera. Lo usa el hipervisor para enterarse de que un invitado no
// tiene nada que hacer y darle el procesador a otro.
export const STATUS = { IE: 1, USER: 2, TW: 4, Z: 0x100, LT: 0x200, LTU: 0x400 };

// Dispositivos mapeados en memoria (solo accesibles en modo kernel).
export const MMIO = {
  BASE: 0xffff0000,
  CONSOLE: 0xffff0000,   // escribir: muestra un carácter
  KBD_DATA: 0xffff0004,  // leer: saca una tecla de la cola, o -1 si está vacía
  KBD_PEEK: 0xffff0008,  // leer: próxima tecla sin sacarla, o -1
  TIMER: 0xffff0010,     // escribir: período del temporizador en ciclos (0 lo apaga)
  CLOCK: 0xffff0014,     // leer: milisegundos desde que arrancó la máquina (el reloj de pared)
  DATE: 0xffff0018,      // leer: la fecha y la hora, en segundos desde 1970 en hora local (0 si la máquina no tiene calendario)
  // Disco de sectores de 512 bytes. Se cargan sector y dirección y después el
  // comando; la copia es inmediata y el resultado queda en DISK_STATUS.
  DISK_SECTOR: 0xffff0020, // escribir: número de sector
  DISK_ADDR: 0xffff0024,   // escribir: dirección física del búfer de 512 bytes
  DISK_CMD: 0xffff0028,    // escribir: 1 = leer del disco a memoria, 2 = escribir de memoria al disco
  DISK_STATUS: 0xffff002c, // leer: 0 = bien, 1 = error en el último comando
  DISK_SIZE: 0xffff0030,   // leer: cantidad de sectores (0 si no hay disco)
  // Pantalla de 320x200 píxeles, un byte por píxel (índice en la paleta).
  // La imagen vive en la memoria principal, donde diga VIDEO_ADDR.
  VIDEO_MODE: 0xffff0040,  // 0 = apagada, 1 = encendida
  VIDEO_ADDR: 0xffff0044,  // dirección física del primer píxel
  // Cuadro retenido: al escribir 1, la placa guarda la imagen de ese momento y
  // sigue mostrando esa hasta el próximo 1. Con 0 vuelve a mostrar la memoria
  // en vivo. Así un programa puede dibujar un cuadro entero sin que se vea a medias.
  VIDEO_SYNC: 0xffff0048,
  // Ratón: posición sobre la pantalla y botones (bit 0 = izquierdo, bit 1 = derecho).
  MOUSE_X: 0xffff0050,
  MOUSE_Y: 0xffff0054,
  MOUSE_BTN: 0xffff0058,
  // Mando: los botones que están apretados en este momento (ver PAD).
  PAD: 0xffff005c,

  // Placa de red. Una trama es un bloque de hasta 256 bytes; el primero dice
  // a qué máquina va. Cuando llega una, la placa interrumpe.
  NET_ADDR: 0xffff0060,    // leer: dirección de esta máquina en la red (0 = sin red)
  NET_TX_ADDR: 0xffff0064, // escribir: dirección física de la trama a enviar
  NET_TX_LEN: 0xffff0068,  // escribir: largo de la trama; al escribirlo sale
  NET_RX_LEN: 0xffff006c,  // leer: largo de la próxima trama recibida, o 0 si no hay
  NET_RX_ADDR: 0xffff0070, // escribir: dirección física donde copiarla; la saca de la cola
};

export const NET = { FRAME_MAX: 256, QUEUE: 16 };

export const VIDEO = { WIDTH: 320, HEIGHT: 200 };

// Botones del mando, un bit cada uno.
export const PAD = { LEFT: 1, RIGHT: 2, UP: 4, DOWN: 8, A: 16, B: 32, START: 64, QUIT: 128 };

// Sin un reloj de afuera, el tiempo de la máquina sale de sus ciclos, a este ritmo.
export const CYCLES_PER_MS = 15000;

export const SECTOR_SIZE = 512;

export const SP = 14; // r14 es el puntero de pila
