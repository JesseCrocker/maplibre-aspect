import mlaspect, {
  type AspectSource,
  type AspectTileOptions,
  type GradientGrid,
  type NormalizedAspectTileOptions,
  type NormalizedColorScheme,
  type NormalizedDiscreteColorScheme,
  type NormalizedRampColorScheme,
  type RenderAspectParams,
  type RGBA,
} from "maplibre-aspect";
import mlcontour from "maplibre-contour";
import maplibregl from "maplibre-gl";

const demSource = new mlcontour.DemSource({
  url: "https://tiles.mapterhorn.com/{z}/{x}/{y}.webp",
  encoding: "terrarium",
  maxzoom: 17,
  sparse: true,
});
demSource.setupMaplibre(maplibregl);

// share maplibre-contour's cached DEM tiles
const aspectSource: AspectSource = new mlaspect.AspectSource({
  url: demSource.sharedDemProtocolUrl,
  encoding: "terrarium",
  maxzoom: 17,
  sparse: true,
});
aspectSource.setupMaplibre(maplibregl);

const options: AspectTileOptions = {
  colors: {
    type: "ramp",
    colors: ["#2166ac", "#f7f7f7", "#b2182b", "#f7f7f7", "#2166ac"],
    range: [0, 360],
  },
  flatColor: "rgba(0, 0, 0, 0)",
  minSlope: 2,
};

// the types of the values the exported functions take and return
const normalized: NormalizedAspectTileOptions =
  mlaspect.normalizeOptions(options);
const scheme: NormalizedColorScheme = normalized.colors;
const legend: RGBA[] = [0, 90, 180, 270].map((aspect) =>
  mlaspect.colorForAspect(scheme, aspect),
);
const discrete: NormalizedDiscreteColorScheme | NormalizedRampColorScheme =
  mlaspect.normalizeColorScheme(mlaspect.colorSchemes.eightDirections);
const render: (params: RenderAspectParams) => unknown = mlaspect.renderAspect;
const gradients: (tile: never) => GradientGrid = mlaspect.computeGradients;
console.log(legend, discrete, render, gradients);

const map = new maplibregl.Map({
  container: "map",
  zoom: 13,
  center: [7.6586, 45.9766],
  style: {
    version: 8,
    sources: {
      dem: {
        type: "raster-dem",
        encoding: "terrarium",
        tiles: [aspectSource.sharedDemProtocolUrl],
        maxzoom: 17,
        tileSize: 512,
      },
      aspect: {
        type: "raster",
        tiles: [aspectSource.aspectProtocolUrl(options)],
        maxzoom: 17,
        tileSize: 512,
      },
      discrete: {
        type: "raster",
        tiles: [
          aspectSource.aspectProtocolUrl({
            colors: mlaspect.colorSchemes.eightDirections,
          }),
        ],
        tileSize: 512,
      },
    },
    layers: [
      { id: "aspect", type: "raster", source: "aspect" },
      { id: "hills", type: "hillshade", source: "dem" },
    ],
  },
});

console.log(map);
