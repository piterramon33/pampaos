// La paleta de la pantalla de P32: cada píxel es un número del 0 al 255.
//
//   0 a 15     colores básicos (los de la tabla de abajo)
//   16 a 231   cubo de 6x6x6: 16 + 36*rojo + 6*verde + azul, cada uno de 0 a 5
//   232 a 255  grises, del más oscuro al más claro

const BASIC = [
  [0, 0, 0], [0, 0, 170], [0, 170, 0], [0, 170, 170],             // negro, azul, verde, cian
  [170, 0, 0], [170, 0, 170], [170, 85, 0], [170, 170, 170],      // rojo, violeta, marrón, gris claro
  [85, 85, 85], [85, 85, 255], [85, 255, 85], [85, 255, 255],     // gris oscuro y las versiones claras
  [255, 85, 85], [255, 85, 255], [255, 255, 85], [255, 255, 255], // ... amarillo y blanco
];
const LEVELS = [0, 95, 135, 175, 215, 255];

export const COLORS = Array.from({ length: 256 }, (_, i) => {
  if (i < 16) return BASIC[i];
  if (i < 232) {
    const n = i - 16;
    return [LEVELS[Math.floor(n / 36)], LEVELS[Math.floor(n / 6) % 6], LEVELS[n % 6]];
  }
  const g = 8 + 10 * (i - 232);
  return [g, g, g];
});

// Los mismos colores, listos para copiar a un ImageData (bytes R, G, B, A).
const RGBA = new Uint32Array(new Uint8Array(COLORS.flatMap(([r, g, b]) => [r, g, b, 255])).buffer);

// Pasa la pantalla de la máquina (un byte por píxel) a los píxeles de un
// ImageData del mismo tamaño.
export function toImage(screen, imageData) {
  const out = new Uint32Array(imageData.data.buffer);
  for (let i = 0; i < screen.length; i++) out[i] = RGBA[screen[i]];
}
