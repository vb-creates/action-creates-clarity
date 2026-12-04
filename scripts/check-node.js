const major = Number(process.versions.node.split(".")[0]);
if (major < 22) {
  console.error(`ACC needs Node.js 22 or newer. This machine is on ${process.version}.`);
  process.exit(1);
}
