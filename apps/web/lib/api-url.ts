/**
 * Where our server code reaches the API. The same as in next.config.ts, but read when the server
 * starts: set it for the build too.
 */
export const API_URL = process.env.API_URL ?? 'http://127.0.0.1:4000';
