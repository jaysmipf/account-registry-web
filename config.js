// Settings for connecting to the app's iCloud container.
//
// Web keys (API tokens) are made in CloudKit Console › Account Registry's container ›
// Tokens & Keys › API Tokens, one per environment. They aren't secrets: each only works from the
// website addresses allowed on it, and only reads what the signed-in Apple Account owns or has
// been shared.
export const config = {
  containerIdentifier: "iCloud.com.solid.education.AccountRegistry",
  // The website uses production (TestFlight and App Store data). Adding "?env=dev" to the
  // address opens development instead (builds from Bitrig), for testing.
  environment: "production",
  apiTokens: {
    development: "",
    production: "",
  },
  // Signed in with no activity for this long, the website signs out, since it shows finances.
  idleSignOutMinutes: 30,
};
