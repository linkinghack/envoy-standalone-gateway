import { readFile, writeFile } from "node:fs/promises";

const [path, epochText, version, revision, sourceURL] = process.argv.slice(2);
if (!path || !epochText || !version || !revision || !sourceURL) {
  throw new Error("usage: normalize-spdx.mjs <path> <epoch> <version> <revision> <source-url>");
}
const epoch = Number.parseInt(epochText, 10);
if (!Number.isSafeInteger(epoch) || epoch <= 0) {
  throw new Error(`invalid SOURCE_DATE_EPOCH: ${epochText}`);
}

const document = JSON.parse(await readFile(path, "utf8"));
document.creationInfo ??= {};
document.creationInfo.created = new Date(epoch * 1000).toISOString().replace(".000Z", "Z");
document.documentNamespace = `${sourceURL.replace(/\.git$/, "")}/spdx/esgw-${encodeURIComponent(version)}/${revision}`;
await writeFile(path, `${JSON.stringify(document, null, 2)}\n`, { mode: 0o644 });
