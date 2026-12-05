const { getDefaultConfig } = require("expo/metro-config");

const upstream = require(
  getDefaultConfig(__dirname).transformer.babelTransformerPath,
);

module.exports.transform = (input) =>
  upstream.transform(
    input.filename.endsWith(".a2ui.jsonl")
      ? { ...input, src: `export default ${JSON.stringify(input.src)};` }
      : input,
  );
