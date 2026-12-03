import { decodeParsedImage } from "./decode-image";
import { encodeDemPixels } from "./encode-dem";
import type { Encoding } from "./types";

// mapbox-encoded elevations can not go below -10000 meters
const elevations = [
  -9999.9,
  -432.123,
  -0.5,
  -1 / 256,
  0,
  1 / 256,
  0.3,
  1,
  255.99,
  256,
  1234.567,
  4478.25,
  8848.86,
];

test.each<[Encoding, number]>([
  ["terrarium", 1 / 512],
  ["mapbox", 0.05],
])("%s round trips through decodeParsedImage", (encoding, tolerance) => {
  const data = Float32Array.from(elevations);
  const rgba = encodeDemPixels(
    { width: data.length, height: 1, data },
    encoding,
  );
  const decoded = decodeParsedImage(data.length, 1, encoding, rgba);
  for (let i = 0; i < data.length; i++) {
    expect(Math.abs(decoded.data[i] - data[i])).toBeLessThanOrEqual(
      tolerance + 1e-6,
    );
    expect(rgba[i * 4 + 3]).toBe(255);
  }
});

test("terrarium encodes exact values exactly", () => {
  const data = Float32Array.from([0, 1.5, -2.25, 100.00390625]);
  const rgba = encodeDemPixels({ width: 4, height: 1, data }, "terrarium");
  expect(Array.from(decodeParsedImage(4, 1, "terrarium", rgba).data)).toEqual(
    Array.from(data),
  );
  // 0 meters is 32768 = 128 * 256
  expect(Array.from(rgba.slice(0, 4))).toEqual([128, 0, 0, 255]);
});

test("unknown elevations are encoded as the lowest value and out of range values clamp", () => {
  const data = Float32Array.from([NaN, -1e8, 1e8]);
  const terrariumPixels = encodeDemPixels(
    { width: 3, height: 1, data },
    "terrarium",
  );
  // (0, 0, 0), the nodata value tilesets use, so tiles built from a lower zoom match the tileset's own tiles
  expect(Array.from(terrariumPixels.slice(0, 4))).toEqual([0, 0, 0, 255]);
  const terrarium = decodeParsedImage(3, 1, "terrarium", terrariumPixels).data;
  expect(terrarium[0]).toBe(-32768);
  expect(terrarium[1]).toBe(-32768);
  expect(terrarium[2]).toBeCloseTo(32768 - 1 / 256, 5);
  const mapboxPixels = encodeDemPixels({ width: 3, height: 1, data }, "mapbox");
  expect(Array.from(mapboxPixels.slice(0, 4))).toEqual([0, 0, 0, 255]);
  const mapbox = decodeParsedImage(3, 1, "mapbox", mapboxPixels).data;
  expect(mapbox[0]).toBe(-10000);
  expect(mapbox[1]).toBe(-10000);
  expect(mapbox[2]).toBeCloseTo(-10000 + 0xffffff * 0.1, 0);
});
