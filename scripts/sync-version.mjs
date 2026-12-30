// `npm version` から呼ばれ、package.json の version を manifest.json と versions.json に反映する
import fs from "node:fs";

const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");

const { version } = read("package.json");
const manifest = read("manifest.json");
const versions = read("versions.json");

manifest.version = version;
versions[version] = manifest.minAppVersion;

write("manifest.json", manifest);
write("versions.json", versions);
