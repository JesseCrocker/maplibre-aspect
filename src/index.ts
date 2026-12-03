import { AspectSource } from "./aspect-source";
import { aspectDegrees, computeGradients, renderAspect } from "./aspect";
import {
  buildColorLut,
  colorForAspect,
  colorSchemes,
  DEFAULT_COLOR_SCHEME,
  normalizeColorScheme,
} from "./color-scheme";
import { parseColor } from "./color";
import { decodeParsedImage } from "./decode-image";
import { encodePng } from "./png";
import { HeightTile } from "./height-tile";
import { LocalDemManager } from "./local-dem-manager";
import { normalizeOptions } from "./options";
import CONFIG from "./config";

export type { AspectSource } from "./aspect-source";
export type { GradientGrid, RenderAspectParams } from "./aspect";
export type { HeightTile } from "./height-tile";
export type { LocalDemManager } from "./local-dem-manager";
export type {
  AspectColorScheme,
  AspectPixels,
  AspectRange,
  AspectTileOptions,
  ColorInput,
  DemTile,
  DiscreteColorScheme,
  Encoding,
  NormalizedAspectTileOptions,
  NormalizedColorScheme,
  NormalizedDiscreteColorScheme,
  NormalizedRampColorScheme,
  RampColorsColorScheme,
  RampStopsColorScheme,
  RGBA,
  Timing,
} from "./types";

const exported = {
  AspectSource,
  colorSchemes,
  DEFAULT_COLOR_SCHEME,
  parseColor,
  normalizeOptions,
  normalizeColorScheme,
  colorForAspect,
  buildColorLut,
  computeGradients,
  aspectDegrees,
  renderAspect,
  encodePng,
  HeightTile,
  LocalDemManager,
  decodeParsedImage,
  set workerUrl(url: string) {
    CONFIG.workerUrl = url;
  },
  get workerUrl() {
    return CONFIG.workerUrl;
  },
};
export default exported;
