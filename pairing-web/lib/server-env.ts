/** Server-only CineSubz integration settings. */
export const env = {
  mochiApiKey: (process.env.MOCHI_API_KEY || "").trim(),
  cinesubzApiBaseUrl: (process.env.CINESUBZ_API_BASE_URL || "https://mochi-apis.koyeb.app").replace(/\/+$/, ""),
};
