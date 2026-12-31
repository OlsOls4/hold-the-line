import { build } from "esbuild";

/**
 * @brief Bundle the published API so the host can load it as plain Node ESM.
 */
async function bundleApi()
{
  await build({
    entryPoints: ["server/published.ts"],
    outfile: "api/[...path].js",
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    packages: "external",
    logLevel: "info",
  });
}

await bundleApi();
