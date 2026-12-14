import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, watch } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { createServer } from 'node:net';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const android = join(root, 'android');
const watchMode = process.argv.includes('--watch');
if (watchMode && process.platform === 'win32') {
  const key = createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 20);
  const server = createServer();
  try {
    await new Promise((resolveListen, reject) => {
      server.once('error', reject);
      server.listen(`\\\\.\\pipe\\medicalbot-usb-${key}`, resolveListen);
    });
  } catch (error) {
    if (error.code === 'EADDRINUSE' || error.code === 'EACCES') {
      console.log('A USB watcher is already running or its lock is unavailable.');
      process.exit(1);
    }
    throw error;
  }
}
const localProperties = join(android, 'local.properties');
const sdkProperty = existsSync(localProperties)
  ? readFileSync(localProperties, 'utf8').match(/^sdk\.dir\s*=\s*(.+)$/m)?.[1].trim().replace(/\\:/g, ':').replace(/\\\\/g, '\\')
  : undefined;
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || sdkProperty;
if (!sdk) throw new Error('Android SDK not found. Set ANDROID_HOME or configure android/local.properties in Android Studio.');
const adb = join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
if (!existsSync(adb)) throw new Error(`adb not found at ${adb}. Install Android SDK Platform-Tools.`);

function compatibleJava(path) {
  if (!path) return false;
  const executable = join(path, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
  const result = spawnSync(executable, ['-version'], { encoding: 'utf8' });
  const major = Number((result.stderr || '').match(/version "(\d+)/)?.[1]);
  return result.status === 0 && major >= 17 && major <= 21;
}
const javaCandidates = [process.env.JAVA_HOME, process.env.USERPROFILE && join(process.env.USERPROFILE, '.jdks', 'jbr-21.0.11'), process.env.ProgramFiles && join(process.env.ProgramFiles, 'Android', 'Android Studio', 'jbr')];
const javaHome = javaCandidates.find(compatibleJava);
if (!javaHome) throw new Error('A compatible JDK (17–21) was not found. Set JAVA_HOME to JDK 21.');
const env = { ...process.env, JAVA_HOME: javaHome, PATH: `${join(javaHome, 'bin')}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH}` };
if (!env.ANDROID_USER_HOME && process.env.USERPROFILE) env.ANDROID_USER_HOME = join(process.env.USERPROFILE, '.android');

function run(command, args, cwd = root) {
  return new Promise((resolveRun, reject) => {
    const child = process.platform === 'win32' && /\.(cmd|bat)$/i.test(command)
      ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${[command, ...args].map(arg => `"${arg.replaceAll('"', '""')}"`).join(' ')}"`], { cwd, env, stdio: 'inherit', windowsHide: true, windowsVerbatimArguments: true })
      : spawn(command, args, { cwd, env, stdio: 'inherit', windowsHide: true });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolveRun() : reject(new Error(`${command} failed (exit ${code}).`)));
  });
}

function device() {
  const result = spawnSync(adb, ['devices'], { encoding: 'utf8', env });
  if (result.status !== 0) throw new Error('Could not contact adb.');
  const devices = result.stdout.split(/\r?\n/).map(line => line.trim().split(/\s+/)).filter(parts => parts[1] === 'device').map(parts => parts[0]);
  const selected = process.env.ANDROID_SERIAL;
  if (selected) return devices.includes(selected) ? selected : null;
  if (devices.length > 1) throw new Error('Multiple devices connected. Set ANDROID_SERIAL to select one.');
  return devices[0] || null;
}

let busy = false;
let dirty = true;
let installedDevice = null;
let warned = false;
let failed = false;
async function update() {
  if (busy) return;
  let serial;
  try { serial = device(); } catch (error) { if (!warned) console.error(error.message); warned = true; return; }
  if (!serial) { if (!warned) console.log('Waiting for a USB debugging connection.'); warned = true; installedDevice = null; failed = false; return; }
  warned = false;
  if (failed) return;
  if (!dirty && installedDevice === serial) return;
  busy = true;
  const needsBuild = dirty;
  dirty = false;
  try {
    if (needsBuild) {
      console.log('Building web assets and syncing Android…');
      const npmCli = process.env.npm_execpath || join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
      if (existsSync(npmCli)) await run(process.execPath, [npmCli, 'run', 'cap:sync']);
      else await run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'cap:sync']);
      await run(process.platform === 'win32' ? join(android, 'gradlew.bat') : join(android, 'gradlew'), [':app:assembleDebug'], android);
    }
    console.log('Installing debug APK on the connected phone…');
    await run(adb, ['-s', serial, 'install', '-r', join(android, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')]);
    installedDevice = serial;
    console.log('Phone updated successfully.');
  } catch (error) {
    dirty = true;
    failed = true;
    console.error(error.message);
    if (!watchMode) process.exitCode = 1;
    else console.log('Fix the error, then save a project file to retry.');
  } finally { busy = false; }
}

if (!watchMode) {
  if (!device()) { console.error('No authorized Android device found. Connect a phone and enable USB debugging.'); process.exitCode = 1; }
  else await update();
} else {
  console.log('Watching project files. Keep this terminal open; press Ctrl+C to stop.');
  const directories = ['src', 'public', 'android/app/src/main/java', 'android/app/src/main/res'];
  const files = ['package.json', 'package-lock.json', 'capacitor.config.json', 'index.html', 'android/app/src/main/AndroidManifest.xml', 'android/app/build.gradle'];
  const snapshot = () => {
    const entries = [];
    const collect = (path, label) => {
      if (label === 'android/app/src/main/res/xml/config.xml') return;
      try {
        const stat = statSync(path);
        if (stat.isDirectory()) {
          for (const name of readdirSync(path)) collect(join(path, name), `${label}/${name}`);
        } else if (stat.isFile()) entries.push(`${label}:${stat.size}:${stat.mtimeMs}`);
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    };
    for (const path of [...directories, ...files]) collect(join(root, path), path);
    return entries.sort().join('\n');
  };
  let lastSnapshot = snapshot();
  let scanTimer;
  const checkForChanges = () => {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      const next = snapshot();
      if (next !== lastSnapshot) { lastSnapshot = next; dirty = true; failed = false; }
    }, 500);
  };
  for (const dir of directories) {
    const path = join(root, dir);
    if (!existsSync(path)) continue;
    watch(path, { recursive: true }, (_event, filename) => {
      const relative = String(filename || '').replaceAll('\\', '/');
      if (dir === 'android/app/src/main/res' && (relative === 'xml' || relative === 'xml/config.xml')) return;
      checkForChanges();
    });
  }
  for (const name of files) {
    const path = join(root, name);
    if (existsSync(path)) watch(path, checkForChanges);
  }
  await update();
  setInterval(update, 5000);
}
