const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");
const {
  getBundleModeMetroConfig,
} = require("react-native-worklets/bundleMode");

const config = getDefaultConfig(__dirname);
config.resolver.sourceExts.push("jsonl");
config.transformer.babelTransformerPath =
  require.resolve("./metro-jsonl-transformer.cjs");
const workletsRoot = path.dirname(
  require.resolve("react-native-worklets/package.json"),
);
config.watchFolders.push(path.join(workletsRoot, ".worklets"));

module.exports = getBundleModeMetroConfig(config);
