// Ensamblador de dos pasadas para el procesador P32.
//
// Sintaxis:
//   etiqueta:                 define un símbolo con la dirección actual
//   LI r1, 0x10               instrucción (ver isa.js)
//   LW r2, [r1+4]             acceso a memoria: [registro], [registro+expr], [registro-expr]
//   .equ NOMBRE, expr         constante
//   .word expr, ...           palabras de 32 bits
//   .byte expr, ...           bytes
//   .ascii "texto"            texto sin terminador
//   .asciz "texto"            texto terminado en 0
//   .space n                  n bytes en cero
//   .align n                  rellena con ceros hasta un múltiplo de n
//   ; comentario
//
// Las expresiones admiten números (decimal, 0x hex), caracteres ('a'),
// símbolos, + - * / y paréntesis.

import { CR, OPCODE, SP } from './isa.js';

export class AsmError extends Error {
  constructor(message, line, text) {
    super(`línea ${line}: ${message}\n    ${text.trim()}`);
    this.line = line;
  }
}

const ESCAPES = { n: 10, t: 9, r: 13, 0: 0, b: 8, '\\': 92, "'": 39, '"': 34 };

const REG_ALIAS = { sp: SP, fp: 13 };

function parseReg(text) {
  const t = text.trim().toLowerCase();
  if (t in REG_ALIAS) return REG_ALIAS[t];
  const m = /^r(\d+)$/.exec(t);
  if (m && +m[1] < 16) return +m[1];
  throw new Error(`se esperaba un registro y llegó "${text.trim()}"`);
}

function parseCR(text) {
  const t = text.trim().toLowerCase();
  if (!(t in CR)) throw new Error(`registro de control desconocido "${text.trim()}"`);
  return CR[t];
}

// Quita el comentario respetando comillas.
function stripComment(line) {
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ';') return line.slice(0, i);
  }
  return line;
}

// Separa operandos por comas que no estén dentro de comillas o corchetes.
function splitOperands(text) {
  const out = [];
  let quote = null;
  let depth = 0;
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      cur += ch;
      if (ch === '\\') cur += text[++i] ?? '';
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === '[' || ch === '(') {
      depth++;
      cur += ch;
    } else if (ch === ']' || ch === ')') {
      depth--;
      cur += ch;
    } else if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim() !== '' || out.length) out.push(cur.trim());
  return out;
}

function parseString(text) {
  const t = text.trim();
  if (t.length < 2 || t[0] !== '"' || t[t.length - 1] !== '"') throw new Error('se esperaba un texto entre comillas');
  const bytes = [];
  for (let i = 1; i < t.length - 1; i++) {
    let code = t.charCodeAt(i);
    if (t[i] === '\\') {
      const e = t[++i];
      if (!(e in ESCAPES)) throw new Error(`secuencia de escape desconocida \\${e}`);
      code = ESCAPES[e];
    }
    if (code > 255) throw new Error('solo se admiten caracteres de un byte');
    bytes.push(code);
  }
  return bytes;
}

// Evaluador de expresiones por descenso recursivo.
function evaluate(text, lookup) {
  let i = 0;
  const peek = () => {
    while (i < text.length && /\s/.test(text[i])) i++;
    return text[i];
  };
  const primary = () => {
    const ch = peek();
    if (ch === undefined) throw new Error('expresión incompleta');
    if (ch === '(') {
      i++;
      const v = sum();
      if (peek() !== ')') throw new Error('falta un paréntesis de cierre');
      i++;
      return v;
    }
    if (ch === '-') { i++; return -primary(); }
    if (ch === '+') { i++; return primary(); }
    if (ch === "'") {
      let code = text.charCodeAt(i + 1);
      let len = 3;
      if (text[i + 1] === '\\') {
        const e = text[i + 2];
        if (!(e in ESCAPES)) throw new Error(`secuencia de escape desconocida \\${e}`);
        code = ESCAPES[e];
        len = 4;
      }
      if (text[i + len - 1] !== "'") throw new Error('carácter mal formado');
      i += len;
      return code;
    }
    const rest = text.slice(i);
    let m = /^0[xX][0-9a-fA-F]+/.exec(rest) || /^\d+/.exec(rest);
    if (m) {
      i += m[0].length;
      return Number(m[0]);
    }
    m = /^[A-Za-z_.][\w.]*/.exec(rest);
    if (m) {
      i += m[0].length;
      return lookup(m[0]);
    }
    throw new Error(`no se entiende "${rest}"`);
  };
  const product = () => {
    let v = primary();
    for (;;) {
      const ch = peek();
      if (ch === '*') { i++; v *= primary(); }
      else if (ch === '/') { i++; v = Math.trunc(v / primary()); }
      else return v;
    }
  };
  const sum = () => {
    let v = product();
    for (;;) {
      const ch = peek();
      if (ch === '+') { i++; v += product(); }
      else if (ch === '-') { i++; v -= product(); }
      else return v;
    }
  };
  const v = sum();
  if (peek() !== undefined) throw new Error(`sobra "${text.slice(i)}"`);
  return v;
}

const HAS_IMM = /[im]/;

export function assemble(source, { origin = 0 } = {}) {
  const symbols = new Map(); // nombre -> número, o { expr } pendiente de evaluar
  const resolving = new Set();

  const lookup = (name) => {
    if (!symbols.has(name)) throw new Error(`símbolo no definido "${name}"`);
    let v = symbols.get(name);
    if (typeof v === 'object') {
      if (resolving.has(name)) throw new Error(`definición circular de "${name}"`);
      resolving.add(name);
      try {
        v = evaluate(v.expr, lookup);
      } finally {
        resolving.delete(name);
      }
      symbols.set(name, v);
    }
    return v;
  };

  const define = (name, value) => {
    if (symbols.has(name)) throw new Error(`símbolo repetido "${name}"`);
    symbols.set(name, value);
  };

  // Pasada 1: tamaños y direcciones de las etiquetas.
  const items = [];
  let addr = origin;
  const lines = source.split(/\r?\n/);
  lines.forEach((raw, idx) => {
    const lineNo = idx + 1;
    try {
      let text = stripComment(raw).trim();
      for (;;) {
        const m = /^([A-Za-z_.][\w.]*)\s*:/.exec(text);
        if (!m) break;
        define(m[1], addr);
        text = text.slice(m[0].length).trim();
      }
      if (!text) return;
      const sp = text.search(/\s/);
      const head = sp < 0 ? text : text.slice(0, sp);
      const ops = sp < 0 ? [] : splitOperands(text.slice(sp + 1));
      const item = { lineNo, raw, addr, ops };

      if (head.startsWith('.')) {
        switch (head.toLowerCase()) {
          case '.equ':
            if (ops.length !== 2) throw new Error('.equ lleva nombre y valor');
            define(ops[0], { expr: ops[1] });
            return;
          case '.word':
            item.kind = 'word';
            item.size = 4 * ops.length;
            break;
          case '.byte':
            item.kind = 'byte';
            item.size = ops.length;
            break;
          case '.ascii':
          case '.asciz':
            item.kind = 'bytes';
            item.bytes = ops.flatMap(parseString);
            if (head.toLowerCase() === '.asciz') item.bytes.push(0);
            item.size = item.bytes.length;
            break;
          case '.space':
            item.kind = 'bytes';
            item.bytes = new Array(evaluate(ops[0] ?? '', lookup)).fill(0);
            item.size = item.bytes.length;
            break;
          case '.align': {
            const n = evaluate(ops[0] ?? '', lookup);
            item.kind = 'bytes';
            item.bytes = new Array((n - (addr % n)) % n).fill(0);
            item.size = item.bytes.length;
            break;
          }
          default:
            throw new Error(`directiva desconocida ${head}`);
        }
      } else {
        const def = OPCODE.get(head.toUpperCase());
        if (!def) throw new Error(`instrucción desconocida "${head}"`);
        if (ops.length !== def.fmt.length) {
          throw new Error(`${head.toUpperCase()} lleva ${def.fmt.length} operando(s) y hay ${ops.length}`);
        }
        if (addr % 4) throw new Error('las instrucciones deben quedar alineadas a 4 bytes (usar .align 4)');
        item.kind = 'instr';
        item.def = def;
        item.size = HAS_IMM.test(def.fmt) ? 8 : 4;
      }
      items.push(item);
      addr += item.size;
    } catch (e) {
      throw e instanceof AsmError ? e : new AsmError(e.message, lineNo, raw);
    }
  });

  // Pasada 2: generar bytes.
  const bytes = new Uint8Array(addr - origin);
  const view = new DataView(bytes.buffer);
  for (const item of items) {
    const at = item.addr - origin;
    try {
      if (item.kind === 'bytes') {
        bytes.set(item.bytes, at);
      } else if (item.kind === 'byte') {
        item.ops.forEach((e, k) => { bytes[at + k] = evaluate(e, lookup) & 0xff; });
      } else if (item.kind === 'word') {
        item.ops.forEach((e, k) => view.setInt32(at + 4 * k, evaluate(e, lookup) | 0, true));
      } else {
        const { op, fmt } = item.def;
        let ra = 0, rb = 0, rc = 0, imm = 0;
        for (let k = 0; k < fmt.length; k++) {
          const text = item.ops[k];
          switch (fmt[k]) {
            case 'a': ra = parseReg(text); break;
            case 'b': rb = parseReg(text); break;
            case 'c': rc = parseReg(text); break;
            case 'x': rb = parseCR(text); break;
            case 'i': imm = evaluate(text, lookup); break;
            case 'm': {
              const m = /^\[\s*([A-Za-z]\w*)\s*(?:([+-])(.+))?\]$/.exec(text);
              if (!m) throw new Error(`se esperaba [registro+desplazamiento] y llegó "${text}"`);
              rb = parseReg(m[1]);
              imm = m[2] ? evaluate(m[2] + m[3], lookup) : 0;
              break;
            }
          }
        }
        view.setUint32(at, ((op << 24) | (ra << 20) | (rb << 16) | (rc << 12)) >>> 0, true);
        if (item.size === 8) view.setInt32(at + 4, imm | 0, true);
      }
    } catch (e) {
      throw e instanceof AsmError ? e : new AsmError(e.message, item.lineNo, item.raw);
    }
  }

  const table = {};
  for (const name of symbols.keys()) table[name] = lookup(name);
  return { bytes, symbols: table, origin };
}
