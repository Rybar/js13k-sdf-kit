/**
 * font.js — the bitmap font, inlined.
 *
 * 5x9 glyphs, packed into source rather than shipped as an image, because a
 * base64 image is incompressible and this is not. `ctx.fillText` is not a
 * substitute: it picks whatever font the machine has and lands on different
 * pixels per machine.
 */

/** Glyph order. It is also the order of the packed strip below. */
export const FONT_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz1234567890'
  + '`~!@#$%^&*-=_+\\|;:\'",./?()[]{}<> ';

export const GLYPH_W = 5, GLYPH_H = 9;

/** 5 bits per row, 9 rows per glyph, in FONT_CHARS order. */
const ROWS = '0ciiuii000sisiis000ciggic000siiiis000ugsggu00'
  + '0ugsggg000cigmic000iiuiii000e4444e0006222ic00'
  + '0ikokii000gggggu000iuuiii000iqqmmi000ciiiic00'
  + '0sisggg000ciiiqc600sisoki000ci84ic000e4444400'
  + '0iiiiic000iiiccc000iiiuui000iiccii000iiic4400'
  + '0u248gu00000eima000ggsiis00000egge00022eiie00'
  + '000cmoe0004a8s8800000eiieic0ggsiii00040c44e00'
  + '040c444k80ggiksi000c4444600000quii00000siii00'
  + '000ciic00000siisgg000eiie22000sigg00000eo6s00'
  + '088u8a400000iiie00000iicc00000iiuq00000icci00'
  + '000iiieic000u48u0004c4444000ci48gu000u242ic00'
  + '04cku44000ugs2ic000cgsiic000u24488000ciciic00'
  + '0ciie2c000cimqic0008411000000ia40000089aa2a10'
  + '22naqv2i0ggpihpjh00gqig9h20009hi288000hi99210'
  + '003h28g8000g0g300000003o3000000o0o0300011711o'
  + '02211o00000000gg880gghgghhi000100100011100000'
  + '0222000000ggg0011200000001000000112208bgg1010'
  + '00g9h11000ah0000ha011hhhh110h000000h0hhhihhhg'
  + 'r0000000r0gghqhgg00ah000ha0000g8g000000000000';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvxyz';

/**
 * Bake every glyph into one offscreen canvas, in `css` colour.
 *
 *
 * @param {string} [css] any canvas fill colour
 * @param {number} [scale] whole-number pixel size; 1 is the authored font
 * @returns {{ canvas: HTMLCanvasElement, w: number, h: number,
 *   draw(ctx: CanvasRenderingContext2D, text: string, x: number, y: number): void }}
 */
export function bakeFont(css = '#fff', scale = 1) {
  const n = FONT_CHARS.length;
  const w = GLYPH_W * scale, h = GLYPH_H * scale;
  const canvas = document.createElement('canvas');
  canvas.width = n * w;
  canvas.height = h;
  const g = canvas.getContext('2d');
  g.fillStyle = css;
  for (let i = 0; i < n; i++) {
    for (let y = 0; y < GLYPH_H; y++) {
      const bits = ALPHABET.indexOf(ROWS[i * GLYPH_H + y]);
      for (let x = 0; x < GLYPH_W; x++) {
        // Bit 4 is the leftmost pixel: rows were packed most-significant first.
        if (bits & (16 >> x)) g.fillRect(i * w + x * scale, y * scale, scale, scale);
      }
    }
  }
  return {
    canvas,
    w,
    h,
    /** Left-aligned at (x, y); `\n` starts a new line. */
    draw(ctx, text, x, y) {
      let cx = x, cy = y;
      for (const ch of text) {
        if (ch === '\n') { cx = x; cy += h; continue; }
        const i = FONT_CHARS.indexOf(ch);
        // An unknown character advances without drawing, so a stray glyph
        // never shifts the rest of the line.
        if (i >= 0) ctx.drawImage(canvas, i * w, 0, w, h, cx, cy, w, h);
        cx += w;
      }
    },
  };
}

export function glyphBits(ch) {
  const i = FONT_CHARS.indexOf(ch);
  if (i < 0) return null;
  const out = [];
  for (let y = 0; y < GLYPH_H; y++) {
    const bits = ALPHABET.indexOf(ROWS[i * GLYPH_H + y]);
    for (let x = 0; x < GLYPH_W; x++) out.push((bits & (16 >> x)) ? 1 : 0);
  }
  return out;
}
