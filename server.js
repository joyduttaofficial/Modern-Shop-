// Production entry point (Hostinger "Entry file": server.js).
// Runs the server bundle produced by `npm run build` (dist/server.cjs).
process.env.NODE_ENV ??= "production";
await import("./dist/server.cjs");
