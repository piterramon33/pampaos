// Compilador de Pampa, el lenguaje de PampaOS.
//
// Traduce un programa Pampa a ensamblador de P32, que después pasa por el
// ensamblador de siempre (src/asm.js). Corre en el anfitrión (Node o el
// navegador), no dentro de PampaOS.
//
// El lenguaje, en una mirada:
//
//   var total = 0;                 // variable global
//   var tabla[10];                 // arreglo global de 10 números
//
//   func sumar(a, b) {
//     devolver a + b;
//   }
//
//   func principal(args) {         // por acá arranca el programa
//     var i = 0;
//     mientras (i < 10) {
//       si (i % 2 == 0) { escribir_num(sumar(i, 1)); escribir("\n"); }
//       i = i + 1;
//     }
//   }
//
// Todos los valores son enteros de 32 bits con signo. Un texto entre comillas
// vale la dirección donde está guardado. a[i] lee o escribe el número i de un
// arreglo; byte(p, i) y ponerbyte(p, i, v) trabajan de a un byte.

export class PampaError extends Error {
  constructor(message, line) {
    super(`línea ${line}: ${message}`);
    this.name = 'PampaError';
    this.line = line;
  }
}

const KEYWORDS = new Set(['var', 'func', 'si', 'sino', 'mientras', 'devolver', 'romper', 'continuar']);

// Funciones que el lenguaje trae: cada una es una llamada al sistema.
// nombre: [número de llamada, cantidad de argumentos]
const SYSCALLS = {
  salir: [0, 0],
  escribir_car: [1, 1],
  leer_tecla: [2, 0],
  ceder: [3, 0],
  pid: [4, 0],
  ejecutar: [5, 2],
  escribir: [6, 1],
  esperar: [7, 1],
  matar: [8, 1],
  memoria_libre: [10, 0],
  tics: [11, 0],
  abrir: [12, 2],
  leer: [13, 3],
  grabar: [14, 3],
  cerrar: [15, 1],
  borrar: [16, 1],
  entrada_dir: [17, 2],
  disco_libre: [18, 0],
  pantalla: [19, 1],
  raton: [22, 1],
  cerrar_ventana: [24, 1],
  evento: [28, 3],
  teclas: [29, 2],
  renombrar: [30, 2],
  red_abrir: [31, 1],
  red_enviar: [32, 3],
  red_recibir: [33, 3],
  red_origen: [34, 0],
  mando: [36, 1],
  por_tuberia: [43, 1],
  crear_carpeta: [44, 1],
  ir_a: [45, 1],
  carpeta_actual: [46, 1],
  mover: [47, 2],
  cortar: [48, 2],
  borrar_todo: [49, 1],
  proteger: [50, 2],
  fecha: [51, 0],
  fecha_de: [52, 1],
  fecha_texto: [53, 2],
  enlazar: [54, 2],
  cuantos_nombres: [55, 1],
  usuario: [56, 0],
  ser_usuario: [57, 1],
  cambiar_dueno: [58, 2],
  permiso: [59, 2],
  dueno_de: [60, 1],
  enlazar_ruta: [61, 2],
  destino_de: [62, 2],
  llamador: [63, 0],
  prestar: [64, 2],
  grupo: [65, 2],
  codigo: [66, 1],
  codigo_de: [67, 1],
  variable: [70, 2],
  milis: [37, 0],
  dormir: [38, 1],
  presentar: [39, 1],
};
// Las que le pasan al sistema un puntero a la lista de sus datos, que se arma
// en la pila: [número de llamada, cantidad de datos].
const LISTED = {
  rect: [20, 5],
  texto: [21, 4],
  ventana: [23, 3],
  vrect: [25, 6],
  vtexto: [26, 5],
  boton: [27, 7],
  sprite: [35, 6],
};
// Las que se resuelven con código propio en lugar de una llamada al sistema.
const SPECIAL = { escribir_num: 1, byte: 2, ponerbyte: 3, punto: 6, ...LISTED };

export const BUILTINS = [...Object.keys(SYSCALLS), ...Object.keys(SPECIAL)];

const MAX_LOCAL_WORDS = 2048;

// --- Analizador léxico ------------------------------------------------------

const PUNCT = ['||', '&&', '==', '!=', '<=', '>=', '<<', '>>',
  '+', '-', '*', '/', '%', '&', '|', '^', '~', '!', '<', '>', '=', '(', ')', '{', '}', '[', ']', ',', ';'];
const ESCAPES = { n: 10, t: 9, 0: 0, '\\': 92, '"': 34, "'": 39 };

function tokenize(src) {
  const tokens = [];
  let i = 0;
  let line = 1;
  const escape = () => {
    const c = src[++i];
    if (!(c in ESCAPES)) throw new PampaError(`secuencia \\${c ?? ''} desconocida`, line);
    return ESCAPES[c];
  };
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (/[0-9]/.test(c)) {
      const m = /^(0[xX][0-9a-fA-F]+|[0-9]+)/.exec(src.slice(i, i + 40));
      i += m[0].length;
      if (/[A-Za-z_0-9]/.test(src[i] ?? '')) throw new PampaError('número mal escrito', line);
      const v = Number(m[0]);
      if (v > 0xffffffff) throw new PampaError('el número no entra en 32 bits', line);
      tokens.push({ t: 'num', v: v | 0, line });
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z_0-9]*/.exec(src.slice(i));
      i += m[0].length;
      tokens.push({ t: KEYWORDS.has(m[0]) ? m[0] : 'id', v: m[0], line });
      continue;
    }
    if (c === '"') {
      const bytes = [];
      for (i++; src[i] !== '"'; i++) {
        if (i >= src.length || src[i] === '\n') throw new PampaError('falta cerrar las comillas del texto', line);
        const code = src[i] === '\\' ? escape() : src.charCodeAt(i);
        if (code > 126) throw new PampaError('los textos solo admiten caracteres ASCII (sin acentos ni ñ)', line);
        bytes.push(code);
      }
      i++;
      tokens.push({ t: 'str', v: bytes, line });
      continue;
    }
    if (c === "'") {
      i++;
      const code = src[i] === '\\' ? escape() : src.charCodeAt(i);
      if (src[i + 1] !== "'" || !(code >= 0 && code <= 126)) throw new PampaError('carácter entre comillas simples mal escrito', line);
      i += 2;
      tokens.push({ t: 'num', v: code, line });
      continue;
    }
    const p = PUNCT.find((x) => src.startsWith(x, i));
    if (!p) throw new PampaError(`carácter inesperado "${c}"`, line);
    i += p.length;
    tokens.push({ t: p, line });
  }
  tokens.push({ t: 'fin', line });
  return tokens;
}

// --- Analizador sintáctico --------------------------------------------------

const PRECEDENCE = {
  '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6,
  '<': 7, '<=': 7, '>': 7, '>=': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10,
};

// Las mismas cuentas que hace el procesador (src/cpu.js), para poder resolver
// en el compilador las operaciones entre constantes.
const FOLD = {
  '+': (a, b) => (a + b) | 0,
  '-': (a, b) => (a - b) | 0,
  '*': (a, b) => Math.imul(a, b),
  '/': (a, b) => (a / b) | 0,
  '%': (a, b) => (a % b) | 0,
  '&': (a, b) => a & b,
  '|': (a, b) => a | b,
  '^': (a, b) => a ^ b,
  '<<': (a, b) => a << (b & 31),
  '>>': (a, b) => a >> (b & 31),
  '==': (a, b) => +(a === b),
  '!=': (a, b) => +(a !== b),
  '<': (a, b) => +(a < b),
  '<=': (a, b) => +(a <= b),
  '>': (a, b) => +(a > b),
  '>=': (a, b) => +(a >= b),
};

const describe = (tok) => (tok.t === 'fin' ? 'el final del programa'
  : tok.t === 'id' || KEYWORDS.has(tok.t) ? `"${tok.v}"` : tok.t === 'num' ? `el número ${tok.v}` : tok.t === 'str' ? 'un texto' : `"${tok.t}"`);

function parse(tokens) {
  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];
  const at = (t) => tokens[pos].t === t;
  const accept = (t) => (at(t) ? next() : null);
  const expect = (t, what) => {
    if (!at(t)) throw new PampaError(`se esperaba ${what ?? `"${t}"`} y vino ${describe(peek())}`, peek().line);
    return next();
  };
  const name = (what) => {
    if (KEYWORDS.has(peek().t)) throw new PampaError(`"${peek().v}" es una palabra del lenguaje y no se puede usar como nombre`, peek().line);
    return expect('id', what);
  };

  function primary() {
    const tok = next();
    let e;
    if (tok.t === 'num') e = { t: 'num', v: tok.v };
    else if (tok.t === 'str') e = { t: 'str', v: tok.v };
    else if (tok.t === '(') { e = expression(); expect(')'); }
    else if (tok.t === 'id') {
      if (accept('(')) {
        const args = [];
        if (!at(')')) do args.push(expression()); while (accept(','));
        expect(')');
        e = { t: 'call', name: tok.v, args, line: tok.line };
      } else e = { t: 'var', name: tok.v, line: tok.line };
    } else throw new PampaError(`se esperaba un valor y vino ${describe(tok)}`, tok.line);
    while (accept('[')) {
      e = { t: 'idx', base: e, index: expression() };
      expect(']');
    }
    return e;
  }

  function unary() {
    const tok = peek();
    if (tok.t === '-' || tok.t === '!' || tok.t === '~') {
      next();
      const e = unary();
      if (e.t === 'num') return { t: 'num', v: tok.t === '-' ? -e.v | 0 : tok.t === '~' ? ~e.v : +!e.v };
      return { t: 'un', op: tok.t, e };
    }
    return primary();
  }

  function expression(min = 1) {
    let left = unary();
    for (;;) {
      const op = peek().t;
      const prec = PRECEDENCE[op];
      if (!prec || prec < min) return left;
      next();
      const right = expression(prec + 1);
      const foldable = left.t === 'num' && right.t === 'num' && FOLD[op] && !((op === '/' || op === '%') && right.v === 0);
      left = foldable ? { t: 'num', v: FOLD[op](left.v, right.v) } : { t: 'bin', op, l: left, r: right };
    }
  }

  function arraySize() {
    const tok = peek();
    const e = expression();
    if (e.t !== 'num' || e.v < 1) throw new PampaError('el tamaño de un arreglo tiene que ser un número fijo mayor que cero', tok.line);
    if (e.v > MAX_LOCAL_WORDS) throw new PampaError(`un arreglo puede tener hasta ${MAX_LOCAL_WORDS} números`, tok.line);
    expect(']');
    return e.v;
  }

  function block() {
    expect('{');
    const body = [];
    while (!accept('}')) {
      if (at('fin')) throw new PampaError('falta una "}"', peek().line);
      body.push(statement());
    }
    return { t: 'block', body };
  }

  function statement() {
    const tok = peek();
    const line = tok.line;
    if (at('{')) return block();
    if (accept('var')) {
      const id = name('el nombre de la variable');
      let s;
      if (accept('[')) s = { t: 'local', name: id.v, size: arraySize(), line };
      else s = { t: 'local', name: id.v, init: accept('=') ? expression() : null, line };
      expect(';');
      return s;
    }
    if (accept('si')) {
      expect('(');
      const cond = expression();
      expect(')');
      const then = block();
      let other = null;
      if (accept('sino')) other = at('si') ? statement() : block();
      return { t: 'if', cond, then, other };
    }
    if (accept('mientras')) {
      expect('(');
      const cond = expression();
      expect(')');
      return { t: 'while', cond, body: block() };
    }
    if (accept('devolver')) {
      const e = at(';') ? null : expression();
      expect(';');
      return { t: 'return', e };
    }
    if (accept('romper')) { expect(';'); return { t: 'break', line }; }
    if (accept('continuar')) { expect(';'); return { t: 'continue', line }; }
    if (at('func')) throw new PampaError('una función no se puede definir dentro de otra', line);
    const e = expression();
    if (accept('=')) {
      if (e.t !== 'var' && e.t !== 'idx') throw new PampaError('a la izquierda del "=" tiene que haber una variable o un elemento de arreglo', line);
      const value = expression();
      expect(';');
      return { t: 'assign', target: e, value, line };
    }
    expect(';');
    return { t: 'expr', e };
  }

  const globals = [];
  const funcs = [];
  while (!at('fin')) {
    const line = peek().line;
    if (accept('var')) {
      const id = name('el nombre de la variable');
      if (accept('[')) globals.push({ name: id.v, size: arraySize(), line });
      else {
        let init = 0;
        if (accept('=')) {
          const e = expression();
          if (e.t !== 'num') throw new PampaError('el valor inicial de una variable global tiene que ser un número fijo', line);
          init = e.v;
        }
        globals.push({ name: id.v, init, line });
      }
      expect(';');
    } else if (accept('func')) {
      const id = name('el nombre de la función');
      expect('(');
      const params = [];
      if (!at(')')) do params.push(name('el nombre de un parámetro').v); while (accept(','));
      expect(')');
      funcs.push({ name: id.v, params, body: block(), line });
    } else {
      throw new PampaError(`afuera de las funciones solo puede haber "var" o "func", y vino ${describe(peek())}`, line);
    }
  }
  return { globals, funcs };
}

// --- Generador de código ----------------------------------------------------
//
// Convenciones del código generado:
//   - el resultado de toda expresión queda en r0; r1 a r3 son auxiliares;
//   - r13 marca el cuadro de la función en curso: los parámetros quedan en
//     direcciones mayores y las variables locales en direcciones menores;
//   - quien llama apila los argumentos y los saca al volver.

const JUMP_IF = { '==': 'JEQ', '!=': 'JNE', '<': 'JLT', '<=': 'JLE', '>': 'JGT', '>=': 'JGE' };
const JUMP_UNLESS = { '==': 'JNE', '!=': 'JEQ', '<': 'JGE', '<=': 'JGT', '>': 'JLE', '>=': 'JLT' };
const ARITH = { '+': 'ADD', '-': 'SUB', '*': 'MUL', '/': 'DIV', '%': 'MOD', '&': 'AND', '|': 'OR', '^': 'XOR', '<<': 'SHL', '>>': 'SAR' };

const STACK_TOP = 0x8000 - 64; // donde el kernel deja la pila al arrancar
const STACK_MARGIN = 256;      // lugar que se reserva para cuentas intermedias

function generate({ globals, funcs }) {
  const out = [];
  const emit = (line) => out.push(`    ${line}`);
  const label = (l) => out.push(`${l}:`);
  let labels = 0;
  const newLabel = () => `L${labels++}`;
  const strings = [];
  let usesNum = false;

  const globalsByName = new Map();
  for (const g of globals) {
    if (globalsByName.has(g.name)) throw new PampaError(`la variable "${g.name}" ya estaba definida`, g.line);
    if (BUILTINS.includes(g.name)) throw new PampaError(`"${g.name}" es una función del lenguaje`, g.line);
    globalsByName.set(g.name, g);
  }
  const funcsByName = new Map();
  for (const f of funcs) {
    if (funcsByName.has(f.name)) throw new PampaError(`la función "${f.name}" ya estaba definida`, f.line);
    if (BUILTINS.includes(f.name)) throw new PampaError(`"${f.name}" es una función del lenguaje y no se puede redefinir`, f.line);
    if (globalsByName.has(f.name)) throw new PampaError(`"${f.name}" ya es el nombre de una variable`, f.line);
    funcsByName.set(f.name, f);
  }
  const main = funcsByName.get('principal');
  if (!main) throw new PampaError('falta la función "principal", que es por donde arranca el programa', 1);
  if (main.params.length > 1) throw new PampaError('"principal" recibe a lo sumo un parámetro: el texto de los argumentos', main.line);

  // Estado de la función que se está generando.
  let scopes = [];
  let frameWords = 0;
  let returnLabel = '';
  let loops = [];

  const off = (n) => (n < 0 ? `r13${n}` : `r13+${n}`);

  function lookup(name, line) {
    for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].has(name)) return scopes[i].get(name);
    const g = globalsByName.get(name);
    if (g) return { global: `g_${name}`, array: g.size !== undefined };
    if (funcsByName.has(name) || BUILTINS.includes(name)) throw new PampaError(`"${name}" es una función: para usarla hay que llamarla con paréntesis`, line);
    throw new PampaError(`la variable "${name}" no está definida`, line);
  }

  // Un valor que se puede cargar en un registro sin tocar los demás.
  const isSimple = (e) => e.t === 'num' || (e.t === 'var' && simpleVar(e));
  function simpleVar(e) {
    for (let i = scopes.length - 1; i >= 0; i--) if (scopes[i].has(e.name)) return !scopes[i].get(e.name).array;
    return false;
  }
  function loadSimple(e, reg) {
    if (e.t === 'num') emit(`LI ${reg}, ${e.v}`);
    else emit(`LW ${reg}, [${off(lookup(e.name, e.line).offset)}]`);
  }

  // Deja en r0 y r1 los dos lados de una operación.
  function operands(l, r) {
    expr(l);
    if (isSimple(r)) loadSimple(r, 'r1');
    else {
      emit('PUSH r0');
      expr(r);
      emit('MOV r1, r0');
      emit('POP r0');
    }
  }

  function call(e) {
    const { name, args, line } = e;
    const count = (n) => {
      if (args.length !== n) throw new PampaError(`"${name}" lleva ${n} argumento${n === 1 ? '' : 's'} y se le pasaron ${args.length}`, line);
    };
    if (Object.hasOwn(SYSCALLS, name)) {
      const [number, n] = SYSCALLS[name];
      count(n);
      if (n === 1) {
        expr(args[0]);
        emit('MOV r1, r0');
      } else if (n > 1) {
        for (const a of args) { expr(a); emit('PUSH r0'); }
        for (let i = n; i >= 1; i--) emit(`POP r${i}`);
      }
      emit(`LI r0, ${number}`);
      emit('SYSCALL');
    } else if (name === 'escribir_num') {
      count(1);
      usesNum = true;
      expr(args[0]);
      emit('MOV r1, r0');
      emit('CALL rt_num');
    } else if (name === 'byte') {
      count(2);
      operands(args[0], args[1]);
      emit('ADD r0, r0, r1');
      emit('LB r0, [r0]');
    } else if (name === 'ponerbyte') {
      count(3);
      operands(args[0], args[1]);
      emit('ADD r0, r0, r1');
      emit('PUSH r0');
      expr(args[2]);
      emit('POP r1');
      emit('SB r0, [r1]');
    } else if (name === 'punto' || Object.hasOwn(LISTED, name)) {
      // punto(x, y, c) es un rectángulo de 1 por 1.
      const [sys, n] = name === 'punto' ? [20, 3] : LISTED[name];
      count(n);
      const one = { t: 'num', v: 1 };
      const list = name === 'punto' ? [args[0], args[1], one, one, args[2]] : args;
      emit(`ADDI r14, r14, ${-4 * list.length}`);
      list.forEach((a, i) => { expr(a); emit(`SW r0, [r14+${4 * i}]`); });
      emit('MOV r1, r14');
      emit(`LI r0, ${sys}`);
      emit('SYSCALL');
      emit(`ADDI r14, r14, ${4 * list.length}`);
    } else {
      const f = funcsByName.get(name);
      if (!f) throw new PampaError(`la función "${name}" no está definida`, line);
      count(f.params.length);
      for (const a of args) { expr(a); emit('PUSH r0'); }
      emit(`CALL f_${name}`);
      if (args.length) emit(`ADDI r14, r14, ${4 * args.length}`);
    }
  }

  // Deja en r0 la dirección del elemento base[index].
  function elementAddress(e) {
    if (e.index.t === 'num') {
      expr(e.base);
      if (e.index.v) emit(`ADDI r0, r0, ${Math.imul(e.index.v, 4)}`);
      return;
    }
    expr(e.index);
    emit('LI r1, 2');
    emit('SHL r0, r0, r1');
    if (isSimple(e.base)) loadSimple(e.base, 'r1');
    else {
      emit('PUSH r0');
      expr(e.base);
      emit('MOV r1, r0');
      emit('POP r0');
    }
    emit('ADD r0, r1, r0');
  }

  function expr(e) {
    switch (e.t) {
      case 'num': emit(`LI r0, ${e.v}`); break;
      case 'str':
        strings.push(e.v);
        emit(`LI r0, s_${strings.length - 1}`);
        break;
      case 'var': {
        const v = lookup(e.name, e.line);
        if (v.global) {
          emit(`LI r0, ${v.global}`);
          if (!v.array) emit('LW r0, [r0]');
        } else if (v.array) emit(`ADDI r0, r13, ${v.offset}`);
        else emit(`LW r0, [${off(v.offset)}]`);
        break;
      }
      case 'idx':
        elementAddress(e);
        emit('LW r0, [r0]');
        break;
      case 'call': call(e); break;
      case 'un':
        if (e.op === '!') { truthValue(e); break; }
        expr(e.e);
        if (e.op === '-') { emit('LI r1, 0'); emit('SUB r0, r1, r0'); } else { emit('LI r1, -1'); emit('XOR r0, r0, r1'); }
        break;
      case 'bin':
        if (!ARITH[e.op]) { truthValue(e); break; }
        if ((e.op === '+' || e.op === '-') && e.r.t === 'num') {
          expr(e.l);
          emit(`ADDI r0, r0, ${e.op === '+' ? e.r.v : -e.r.v | 0}`);
        } else {
          operands(e.l, e.r);
          emit(`${ARITH[e.op]} r0, r0, r1`);
        }
        break;
    }
  }

  // Convierte una condición en 1 o 0.
  function truthValue(e) {
    const no = newLabel();
    const end = newLabel();
    jumpUnless(e, no);
    emit('LI r0, 1');
    emit(`JMP ${end}`);
    label(no);
    emit('LI r0, 0');
    label(end);
  }

  function compare(e) {
    expr(e.l);
    if (e.r.t === 'num') emit(`CMPI r0, ${e.r.v}`);
    else {
      if (isSimple(e.r)) loadSimple(e.r, 'r1');
      else { emit('PUSH r0'); expr(e.r); emit('MOV r1, r0'); emit('POP r0'); }
      emit('CMP r0, r1');
    }
  }

  // Salta a target si la condición es falsa; si es verdadera sigue de largo.
  function jumpUnless(e, target) {
    if (e.t === 'num') { if (!e.v) emit(`JMP ${target}`); return; }
    if (e.t === 'un' && e.op === '!') { jumpIf(e.e, target); return; }
    if (e.t === 'bin' && JUMP_IF[e.op]) { compare(e); emit(`${JUMP_UNLESS[e.op]} ${target}`); return; }
    if (e.t === 'bin' && e.op === '&&') { jumpUnless(e.l, target); jumpUnless(e.r, target); return; }
    if (e.t === 'bin' && e.op === '||') {
      const yes = newLabel();
      jumpIf(e.l, yes);
      jumpUnless(e.r, target);
      label(yes);
      return;
    }
    expr(e);
    emit('CMPI r0, 0');
    emit(`JEQ ${target}`);
  }

  // Salta a target si la condición es verdadera.
  function jumpIf(e, target) {
    if (e.t === 'num') { if (e.v) emit(`JMP ${target}`); return; }
    if (e.t === 'un' && e.op === '!') { jumpUnless(e.e, target); return; }
    if (e.t === 'bin' && JUMP_IF[e.op]) { compare(e); emit(`${JUMP_IF[e.op]} ${target}`); return; }
    if (e.t === 'bin' && e.op === '||') { jumpIf(e.l, target); jumpIf(e.r, target); return; }
    if (e.t === 'bin' && e.op === '&&') {
      const no = newLabel();
      jumpUnless(e.l, no);
      jumpIf(e.r, target);
      label(no);
      return;
    }
    expr(e);
    emit('CMPI r0, 0');
    emit(`JNE ${target}`);
  }

  function declare(s) {
    const scope = scopes[scopes.length - 1];
    if (scope.has(s.name)) throw new PampaError(`la variable "${s.name}" ya estaba definida en este bloque`, s.line);
    const words = s.size ?? 1;
    if (frameWords + words > MAX_LOCAL_WORDS) throw new PampaError(`las variables locales de la función ocupan demasiado (máximo ${MAX_LOCAL_WORDS} números)`, s.line);
    frameWords += words;
    const v = { offset: -4 * frameWords, array: s.size !== undefined };
    scope.set(s.name, v);
    return v;
  }

  function statement(s) {
    switch (s.t) {
      case 'block':
        scopes.push(new Map());
        s.body.forEach(statement);
        scopes.pop();
        break;
      case 'local': {
        // El valor inicial se calcula antes de que el nombre exista.
        if (s.size === undefined) {
          if (s.init) expr(s.init); else emit('LI r0, 0');
          const v = declare(s);
          emit(`SW r0, [${off(v.offset)}]`);
        } else declare(s);
        break;
      }
      case 'assign': {
        const { target, value } = s;
        if (target.t === 'var') {
          const v = lookup(target.name, target.line);
          if (v.array) throw new PampaError(`"${target.name}" es un arreglo: se asigna de a un elemento, como ${target.name}[0] = ...`, s.line);
          expr(value);
          if (v.global) { emit(`LI r1, ${v.global}`); emit('SW r0, [r1]'); } else emit(`SW r0, [${off(v.offset)}]`);
        } else {
          elementAddress(target);
          if (isSimple(value)) { loadSimple(value, 'r1'); emit('SW r1, [r0]'); } else {
            emit('PUSH r0');
            expr(value);
            emit('POP r1');
            emit('SW r0, [r1]');
          }
        }
        break;
      }
      case 'if': {
        const no = newLabel();
        jumpUnless(s.cond, no);
        statement(s.then);
        if (s.other) {
          const end = newLabel();
          emit(`JMP ${end}`);
          label(no);
          statement(s.other);
          label(end);
        } else label(no);
        break;
      }
      case 'while': {
        const top = newLabel();
        const end = newLabel();
        label(top);
        jumpUnless(s.cond, end);
        loops.push({ top, end });
        statement(s.body);
        loops.pop();
        emit(`JMP ${top}`);
        label(end);
        break;
      }
      case 'return':
        if (s.e) expr(s.e); else emit('LI r0, 0');
        emit(`JMP ${returnLabel}`);
        break;
      case 'break':
      case 'continue': {
        const loop = loops[loops.length - 1];
        if (!loop) throw new PampaError(`"${s.t === 'break' ? 'romper' : 'continuar'}" solo se puede usar dentro de un "mientras"`, s.line);
        emit(`JMP ${s.t === 'break' ? loop.end : loop.top}`);
        break;
      }
      case 'expr': expr(s.e); break;
    }
  }

  // Arranque: llama a principal con los argumentos y termina el proceso.
  if (main.params.length) emit('PUSH r1');
  emit('CALL f_principal');
  emit('LI r0, 0');
  emit('SYSCALL');

  for (const f of funcs) {
    const params = new Map();
    f.params.forEach((p, i) => {
      if (params.has(p)) throw new PampaError(`el parámetro "${p}" está repetido`, f.line);
      params.set(p, { offset: 8 + 4 * (f.params.length - 1 - i), array: false });
    });
    scopes = [params];
    frameWords = 0;
    loops = [];
    returnLabel = newLabel();

    label(`f_${f.name}`);
    emit('PUSH r13');
    emit('MOV r13, r14');
    const reserve = out.length;
    emit('');
    // Si la pila está por pisar al programa, se corta antes de que pase.
    emit(`LI r0, pampa_fin+${STACK_MARGIN}`);
    emit('CMP r14, r0');
    emit('JLT rt_pila');
    statement(f.body);
    if (frameWords) out[reserve] = `    ADDI r14, r14, ${-4 * frameWords}`;
    emit('LI r0, 0');
    label(returnLabel);
    emit('MOV r14, r13');
    emit('POP r13');
    emit('RET');
  }

  label('rt_pila');
  emit(`LI r14, ${STACK_TOP}`);
  emit('LI r1, rt_pila_msg');
  emit('LI r0, 6');
  emit('SYSCALL');
  emit('LI r0, 0');
  emit('SYSCALL');

  if (usesNum) {
    // Muestra r1 en decimal. Trabaja con el número en negativo, que es la
    // única forma de que entre también -2147483648.
    out.push(
      'rt_num:',
      '    CMPI r1, 0',
      '    JLT rt_num_neg',
      '    LI r2, 0',
      '    SUB r1, r2, r1',
      '    JMP rt_num_go',
      'rt_num_neg:',
      '    PUSH r1',
      '    LI r1, 45',
      '    LI r0, 1',
      '    SYSCALL',
      '    POP r1',
      'rt_num_go:',
      '    LI r2, 10',
      '    LI r4, 0',
      'rt_num_digit:',
      '    MOD r3, r1, r2',
      '    LI r0, 48',
      '    SUB r3, r0, r3',
      '    PUSH r3',
      '    ADDI r4, r4, 1',
      '    DIV r1, r1, r2',
      '    CMPI r1, 0',
      '    JNE rt_num_digit',
      'rt_num_out:',
      '    POP r1',
      '    LI r0, 1',
      '    SYSCALL',
      '    ADDI r4, r4, -1',
      '    CMPI r4, 0',
      '    JNE rt_num_out',
      '    RET',
    );
  }

  const bytes = (list) => {
    for (let i = 0; i < list.length; i += 16) emit(`.byte ${list.slice(i, i + 16).join(', ')}`);
  };
  label('rt_pila_msg');
  bytes([...'pila agotada: demasiadas llamadas anidadas\n'].map((c) => c.charCodeAt(0)).concat(0));
  strings.forEach((s, i) => {
    label(`s_${i}`);
    bytes([...s, 0]);
  });
  emit('.align 4');
  for (const g of globals) {
    label(`g_${g.name}`);
    emit(g.size !== undefined ? `.space ${4 * g.size}` : `.word ${g.init}`);
  }
  label('pampa_fin');
  return out.join('\n') + '\n';
}

// Compila un programa Pampa. Devuelve el texto en ensamblador de P32.
export function compile(source) {
  return generate(parse(tokenize(source)));
}
