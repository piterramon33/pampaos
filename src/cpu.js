// Emulador del procesador P32 (ver isa.js para el conjunto de instrucciones).

import { CAUSE, CR, CYCLES_PER_MS, MMIO, NET, SECTOR_SIZE, SP, STATUS, VIDEO } from './isa.js';

const FLAGS = STATUS.Z | STATUS.LT | STATUS.LTU;
const TRAP_WFI = STATUS.USER | STATUS.TW;
const PEND_TIMER = 1;
const PEND_KBD = 2;
const PEND_NET = 4;

class Fault {
  set(cause, addr) {
    this.cause = cause;
    this.addr = addr;
    return this;
  }
}

export class CPU {
  // clock() da los milisegundos desde el arranque. Sin él, el tiempo sale de
  // los ciclos ejecutados: igual en cada corrida, como hace falta en las pruebas.
  // date() da la fecha: segundos desde 1970 en hora local. Sin él la máquina
  // no tiene calendario (0), y los archivos quedan sin fecha.
  constructor({ memSize = 4 << 20, onConsole = () => {}, clock = null, date = null } = {}) {
    this.clock = clock ?? (() => Math.floor(this.cycles / CYCLES_PER_MS));
    this.date = date ?? (() => 0);
    this.memSize = memSize;
    this.buffer = new ArrayBuffer(memSize);
    this.m8 = new Uint8Array(this.buffer);
    this.m32 = new Int32Array(this.buffer);
    this.dv = new DataView(this.buffer);
    this.r = new Int32Array(16);
    this.cr = new Int32Array(16);
    this.onConsole = onConsole;
    this.disk = null;            // Uint8Array con el contenido del disco
    this.onDiskWrite = () => {}; // aviso al anfitrión de que el disco cambió
    this.mouseX = 0;             // el ratón es del anfitrión: no cambia con reset()
    this.mouseY = 0;
    this.mouseButtons = 0;
    this.pad = 0;                // botones del mando apretados: también del anfitrión
    this.latched = new Uint8Array(VIDEO.WIDTH * VIDEO.HEIGHT); // el cuadro retenido
    this.netAddr = 0;            // la red también es del anfitrión
    this.netRx = [];             // tramas recibidas que el kernel todavía no leyó
    this.netTxAddr = 0;
    this.onNetSend = null;       // (trama) => la pone en el cable
    this._fault = new Fault();
    this.reset();
  }

  // Conecta un disco. Sobrevive a reset(), como un disco real a un reinicio.
  attachDisk(bytes) {
    this.disk = bytes;
  }

  // Llega una trama por el cable. Devuelve false si la placa no tenía lugar.
  netReceive(frame) {
    if (this.netRx.length >= NET.QUEUE) return false;
    this.netRx.push(frame.slice(0, NET.FRAME_MAX));
    this.pending |= PEND_NET;
    return true;
  }

  // El disco está en un estado coherente solo fuera del kernel: una tanda de
  // run() puede terminar en medio de una llamada al sistema.
  get diskSettled() {
    return this.halted || this.waiting || (this.status & STATUS.USER) !== 0;
  }

  // Los píxeles de la pantalla (un byte cada uno), o null si está apagada o
  // el kernel la apuntó fuera de la memoria.
  get screen() {
    const size = VIDEO.WIDTH * VIDEO.HEIGHT;
    const addr = this.videoAddr >>> 0;
    if (this.videoMode !== 1 || addr + size > this.memSize) return null;
    return this.videoSync ? this.latched : this.m8.subarray(addr, addr + size);
  }

  // Botones del mando que están apretados (bits de PAD).
  setPad(mask) {
    this.pad = mask & 0xff;
  }

  // Posición del ratón sobre la pantalla y botones apretados.
  setMouse(x, y, buttons) {
    this.mouseX = Math.max(0, Math.min(VIDEO.WIDTH - 1, x | 0));
    this.mouseY = Math.max(0, Math.min(VIDEO.HEIGHT - 1, y | 0));
    this.mouseButtons = buttons & 3;
  }

  reset() {
    this.m8.fill(0);
    this.r.fill(0);
    this.cr.fill(0);
    this.pc = 0;
    this.status = 0; // modo kernel, interrupciones apagadas
    this.pending = 0;
    this.waiting = false;
    this.halted = false;
    this.panic = null;
    this.cycles = 0;
    this.instructions = 0;
    this.frames = 0;       // cuadros que el programa mando mostrar
    this.timerPeriod = 0;
    this.nextTimer = 0;
    this.keys = [];
    this.diskSector = 0;
    this.diskAddr = 0;
    this.diskStatus = 0;
    this.videoMode = 0;
    this.videoAddr = 0;
    this.videoSync = false;
  }

  // Ejecuta un comando de disco. Nunca lanza: un pedido inválido deja
  // DISK_STATUS en 1 para que el kernel lo vea.
  _diskCommand(cmd) {
    const disk = this.disk;
    const sector = this.diskSector >>> 0;
    const addr = this.diskAddr >>> 0;
    this.diskStatus = 1;
    if (!disk || (cmd !== 1 && cmd !== 2)) return;
    if (sector >= Math.floor(disk.length / SECTOR_SIZE)) return;
    if (addr + SECTOR_SIZE > this.memSize) return;
    const at = sector * SECTOR_SIZE;
    if (cmd === 1) {
      this.m8.set(disk.subarray(at, at + SECTOR_SIZE), addr);
    } else {
      disk.set(this.m8.subarray(addr, addr + SECTOR_SIZE), at);
      this.onDiskWrite(sector);
    }
    this.diskStatus = 0;
  }

  loadImage(bytes, addr = 0) {
    this.m8.set(bytes, addr);
  }

  pushKey(code) {
    // Ctrl+C (código 3) se adelanta a las teclas pendientes para que el
    // kernel pueda cortar un programa aunque haya otras sin leer.
    if (code === 3) this.keys.unshift(3);
    else this.keys.push(code & 0xff);
    this.pending |= PEND_KBD;
  }

  // Ejecuta hasta `budget` ciclos. Devuelve los ciclos consumidos.
  run(budget) {
    const start = this.cycles;
    const end = start + budget;
    while (this.cycles < end && !this.halted) {
      try {
        this._loop(end);
      } catch (e) {
        if (!(e instanceof Fault)) throw e;
        this._raise(e);
      }
    }
    return this.cycles - start;
  }

  _raise(f) {
    if (!(this.status & STATUS.USER)) {
      // Una falla dentro del kernel no tiene quién la atienda.
      this.halted = true;
      this.panic = `falla ${f.cause} en modo kernel, pc=0x${(this.pc >>> 0).toString(16)}, dir=0x${(f.addr >>> 0).toString(16)}`;
      return;
    }
    this.cr[CR.badaddr] = f.addr;
    this._trap(f.cause, this.pc);
  }

  _trap(cause, epc) {
    this.cr[CR.estatus] = this.status;
    this.cr[CR.epc] = epc;
    this.cr[CR.cause] = cause;
    this.status &= ~(STATUS.IE | STATUS.USER);
    this.pc = this.cr[CR.ivt];
  }

  // Traduce una dirección virtual a física y valida el acceso.
  _phys(addr, size) {
    let p = addr >>> 0;
    if (this.status & STATUS.USER) {
      if (p + size > (this.cr[CR.limit] >>> 0)) throw this._fault.set(CAUSE.MEMORY, addr);
      p += this.cr[CR.base] >>> 0;
    } else if (p >= MMIO.BASE) {
      return p;
    }
    if (p + size > this.memSize) throw this._fault.set(CAUSE.MEMORY, addr);
    return p;
  }

  _fetch(addr) {
    if (addr & 3) throw this._fault.set(CAUSE.ILLEGAL, addr);
    let p = addr >>> 0;
    if (this.status & STATUS.USER) {
      if (p + 4 > (this.cr[CR.limit] >>> 0)) throw this._fault.set(CAUSE.MEMORY, addr);
      p += this.cr[CR.base] >>> 0;
    }
    if (p + 4 > this.memSize) throw this._fault.set(CAUSE.MEMORY, addr);
    return this.m32[p >> 2];
  }

  _load32(addr) {
    const p = this._phys(addr, 4);
    if (p >= MMIO.BASE) return this._mmioRead(p);
    return p & 3 ? this.dv.getInt32(p, true) : this.m32[p >> 2];
  }

  _store32(addr, value) {
    const p = this._phys(addr, 4);
    if (p >= MMIO.BASE) return this._mmioWrite(p, value);
    if (p & 3) this.dv.setInt32(p, value, true);
    else this.m32[p >> 2] = value;
  }

  _load8(addr) {
    const p = this._phys(addr, 1);
    if (p >= MMIO.BASE) return this._mmioRead(p) & 0xff;
    return this.m8[p];
  }

  _store8(addr, value) {
    const p = this._phys(addr, 1);
    if (p >= MMIO.BASE) return this._mmioWrite(p, value & 0xff);
    this.m8[p] = value;
  }

  _mmioRead(p) {
    switch (p) {
      case MMIO.KBD_DATA: return this.keys.length ? this.keys.shift() : -1;
      case MMIO.KBD_PEEK: return this.keys.length ? this.keys[0] : -1;
      case MMIO.TIMER: return this.timerPeriod;
      case MMIO.CLOCK: return this.clock() | 0;
      case MMIO.DATE: return this.date() | 0;
      case MMIO.DISK_STATUS: return this.diskStatus;
      case MMIO.DISK_SIZE: return this.disk ? Math.floor(this.disk.length / SECTOR_SIZE) : 0;
      case MMIO.VIDEO_MODE: return this.videoMode;
      case MMIO.VIDEO_ADDR: return this.videoAddr;
      case MMIO.MOUSE_X: return this.mouseX;
      case MMIO.MOUSE_Y: return this.mouseY;
      case MMIO.MOUSE_BTN: return this.mouseButtons;
      case MMIO.PAD: return this.pad;
      case MMIO.VIDEO_SYNC: return this.videoSync ? 1 : 0;
      case MMIO.NET_ADDR: return this.netAddr;
      case MMIO.NET_RX_LEN: return this.netRx.length ? this.netRx[0].length : 0;
      default: return 0;
    }
  }

  _mmioWrite(p, value) {
    switch (p) {
      case MMIO.CONSOLE:
        this.onConsole(value & 0xff);
        break;
      case MMIO.TIMER:
        this.timerPeriod = value >>> 0;
        this.nextTimer = this.cycles + this.timerPeriod;
        break;
      case MMIO.DISK_SECTOR: this.diskSector = value; break;
      case MMIO.DISK_ADDR: this.diskAddr = value; break;
      case MMIO.DISK_CMD: this._diskCommand(value); break;
      case MMIO.VIDEO_MODE: this.videoMode = value === 1 ? 1 : 0; break;
      case MMIO.VIDEO_ADDR: this.videoAddr = value; break;
      case MMIO.VIDEO_SYNC: {
        const addr = this.videoAddr >>> 0;
        this.videoSync = value === 1 && addr + this.latched.length <= this.memSize;
        if (this.videoSync) this.frames++;
        if (this.videoSync) this.latched.set(this.m8.subarray(addr, addr + this.latched.length));
        break;
      }
      case MMIO.NET_TX_ADDR: this.netTxAddr = value >>> 0; break;
      case MMIO.NET_TX_LEN: {
        const len = value >>> 0;
        if (len < 1 || len > NET.FRAME_MAX || this.netTxAddr + len > this.memSize) break;
        if (this.onNetSend) this.onNetSend(this.m8.slice(this.netTxAddr, this.netTxAddr + len));
        break;
      }
      case MMIO.NET_RX_ADDR: {
        const frame = this.netRx.shift();
        const addr = value >>> 0;
        if (frame && addr + frame.length <= this.memSize) this.m8.set(frame, addr);
        break;
      }
    }
  }

  _readCR(i) {
    return i === CR.status ? this.status : this.cr[i];
  }

  _writeCR(i, v) {
    if (i === CR.status) this.status = v;
    else this.cr[i] = v;
  }

  _privileged() {
    if (this.status & STATUS.USER) throw this._fault.set(CAUSE.ILLEGAL, this.pc);
  }

  _loop(end) {
    const r = this.r;
    while (this.cycles < end) {
      if (this.timerPeriod && this.cycles >= this.nextTimer) {
        this.pending |= PEND_TIMER;
        this.nextTimer += this.timerPeriod;
        if (this.nextTimer <= this.cycles) this.nextTimer = this.cycles + this.timerPeriod;
      }
      if (this.pending && (this.status & STATUS.IE)) {
        this.waiting = false;
        if (this.pending & PEND_TIMER) {
          this.pending &= ~PEND_TIMER;
          this._trap(CAUSE.TIMER, this.pc);
        } else if (this.pending & PEND_KBD) {
          this.pending &= ~PEND_KBD;
          this._trap(CAUSE.KEYBOARD, this.pc);
        } else {
          this.pending &= ~PEND_NET;
          this._trap(CAUSE.NET, this.pc);
        }
      }
      if (this.waiting) {
        // Sin nada que hacer: el tiempo avanza de golpe hasta el próximo tic.
        this.cycles = this.timerPeriod ? Math.min(end, this.nextTimer) : end;
        continue;
      }

      const pc = this.pc;
      const w = this._fetch(pc);
      const op = w >>> 24;
      const a = (w >>> 20) & 15;
      const b = (w >>> 16) & 15;
      const c = (w >>> 12) & 15;
      let next = pc + 4;
      this.cycles++;
      this.instructions++;

      switch (op) {
        case 0: // HALT
          this._privileged();
          this.halted = true;
          return;
        case 1: // NOP
          break;
        case 2: r[a] = r[b]; break; // MOV
        case 3: r[a] = this._fetch(next); next += 4; break; // LI
        case 4: r[a] = r[b] + r[c]; break;
        case 5: r[a] = r[b] - r[c]; break;
        case 6: r[a] = Math.imul(r[b], r[c]); break;
        case 7: // DIV
          if (r[c] === 0) throw this._fault.set(CAUSE.DIVZERO, pc);
          r[a] = (r[b] / r[c]) | 0;
          break;
        case 8: // MOD
          if (r[c] === 0) throw this._fault.set(CAUSE.DIVZERO, pc);
          r[a] = r[b] % r[c] | 0;
          break;
        case 9: r[a] = r[b] & r[c]; break;
        case 10: r[a] = r[b] | r[c]; break;
        case 11: r[a] = r[b] ^ r[c]; break;
        case 12: r[a] = r[b] << (r[c] & 31); break;
        case 13: r[a] = r[b] >>> (r[c] & 31); break;
        case 14: r[a] = r[b] >> (r[c] & 31); break;
        case 15: r[a] = r[b] + this._fetch(next); next += 4; break; // ADDI
        case 16: r[a] = this._load32(r[b] + this._fetch(next)); next += 4; break; // LW
        case 17: this._store32(r[b] + this._fetch(next), r[a]); next += 4; break; // SW
        case 18: r[a] = this._load8(r[b] + this._fetch(next)); next += 4; break; // LB
        case 19: this._store8(r[b] + this._fetch(next), r[a]); next += 4; break; // SB
        case 20: this._compare(r[a], r[b]); break; // CMP
        case 21: this._compare(r[a], this._fetch(next)); next += 4; break; // CMPI
        case 22: next = this._fetch(next); break; // JMP
        case 23: next = this.status & STATUS.Z ? this._fetch(next) : next + 4; break; // JEQ
        case 24: next = this.status & STATUS.Z ? next + 4 : this._fetch(next); break; // JNE
        case 25: next = this.status & STATUS.LT ? this._fetch(next) : next + 4; break; // JLT
        case 26: next = this.status & STATUS.LT ? next + 4 : this._fetch(next); break; // JGE
        case 27: next = this.status & (STATUS.LT | STATUS.Z) ? next + 4 : this._fetch(next); break; // JGT
        case 28: next = this.status & (STATUS.LT | STATUS.Z) ? this._fetch(next) : next + 4; break; // JLE
        case 29: next = this.status & STATUS.LTU ? this._fetch(next) : next + 4; break; // JLTU
        case 30: next = this.status & STATUS.LTU ? next + 4 : this._fetch(next); break; // JGEU
        case 31: { // CALL
          const target = this._fetch(next);
          const sp = r[SP] - 4;
          this._store32(sp, next + 4);
          r[SP] = sp;
          next = target;
          break;
        }
        case 32: { // CALLR
          const sp = r[SP] - 4;
          this._store32(sp, next);
          r[SP] = sp;
          next = r[a];
          break;
        }
        case 33: // RET
          next = this._load32(r[SP]);
          r[SP] += 4;
          break;
        case 34: next = r[a]; break; // JR
        case 35: { // PUSH
          const sp = r[SP] - 4;
          this._store32(sp, r[a]);
          r[SP] = sp;
          break;
        }
        case 36: { // POP
          const v = this._load32(r[SP]);
          r[SP] += 4;
          r[a] = v;
          break;
        }
        case 37: // SYSCALL
          this._trap(CAUSE.SYSCALL, next);
          continue;
        case 38: // IRET
          this._privileged();
          this.status = this.cr[CR.estatus];
          this.pc = this.cr[CR.epc];
          continue;
        case 39: this._privileged(); r[a] = this._readCR(b); break; // MFC
        case 40: this._privileged(); this._writeCR(b, r[a]); break; // MTC
        case 41: // WFI
          if ((this.status & TRAP_WFI) === TRAP_WFI) throw this._fault.set(CAUSE.ILLEGAL, pc);
          this.waiting = true;
          break;
        default:
          throw this._fault.set(CAUSE.ILLEGAL, pc);
      }
      this.pc = next;
    }
  }

  _compare(x, y) {
    let f = 0;
    if (x === y) f |= STATUS.Z;
    if (x < y) f |= STATUS.LT;
    if ((x >>> 0) < (y >>> 0)) f |= STATUS.LTU;
    this.status = (this.status & ~FLAGS) | f;
  }
}
