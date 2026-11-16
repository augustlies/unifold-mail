// Metro 与 jest-expo 共用同一份 Babel 配置（Expo SDK 58 / React Native 0.88）。
module.exports = function babelConfig(api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
  };
};
