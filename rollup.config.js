import fs from "fs";
import typescript from "@rollup/plugin-typescript";
import terser from "@rollup/plugin-terser";
import resolve from "@rollup/plugin-node-resolve";
import commonjs from "@rollup/plugin-commonjs";
import { dts } from "rollup-plugin-dts";

export const nodeResolve = resolve({
  browser: true,
  preferBuiltins: false,
});

const create = (file, format, plugins = [], output = {}) => ({
  input: "build/mlaspect.js",
  output: {
    name: "mlaspect",
    file,
    format,
    intro: fs.readFileSync("build/bundle_prelude.js", "utf8"),
    ...output,
  },
  treeshake: false,
  plugins,
});

/**
 * Rewrites the exports of the declarations bundled by rollup-plugin-dts to match the bundles, which only have a
 * default export. Every other export becomes type-only: rollup-plugin-dts turns `export type { AspectSource }` of a
 * class into a value export, which would let `import { AspectSource }` type check and then be undefined at runtime.
 *
 * With `cjs: true` it writes CommonJS declarations for `dist/index.cjs`, which does `module.exports = mlaspect`: the
 * default export becomes `export =`, with the types in a namespace merged into it, so that
 * `import mlaspect = require("maplibre-aspect")` gets `mlaspect.AspectSource` and `mlaspect.AspectTileOptions`.
 * Re-exporting a class, even type-only, would make the namespace a value that conflicts with the default export, so
 * the namespace declares the instance type of each class instead.
 */
function declarationExports({ cjs = false } = {}) {
  return {
    name: "declaration-exports",
    renderChunk(code) {
      let defaultExport;
      const types = [];
      const declarations = code.replace(
        /^export (?:type )?\{([^}]*)\};?\n?/gm,
        (_, specifiers) => {
          for (const specifier of specifiers.split(",")) {
            const name = specifier.trim().replace(/^type\s+/, "");
            const isDefault = /^(\S+) as default$/.exec(name);
            if (isDefault) defaultExport = isDefault[1];
            else if (name) types.push(name);
          }
          return "";
        },
      );
      if (!defaultExport || /^export\b/m.test(declarations)) {
        throw new Error(
          "Expected the bundled declarations to only have a default export and type exports",
        );
      }
      if (!cjs) {
        return `${declarations}export { ${defaultExport} as default };\nexport type { ${types.join(", ")} };\n`;
      }
      const classes = new Set(
        [...declarations.matchAll(/^declare (?:abstract )?class (\S+)/gm)].map(
          (match) => match[1],
        ),
      );
      const members = [];
      const otherTypes = [];
      for (const specifier of types) {
        const [local, exported = local] = specifier.split(/\s+as\s+/);
        if (classes.has(local)) {
          members.push(
            `  export type ${exported} = InstanceType<typeof ${local}>;\n`,
          );
        } else {
          otherTypes.push(specifier);
        }
      }
      members.push(`  export type { ${otherTypes.join(", ")} };\n`);
      return `${declarations}declare namespace ${defaultExport} {\n${members.join("")}}\nexport = ${defaultExport};\n`;
    },
  };
}

/** @type {import('rollup').RollupOptions[]} */
export default [
  {
    // the main and worker code are built as AMD chunks that share code, and bundle_prelude.js stitches them
    // into a single file that creates the web worker from a blob URL of the worker and shared chunks
    input: ["src/index.ts", "src/worker.ts"],
    output: {
      dir: "dist/staging",
      format: "amd",
      indent: false,
      chunkFileNames: "shared.js",
      minifyInternalExports: true,
    },
    onwarn: (message) => {
      console.error(message);
      throw message;
    },
    treeshake: true,
    plugins: [
      nodeResolve,
      // tests are type checked by `npm test`, not bundled
      typescript({ exclude: ["src/**/*.test.ts", "src/setup-jest.ts"] }),
      commonjs(),
    ],
  },
  // code compiled against the ES module declarations reads `require("maplibre-aspect").default`, for example
  // TypeScript's `import mlaspect from "maplibre-aspect"` without esModuleInterop, so make it work with the CommonJS
  // build too
  create("dist/index.cjs", "cjs", [], {
    footer: "module.exports.default = module.exports;",
  }),
  create("dist/index.mjs", "esm"),
  create("dist/index.js", "umd"),
  create("dist/index.min.js", "umd", [terser()]),
  {
    // one self-contained declaration file for each module format, which resolves under any moduleResolution
    input: "src/index.ts",
    output: [
      {
        file: "dist/index.d.ts",
        format: "es",
        plugins: [declarationExports()],
      },
      {
        file: "dist/index.d.cts",
        format: "es",
        plugins: [declarationExports({ cjs: true })],
      },
    ],
    onwarn: (message) => {
      console.error(message);
      throw message;
    },
    plugins: [dts()],
  },
];
