// Production entry point (Hostinger "Entry file": server.js).
// Runs the server bundle produced by `npm run build` (dist/server.cjs).
// No top-level await: Hostinger's runtime loads this file with require().
process.env.NODE_ENV ??= "production";
import("./dist/server.cjs").catch((err) => {
  console.error(err);
  process.exit(1);
});
