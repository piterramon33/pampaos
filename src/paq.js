// Arma el archivo de un paquete (NOMBRE.paq), el que instala el programa
// `paq` dentro de PampaOS (os/programs/paq.pampa):
//
//   paq NOMBRE VERSION
//   necesita OTRO            (ninguno o varios)
//   archivo NOMBRE BYTES     (y a continuación esos bytes, tal cual)
//   fin
//
// Los renglones son texto; los contenidos van sin tocar, así que un paquete
// puede traer programas compilados.

const NAME = /^[a-z][a-z0-9_]{0,13}$/;
const FILE = /^[\x21-\x7e]{1,19}$/;

// files es { nombre: bytes o texto }. Devuelve los bytes del paquete.
export function pack({ name, version, needs = [], files }) {
  if (!NAME.test(name)) throw new Error(`paquete "${name}": el nombre lleva de 1 a 14 letras minúsculas, números o _`);
  if (!Number.isInteger(version) || version < 1 || version > 9999999) throw new Error(`paquete ${name}: la versión tiene que ser un número entero desde 1`);
  for (const dep of needs) if (!NAME.test(dep)) throw new Error(`paquete ${name}: "${dep}" no es un nombre de paquete`);
  const entries = Object.entries(files);
  if (!entries.length) throw new Error(`paquete ${name}: no trae ningún archivo`);

  const parts = [];
  const text = (s) => parts.push(Uint8Array.from(s, (c) => c.charCodeAt(0)));
  text(`paq ${name} ${version}\n`);
  for (const dep of needs) text(`necesita ${dep}\n`);
  for (const [file, content] of entries) {
    if (!FILE.test(file)) throw new Error(`paquete ${name}: "${file}" no sirve como nombre de archivo`);
    const bytes = typeof content === 'string' ? Uint8Array.from(content, (c) => c.charCodeAt(0) & 0xFF) : content;
    text(`archivo ${file} ${bytes.length}\n`);
    parts.push(bytes);
  }
  text('fin\n');

  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
