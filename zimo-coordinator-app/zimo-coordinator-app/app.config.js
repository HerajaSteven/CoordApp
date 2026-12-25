// Plain-HTTP traffic is allowed only in development builds, where the app
// talks to a local API (10.0.2.2 / localhost). Preview and production builds
// use the HTTPS API from eas.json and refuse cleartext.
module.exports = ({ config }) => {
  const profile = process.env.EAS_BUILD_PROFILE;
  const isDev = !profile || profile === 'development';
  return {
    ...config,
    android: { ...config.android, usesCleartextTraffic: isDev },
  };
};
