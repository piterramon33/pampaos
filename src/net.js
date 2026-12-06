// Red de PampaOS: un concentrador que une las placas de red de varias
// máquinas P32. No sabe nada del protocolo: mira el primer byte de cada trama
// (la máquina de destino; 255 es "todas") y la entrega. Para probar, puede
// perder, repetir o dañar tramas, como un cable malo.

export const BROADCAST = 255;

// Números al azar que se repiten igual con la misma semilla (mulberry32).
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Hub {
  // loss, duplicate, corrupt: probabilidad (0 a 1) de cada accidente por trama.
  constructor({ loss = 0, duplicate = 0, corrupt = 0, random = Math.random } = {}) {
    this.faults = { loss, duplicate, corrupt };
    this.random = random;
    this.machines = new Map();
    this.stats = { sent: 0, delivered: 0, lost: 0, duplicated: 0, corrupted: 0, unreachable: 0, overflow: 0 };
    this.onFrame = null; // (trama) => para mirar lo que pasa por el cable
    this.drop = null;    // (trama) => true para perder justo esa
  }

  // Enchufa una máquina con esa dirección (1 a 254). Si ya estaba, la
  // vuelve a enchufar con la cola vacía, como después de reiniciarla.
  attach(cpu, address) {
    if (!Number.isInteger(address) || address < 1 || address > 254) throw new Error(`dirección de red inválida: ${address}`);
    const old = this.machines.get(address);
    if (old && old !== cpu) throw new Error(`ya hay una máquina con la dirección ${address}`);
    cpu.netAddr = address;
    cpu.netRx.length = 0;
    cpu.onNetSend = (frame) => this.send(frame, cpu);
    this.machines.set(address, cpu);
  }

  detach(address) {
    const cpu = this.machines.get(address);
    if (!cpu) return;
    cpu.onNetSend = null;
    cpu.netAddr = 0;
    this.machines.delete(address);
  }

  send(frame, from = null) {
    this.stats.sent++;
    if (this.onFrame) this.onFrame(frame);
    if (this.drop && this.drop(frame)) { this.stats.lost++; return; }
    if (this.random() < this.faults.loss) { this.stats.lost++; return; }
    let out = frame;
    if (this.random() < this.faults.corrupt) {
      out = frame.slice();
      out[Math.floor(this.random() * out.length)] ^= 1 << Math.floor(this.random() * 8);
      this.stats.corrupted++;
    }
    this._deliver(out, from);
    if (this.random() < this.faults.duplicate) {
      this.stats.duplicated++;
      this._deliver(out, from);
    }
  }

  _deliver(frame, from) {
    const to = frame[0];
    if (to === BROADCAST) {
      for (const cpu of this.machines.values()) if (cpu !== from) this._hand(cpu, frame);
      return;
    }
    const cpu = this.machines.get(to);
    if (!cpu) { this.stats.unreachable++; return; }
    this._hand(cpu, frame);
  }

  _hand(cpu, frame) {
    if (cpu.netReceive(frame)) this.stats.delivered++;
    else this.stats.overflow++;
  }

  // Hace avanzar a todas las máquinas a la par: la misma cantidad de ciclos
  // cada una, de a tajadas cortas, para que el tiempo pase igual en todas.
  run(cycles, slice = 5000) {
    for (let done = 0; done < cycles; done += slice) {
      const n = Math.min(slice, cycles - done);
      for (const cpu of this.machines.values()) if (!cpu.halted) cpu.run(n);
    }
  }
}
