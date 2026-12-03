module.exports = function (api) {
  api.cache(true);

  return {
    // Configure Worklets once below so Bundle Mode keeps its required options.
    presets: [["babel-preset-expo", { worklets: false, reanimated: false }]],
    plugins: [
      [
        "react-native-worklets/plugin",
        {
          bundleMode: true,
          importForwarding: { moduleNames: ["remend"] },
        },
      ],
    ],
  };
};
