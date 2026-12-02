#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const color = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (s) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
const bold = paint("1");
const dim = paint("2");
const red = paint("31");

const has = (re) => (names) => names.find((n) => re.test(n));

// Order matters: cross-platform engines first, then the native fallbacks.
const signatures = [
  { name: "Flutter", tint: "36", test: has(/(^|\/)(libflutter\.so|flutter_assets\/|Flutter\.framework\/)/) },
  { name: "React Native", tint: "34", test: has(/libreactnativejni\.so|libhermes\.so|index\.android\.bundle|main\.jsbundle|React\.framework\/|hermes\.framework\//) },
  { name: "Unity", tint: "37", test: has(/libunity\.so|libil2cpp\.so|UnityFramework\.framework\//) },
  { name: "Unreal", tint: "37", test: has(/libUE4\.so|libUnreal\.so/) },
  { name: "Godot", tint: "37", test: has(/libgodot_android\.so/) },
  { name: "Cocos", tint: "37", test: has(/libcocos2d\w*\.so|libcocos\.so/) },
  { name: ".NET MAUI / Xamarin", tint: "35", test: has(/libmonodroid\.so|libxamarin-app\.so|assemblies\/.+\.dll|Xamarin\.\w+\.dll/) },
  { name: "NativeScript", tint: "32", test: has(/libNativeScript\.so|NativeScript\.framework\//) },
  { name: "Capacitor / Ionic", tint: "34", test: has(/capacitor\.config\.json|public\/cordova\.js/) },
  { name: "Cordova", tint: "34", test: has(/assets\/www\/cordova\.js|www\/cordova\.js/) },
  { name: "Kotlin Multiplatform", tint: "35", test: has(/ComposeApp\.framework\/|shared\.framework\/.*kotlin|libkn_|\.klib/) },
  { name: "Native (Compose)", tint: "32", test: has(/androidx\.compose\.(ui|runtime)[^/]*\.version$/) },
  { name: "Native (Kotlin)", tint: "32", test: has(/\.kotlin_module$|^kotlin\/.+\.kotlin_builtins$/) },
  { name: "SwiftUI / Swift", tint: "33", test: has(/libswiftCore\.dylib|\.swiftmodule|_CodeSignature\/.*\.app\/.*swift/i) },
];

const fallback = (names) =>
  names.some((n) => /^classes\d*\.dex$/.test(n))
    ? { name: "Native Android", tint: "32", evidence: "classes.dex, no engine found" }
    : names.some((n) => /^Payload\/[^/]+\.app\//.test(n))
      ? { name: "Objective-C / Swift", tint: "33", evidence: "native iOS bundle, no engine found" }
      : { name: "Resources only", tint: "2", evidence: "no code inside", skip: true };

function detect(names) {
  for (const s of signatures) {
    const hit = s.test(names);
    if (hit) return { name: s.name, tint: s.tint, evidence: hit };
  }
  return fallback(names);
}

// A zip keeps its file index (central directory) at the end, so the tail
// of the archive is enough to list every file without reading the rest.
function entriesFromTail(tail) {
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip file");
  const count = tail.readUInt16LE(eocd + 10);
  const cdSize = tail.readUInt32LE(eocd + 12);
  let p = eocd - cdSize;
  if (p < 0) throw new Error("index is larger than the bytes read");
  const names = [];
  for (let i = 0; i < count && tail.readUInt32LE(p) === 0x02014b50; i++) {
    const nameLen = tail.readUInt16LE(p + 28);
    const extraLen = tail.readUInt16LE(p + 30);
    const commentLen = tail.readUInt16LE(p + 32);
    names.push(tail.toString("utf8", p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

function indexSize(tail) {
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) return tail.readUInt32LE(i + 12) + (tail.length - i);
  }
  return -1;
}

function listLocal(file) {
  const fd = fs.openSync(file, "r");
  try {
    const size = fs.fstatSync(fd).size;
    const read = (n) => {
      const len = Math.min(n, size);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      return buf;
    };
    let tail = read(70000);
    const need = indexSize(tail);
    if (need > tail.length) tail = read(need + 1024);
    return entriesFromTail(tail);
  } finally {
    fs.closeSync(fd);
  }
}

const adb = (serial, args, opts = {}) =>
  execFileSync("adb", [...(serial ? ["-s", serial] : []), ...args], { maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"], ...opts });

function listRemote(serial, apk) {
  const size = Number(adb(serial, ["shell", "stat", "-c", "%s", apk]).toString().trim());
  const pull = (n) => adb(serial, ["exec-out", "tail", "-c", String(Math.min(n, size)), apk]);
  let tail = pull(70000);
  const need = indexSize(tail);
  if (need > tail.length) tail = pull(need + 1024);
  return entriesFromTail(tail);
}

function scanDevice(serial, all) {
  const list = adb(serial, ["shell", "pm", "list", "packages", ...(all ? [] : ["-3"])]).toString();
  const packages = list.split("\n").map((l) => l.replace("package:", "").trim()).filter(Boolean).sort();
  const results = [];
  for (const [i, pkg] of packages.entries()) {
    if (process.stderr.isTTY) process.stderr.write(`\r\x1b[2K${dim(`scanning ${i + 1}/${packages.length}  ${pkg}`)}`);
    try {
      const apks = adb(serial, ["shell", "pm", "path", pkg]).toString().split("\n").map((l) => l.replace("package:", "").trim()).filter(Boolean);
      const names = apks.flatMap((a) => listRemote(serial, a));
      results.push({ app: pkg, ...detect(names) });
    } catch (e) {
      results.push({ app: pkg, name: "Unreadable", tint: "2", evidence: e.message.split("\n")[0] });
    }
  }
  if (process.stderr.isTTY) process.stderr.write("\r\x1b[2K");
  return results;
}

function printTable(results) {
  const width = Math.min(48, Math.max(...results.map((r) => r.app.length)));
  for (const r of results) {
    const app = r.app.length > width ? r.app.slice(0, width - 1) + "…" : r.app.padEnd(width);
    console.log(`  ${app}  ${paint(r.tint)(bold(r.name.padEnd(20)))} ${dim(r.evidence)}`);
  }
}

function printSummary(results) {
  results = results.filter((r) => !r.skip);
  const counts = {};
  for (const r of results) counts[r.name] = (counts[r.name] || 0) + 1;
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const total = results.length;
  console.log(`\n  ${bold(`${total} apps`)}\n`);
  for (const [name, n] of rows) {
    const pct = Math.round((n / total) * 100);
    const tint = results.find((r) => r.name === name).tint;
    const bar = "█".repeat(Math.max(1, Math.round((n / total) * 30)));
    console.log(`  ${name.padEnd(20)} ${paint(tint)(bar)} ${bold(`${pct}%`)} ${dim(`(${n})`)}`);
  }
  console.log();
}

const help = `
  ${bold("whatbuilt")}  tells you what a mobile app was built with

  ${bold("Usage")}
    npx whatbuilt app.apk            check an APK, AAB, IPA or XAPK
    npx whatbuilt *.apk              check several files
    npx whatbuilt --device           scan every app on a phone plugged in with USB debugging
    npx whatbuilt --device --all     include system apps

  ${bold("Options")}
    --serial <id>   pick a device when more than one is connected
    --json          print JSON instead of a table

  Reads only each app's file index, so it never needs the full download.
`;

function main() {
  const args = process.argv.slice(2);
  const json = args.includes("--json");
  const serialAt = args.indexOf("--serial");
  const serial = serialAt >= 0 ? args[serialAt + 1] : undefined;
  const files = args.filter((a, i) => !a.startsWith("-") && !(serialAt >= 0 && i === serialAt + 1));

  if (args.includes("--help") || args.includes("-h") || (!args.includes("--device") && files.length === 0)) {
    console.log(help);
    return;
  }

  let results;
  if (args.includes("--device")) {
    try {
      adb(serial, ["get-state"]);
    } catch {
      console.error(red("\n  No phone found. Plug it in, turn on USB debugging, and check `adb devices`.\n"));
      process.exitCode = 1;
      return;
    }
    results = scanDevice(serial, args.includes("--all"));
  } else {
    results = files.map((f) => {
      try {
        return { app: path.basename(f), ...detect(listLocal(f)) };
      } catch (e) {
        return { app: path.basename(f), name: "Unreadable", tint: "2", evidence: e.message };
      }
    });
  }

  if (json) {
    console.log(JSON.stringify(results.map(({ tint, skip, ...r }) => r), null, 2));
    return;
  }
  console.log();
  printTable(results);
  if (results.length > 1) printSummary(results);
  else console.log();
}

main();
