import { decode, encode, hasPngSignature, convertIndexedToRgb } from 'fast-png';

export { encode, hasPngSignature };

// Keep PNG samples independent of alpha and browser colour management.
export function decodeRGBA(bytes) {
  const png = decode(bytes, { checkCrc: true });
  const { width, height, depth, transparency } = png;
  if (depth === 16) throw new Error('16-bit PNGs are not supported. Convert to 8-bit explicitly before processing.');
  let { data, channels } = png;
  if (png.palette) {
    data = convertIndexedToRgb(png);
    channels = png.palette[0].length;
  }
  const rgba = new Uint8ClampedArray(width * height * 4);
  const max = (1 << depth) - 1;
  const stride = Math.ceil(width * depth / 8);
  for (let p = 0; p < width * height; p++) {
    const i = p * channels;
    const o = p * 4;
    let gray = data[i];
    if (!png.palette && depth < 8) {
      const x = p % width;
      gray = (data[Math.floor(p / width) * stride + Math.floor(x * depth / 8)] >>> (8 - depth - (x * depth % 8))) & max;
    }
    if (channels <= 2) {
      rgba[o] = rgba[o + 1] = rgba[o + 2] = depth < 8 ? Math.round(gray * 255 / max) : gray;
      rgba[o + 3] = channels === 2 ? data[i + 1] : (transparency?.[0] === gray ? 0 : 255);
    } else {
      rgba[o] = data[i];
      rgba[o + 1] = data[i + 1];
      rgba[o + 2] = data[i + 2];
      rgba[o + 3] = channels === 4 ? data[i + 3] :
        (transparency?.length === 3 && transparency.every((v, c) => v === data[i + c]) ? 0 : 255);
    }
  }
  return { width, height, data: rgba };
}
