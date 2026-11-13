#!/usr/bin/env node
// Software developer workflow: isolated full-system development, never a deployment.
import {createHash} from 'node:crypto';
import {spawn, spawnSync} from 'node:child_process';
import {createServer} from 'node:net';
import {promises as fs} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = await fs.realpath(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
const identity = createHash('sha256').update(process.platform === 'win32' ? root.toLowerCase() : root).digest('hex').slice(0, 12);
const state = path.join(root, `.system-development-${identity}`);
const container = `taproom-system-mongo-${identity}`;
const volume = `taproom-system-data-${identity}`;
const database = `taproom_system_development_${identity}`;
const replicaSet = 'taproom-system-development', mongoPort = 27038, appPort = 3030;
const image = 'mongo:8.0';
const feedbackHistory = 'e8a0daa708dc9c2b69fc49edda97136494ccb340:docs/system-user-guide.md';
const dependency = '7cb5ddcd1619298ef39d5ce41648c3895334bbaa';
const labelKey = 'dev.taproom.system', ownerKey = 'dev.taproom.system.owner';
const labels = {[labelKey]: '1', [ownerKey]: identity};
const uri = `mongodb://127.0.0.1:${mongoPort}/?replicaSet=${replicaSet}`;
let action = 'check', offlineInstall = false, publicNpmCache;
const dockerFormat = '{"labels":{{json .Config.Labels}},"image":{{json .Config.Image}},"imageId":{{json .Image}},"network":{{json .HostConfig.NetworkMode}},"ports":{{json .HostConfig.PortBindings}},"mounts":{{json .Mounts}},"tmpfs":{{json .HostConfig.Tmpfs}},"cmd":{{json .Config.Cmd}},"running":{{json .State.Running}}}';
const expectedCommand = ['mongod', '--replSet', replicaSet, '--port', String(mongoPort), '--bind_ip_all'];
let foreground, activeChild, interrupted = false, lock, dockerEndpoint;

function fail(message) {throw new Error(message);}
const usage = '用法：node scripts/system.mjs check|install|start|tests|stop|health [选项]\ninstall/start: --offline-install [--public-npm-cache 已知公共缓存目录]\nhealth: --configured-env [--json]（仅显式使用已设置的 MONGODB_URI 和 MONGODB_DB，不读取 .env）';
export function parseArguments(args) {
  const result = {action: args[0] || 'check', offlineInstall: false, publicNpmCache: undefined, configuredEnv: false, json: false};
  if (['help', '--help', '-h'].includes(result.action)) return {...result, action: 'help'};
  if (!['check', 'install', 'start', 'tests', 'stop', 'health'].includes(result.action)) fail(usage);
  const seen = new Set();
  for (let index = 1; index < args.length; index++) {
    const arg = args[index];
    if (seen.has(arg)) fail('参数不能重复。\n' + usage);
    seen.add(arg);
    if (arg === '--offline-install' && ['start', 'install'].includes(result.action)) result.offlineInstall = true;
    else if (arg === '--public-npm-cache' && ['start', 'install'].includes(result.action)) {
      const value = args[++index];
      if (!value || value.startsWith('--') || /[\u0000-\u001f\u007f]/.test(value)) fail('请明确指定一个已知公共 npm 缓存目录。');
      result.publicNpmCache = value;
    } else if (arg === '--configured-env' && result.action === 'health') result.configuredEnv = true;
    else if (arg === '--json' && result.action === 'health') result.json = true;
    else fail(usage);
  }
  if (result.action === 'health' && !result.configuredEnv) fail('health 默认不连接任何数据库。请明确加 --configured-env，并在受控终端设置 MONGODB_URI 与 MONGODB_DB。');
  return result;
}
function nodeCheck() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || major === 22 && minor < 13) fail('需要 Node.js 22.13 或更新版本。');
}
async function noEnvironmentFiles() {
  // Names only: never open, parse, copy or print any environment file contents.
  const blocked = (await fs.readdir(root)).filter(name => /^\.env/i.test(name) && name !== '.env.example' || /^\.npmrc$/i.test(name));
  if (blocked.length) fail('源码目录存在实际 .env 或 .npmrc；隔离开发入口拒绝读取它们。请使用没有实际配置的独立开发检出，不要移动或覆盖已有配置。');
}
async function sourceCheck() {
  await noEnvironmentFiles();
  for (const name of ['package.json', 'package-lock.json', 'Makefile', 'scripts/mongo.mjs', 'app/api/store/route.ts']) {
    if (!await exists(path.resolve(root, name))) fail('缺少完整系统源码，请在包含完整 Git 历史的开发检出中运行 scripts/system.mjs。');
  }
}
async function exists(file) {try {await fs.lstat(file); return true;} catch (error) {if (error.code === 'ENOENT') return false; throw error;}}
export function cleanEnvironment(source, options) {
  // Preserve necessary OS values only. In particular, HOME is never changed.
  const names = ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'ComSpec', 'COMSPEC', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramFiles', 'ProgramFiles(x86)', 'LANG', 'LC_ALL'];
  const env = {};
  for (const name of names) if (source[name] !== undefined) env[name] = source[name];
  return {...env, ...(options.dockerEndpoint ? {DOCKER_HOST: options.dockerEndpoint} : {}), DOCKER_CONFIG: path.join(options.state, 'docker-config'), NPM_CONFIG_USERCONFIG: path.join(options.state, 'npm-user.conf'), NPM_CONFIG_GLOBALCONFIG: path.join(options.state, 'npm-global.conf'), NPM_CONFIG_CACHE: path.join(options.state, 'npm-cache'), NEXT_TELEMETRY_DISABLED: '1', APP_DEPLOYMENT_ENV: 'test', V084_DEVELOPMENT_SERVICE_MODE: 'synthetic', MONGODB_URI: options.uri, MONGODB_DB: options.database, FEEDBACK_WECOM_ENABLED: 'false'};
}
const environment = () => cleanEnvironment(process.env, {state, dockerEndpoint, uri, database});
async function localDockerEndpoint() {
  if (process.platform === 'win32') return 'npipe:////./pipe/docker_engine';
  // Inspect only well-known local socket paths, never Docker contexts or credentials.
  const sockets = ['/var/run/docker.sock', path.join(os.homedir(), '.docker/run/docker.sock'), path.join(os.homedir(), '.docker/desktop/docker.sock')];
  if (typeof process.getuid === 'function') sockets.push(`/run/user/${process.getuid()}/docker.sock`);
  for (const socket of sockets) {try {if ((await fs.stat(socket)).isSocket()) return 'unix://' + socket;} catch (error) {if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;}}
  return 'unix:///var/run/docker.sock';
}
async function safeDirectory(directory) {
  if (await exists(directory)) {const info = await fs.lstat(directory); if (!info.isDirectory() || info.isSymbolicLink()) fail('专属辅助目录不能是符号链接或普通文件。');}
  else await fs.mkdir(directory, {mode: 0o700});
}
async function prepareState() {
  await safeDirectory(state);
  const ownerFile = path.join(state, 'owner.json');
  try {await fs.writeFile(ownerFile, JSON.stringify({version: 1, owner: identity}), {flag: 'wx', mode: 0o600});}
  catch (error) {if (error.code !== 'EEXIST') throw error; if (!(await fs.lstat(ownerFile)).isFile()) fail('辅助目录归属文件无效。'); const owner = JSON.parse(await fs.readFile(ownerFile, 'utf8')); if (owner.owner !== identity || owner.version !== 1) fail('本地辅助目录归属不匹配，拒绝复用。');}
  for (const name of ['npm-user.conf', 'npm-global.conf']) {
    const file = path.join(state, name);
    try {await fs.writeFile(file, '', {flag: 'wx', mode: 0o600});}
    catch (error) {if (error.code !== 'EEXIST') throw error; const info = await fs.lstat(file); if (!info.isFile() || info.size !== 0) fail('隔离 npm 配置必须为空；请使用新的源码目录。');}
  }
  const config = path.join(state, 'docker-config'); await safeDirectory(config);
  if (await exists(path.join(config, 'config.json'))) fail('隔离 Docker 目录包含配置，拒绝读取。请使用新的源码目录。');
}
function run(command, args, {capture = false, allowFailure = false, env = environment()} = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {cwd: root, env, stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', windowsHide: true, detached: process.platform !== 'win32'});
    activeChild = child;
    let output = '', errorOutput = '', settled = false;
    if (capture) {child.stdout.on('data', data => {output += data;}); child.stderr.on('data', data => {errorOutput += data;});}
    child.once('error', error => {if (activeChild === child) activeChild = undefined; settled = true; reject(new Error(error.code === 'ENOENT' ? `未找到 ${command}，请先安装 Node.js 或 Docker Desktop。` : `${command} 无法启动：${error.message}`));});
    child.once('close', (code, signal) => {
      if (activeChild === child) activeChild = undefined;
      if (settled) return;
      if (code === 0 || allowFailure) resolve({code, output: output.trim(), error: errorOutput.trim()});
      else reject(new Error(`${command} 执行失败（${signal || code}）。${capture ? '\n' + errorOutput.trim() : ''}`));
    });
  });
}
const docker = (args, options) => run('docker', args, options);
async function dockerCheck() {
  const result = await docker(['version', '--format', '{{.Server.Os}}'], {capture: true});
  if (result.output !== 'linux') fail('需要可运行 Linux 容器的本机 Docker；Windows 请使用 Docker Desktop 的 Linux containers 模式。');
}
function own(resource) {return resource.labels?.[labelKey] === labels[labelKey] && resource.labels?.[ownerKey] === identity;}
async function inspectContainer() {
  const result = await docker(['container', 'inspect', '--format', dockerFormat, container], {capture: true, allowFailure: true});
  if (result.code !== 0) {if (/No such (object|container)/i.test(result.error)) return null; fail('无法核验专属 Docker 容器；没有修改任何已有容器。');}
  const found = JSON.parse(result.output);
  if (!own(found) || found.image !== image || JSON.stringify(found.cmd) !== JSON.stringify(expectedCommand) || !['default', 'bridge'].includes(found.network)) fail('同名容器的标签、镜像、网络或启动命令不属于本开发工具，拒绝操作。');
  const ports = found.ports || {}, binding = ports[`${mongoPort}/tcp`];
  if (Object.keys(ports).length !== 1 || binding?.length !== 1 || binding[0].HostIp !== '127.0.0.1' || binding[0].HostPort !== String(mongoPort)) fail('专属 Mongo 容器端口配置不符，拒绝操作。');
  if (!found.mounts?.some(mount => mount.Type === 'volume' && mount.Name === volume && mount.Destination === '/data/db') || found.mounts.some(mount => mount.Type === 'bind' || mount.Type === 'volume' && (mount.Name !== volume || mount.Destination !== '/data/db')) || !Object.hasOwn(found.tmpfs || {}, '/data/configdb')) fail('专属容器的数据卷配置不符，拒绝操作。');
  const digests = JSON.parse((await docker(['image', 'inspect', '--format', '{{json .RepoDigests}}', found.imageId], {capture: true})).output);
  if (!digests?.some(digest => /^mongo@sha256:[a-f0-9]{64}$/.test(digest))) fail('无法确认容器来自官方 Mongo 镜像，拒绝操作。');
  return found;
}
async function inspectVolume() {
  const result = await docker(['volume', 'inspect', '--format', '{"labels":{{json .Labels}},"driver":{{json .Driver}},"options":{{json .Options}}}', volume], {capture: true, allowFailure: true});
  if (result.code !== 0) {if (/No such volume/i.test(result.error)) return false; fail('无法核验专属数据卷。');}
  const found = JSON.parse(result.output); if (!own(found) || found.driver !== 'local' || Object.keys(found.options || {}).length) fail('同名数据卷不属于本辅助脚本的普通本地卷，拒绝复用。'); return true;
}
async function portFree(port) {
  await new Promise((resolve, reject) => {
    const server = createServer(); server.once('error', () => reject(new Error(`127.0.0.1:${port} 已占用；本脚本不会停止其他应用或自动改端口。`)));
    server.listen({host: '127.0.0.1', port, exclusive: true}, () => server.close(resolve));
  });
}
async function ensureMongo() {
  let found = await inspectContainer();
  const hasVolume = await inspectVolume();
  if (found && !hasVolume) fail('专属容器缺少可核验的数据卷。');
  if (!found?.running) await portFree(mongoPort);
  if (!hasVolume) await docker(['volume', 'create', '--label', `${labelKey}=1`, '--label', `${ownerKey}=${identity}`, volume]);
  if (!found) {
    if (offlineInstall) {
      const cached = await docker(['image', 'inspect', '--format', '{{json .RepoDigests}}', image], {capture: true, allowFailure: true});
      if (cached.code !== 0 || !JSON.parse(cached.output || 'null')?.some(digest => /^mongo@sha256:[a-f0-9]{64}$/.test(digest))) fail('离线启动需要预先缓存可核验的官方 mongo:8.0 镜像；本工具不会尝试联网拉取。');
    } else await docker(['pull', image]);
    await docker(['run', '--pull=never', '--detach', '--name', container, '--label', `${labelKey}=1`, '--label', `${ownerKey}=${identity}`, '--publish', `127.0.0.1:${mongoPort}:${mongoPort}`, '--mount', `type=volume,source=${volume},target=/data/db`, '--tmpfs', '/data/configdb', image, ...expectedCommand]);
  } else if (!found.running) await docker(['start', container]);
  found = await inspectContainer(); if (!found?.running) fail('专属 Mongo 容器未正常运行。');
  const initialize = `try {const c=rs.conf();if(c._id!==${JSON.stringify(replicaSet)}||c.members.length!==1||c.members[0].host!=="127.0.0.1:${mongoPort}")quit(7);}catch(e){if(e.code!==94&&e.codeName!=="NotYetInitialized")throw e;rs.initiate({_id:${JSON.stringify(replicaSet)},members:[{_id:0,host:"127.0.0.1:${mongoPort}"}]});}`;
  const deadline = Date.now() + 90000;
  let initialized = false;
  while (Date.now() < deadline) {
    if (interrupted) fail('已取消启动。');
    if (!initialized) {const ready = await docker(['exec', container, 'mongosh', '--port', String(mongoPort), '--quiet', '--eval', initialize], {capture: true, allowFailure: true}); if (ready.code === 7) fail('已有副本集配置不符，拒绝重配。'); initialized = ready.code === 0;}
    if (initialized && await isPrimary()) return;
    await new Promise(resolve => setTimeout(resolve, 1000));
  }
  fail('Mongo 副本集在 90 秒内未就绪；请检查 Docker 状态，本脚本不会删除数据卷。');
}
async function isPrimary() {
  const result = await docker(['exec', container, 'mongosh', '--port', String(mongoPort), '--quiet', '--eval', `const h=db.adminCommand({hello:1});quit(h.isWritablePrimary&&h.setName===${JSON.stringify(replicaSet)}?0:8)`], {capture: true, allowFailure: true}); return result.code === 0;
}
async function stopMongo() {
  const found = await inspectContainer();
  if (found) {await inspectVolume(); if (found.running) await docker(['stop', '--time', '10', container]);}
  console.log('专属 Mongo 已停止或原本未运行；容器和数据卷均保留。前台 Next 请在原终端按 Ctrl+C 结束。');
}
async function npm(args) {
  await noEnvironmentFiles();
  const directories = [path.dirname(process.execPath), ...(process.env.PATH || process.env.Path || '').split(path.delimiter).filter(Boolean)];
  for (const directory of directories) {
    const candidates = [path.join(directory, 'node_modules/npm/bin/npm-cli.js'), path.resolve(directory, '../lib/node_modules/npm/bin/npm-cli.js')];
    try {candidates.push(await fs.realpath(path.join(directory, 'npm')));} catch {}
    for (const candidate of candidates) if (candidate.endsWith('npm-cli.js') && await exists(candidate)) {await run(process.execPath, [candidate, ...args]); return;}
  }
  fail('无法找到当前 Node 安装附带的 npm-cli.js，请安装完整的 Node.js LTS 发行版。');
}
async function installDependencies() {
  const args = ['ci', '--no-audit', '--no-fund', ...(offlineInstall ? ['--offline'] : [])];
  if (publicNpmCache) {
    const requested = path.resolve(root, publicNpmCache), info = await fs.lstat(requested).catch(() => null);
    if (!info?.isDirectory() || info.isSymbolicLink()) fail('公共 npm 缓存参数必须指向已存在的普通目录；不会探测或复制用户缓存。');
    const cache = await fs.realpath(requested), contents = await fs.lstat(path.join(cache, '_cacache')).catch(() => null);
    if (!contents?.isDirectory() || contents.isSymbolicLink()) fail('指定目录没有可用的公共 npm _cacache；请显式准备锁定依赖缓存。');
    args.push('--cache', cache);
  }
  await npm(args);
}
async function optionalCapabilities() {
  const python = await exists('/usr/bin/python3'), swift = process.platform === 'darwin' && await exists('/usr/bin/swiftc');
  const materialOcr = process.platform === 'darwin' && await exists(path.join(root, '.runtime/material-ocr'));
  console.log(`平台能力：${process.platform}/${process.arch}；Node ${process.versions.node}。\n可选资料解析（仅检查现有路径，未执行识别）：当前XLSX实现要求/usr/bin/python3=${python ? '发现' : '未发现'}；macOS /usr/bin/swiftc=${swift ? '发现' : '未发现或非macOS'}；本地资料OCR组件=${materialOcr ? '发现' : '未准备或非macOS'}。\nSwift/Vision/PDFKit OCR仅适用于macOS；当前固定Python路径及原生资料解析不能据此宣称跨平台可用。不会自动安装或升级系统工具。\nMacBook、Mac mini、Windows实机及真实设备尚须各自验收，Linux检查不能代替。`);
}
async function health(options) {
  if (!process.env.MONGODB_URI?.trim() || !process.env.MONGODB_DB?.trim()) fail('只读 health 需要显式设置 MONGODB_URI 和 MONGODB_DB；没有默认数据库，不读取 .env。');
  if (!await exists(path.join(root, 'node_modules/tsx'))) fail('缺少锁定依赖，请先运行 node scripts/system.mjs install；health不会自动安装或访问数据库。');
  const env = environment();
  env.MONGODB_URI = process.env.MONGODB_URI;
  env.MONGODB_DB = process.env.MONGODB_DB;
  const result = await run(process.execPath, ['--import', 'tsx', 'scripts/data-health.mts', ...(options.json ? ['--json'] : [])], {env, allowFailure: true});
  process.exitCode = result.code ?? 2;
}
export function targetScripts(makefile, target) {
  const lines = makefile.split(/\r?\n/), scripts = [];
  const start = lines.indexOf(`${target}:`);
  if (start < 0) fail(`源码缺少 Makefile ${target} 目标，拒绝跳过完整回归。`);
  for (let index = start + 1; index < lines.length; index++) {
    const line = lines[index];
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (!/^\s/.test(line)) break;
    const match = /^\t@bash scripts\/run-npm\.sh ([a-z][a-z0-9:-]*)$/.exec(line);
    if (!match) fail(`Makefile ${target} 包含启动器未支持的配方，拒绝部分执行。`);
    scripts.push(match[1]);
  }
  if (!scripts.length || new Set(scripts).size !== scripts.length) fail(`Makefile ${target} 测试入口为空或重复。`);
  return scripts;
}
async function validationPlan() {
  await noEnvironmentFiles();
  await historyCheck();
  // Developers validate the current reviewed working tree, including their changes.
  const makefile = await fs.readFile(path.join(root, 'Makefile'), 'utf8');
  const packageText = await fs.readFile(path.join(root, 'package.json'), 'utf8');
  return compilePlan(makefile, JSON.parse(packageText).scripts);
}
async function historyCheck() {
  try {
    const actual = (await run('git', ['rev-parse', 'HEAD'], {capture: true})).output;
    await run('git', ['cat-file', '-e', `${dependency}^{commit}`], {capture: true});
    await run('git', ['merge-base', '--is-ancestor', dependency, actual], {capture: true});
    const historyType = (await run('git', ['cat-file', '-t', feedbackHistory], {capture: true})).output;
    if (historyType !== 'blob') fail('反馈历史使用说明不是文件对象。');
  } catch {fail('完整开发回归需要 Git、前置 7cb5ddc 及反馈单测读取的 e8a0daa 使用说明历史对象；请使用完整历史检出，不替换测试断言。');}
}
export function compilePlan(makefile, scripts) {
  const basic = targetScripts(makefile, 'test'), databaseTests = targetScripts(makefile, 'test-db');
  for (const name of [...basic, ...databaseTests]) if (typeof scripts?.[name] !== 'string') fail(`缺少 npm 测试入口 ${name}，拒绝部分执行。`);
  // DB scripts only: preserve && order without a shell. Both legacy env-file
  // scripts and explicit-environment scripts use this launcher's fixed isolated
  // Mongo environment; the env-file option is never forwarded to the child.
  const database = databaseTests.map(name => ({name, commands: scripts[name].split(' && ').map(command => {
    const match = /^node (?:--env-file=\.env\.local )?--import tsx (tests\/[A-Za-z0-9._-]+\.(?:ts|mjs))$/.exec(command);
    if (!match) fail(`npm ${name} 包含未支持的数据库命令，拒绝解释任意脚本或跳过检查。`);
    return ['--import', 'tsx', match[1]];
  })}));
  return {basic, database};
}
function cancelOwned(child, group = false) {
  if (!child?.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], {env: environment(), stdio: 'ignore', windowsHide: true, timeout: 5000});
  else {try {process.kill(group ? -child.pid : child.pid, 'SIGTERM');} catch (error) {if (error.code !== 'ESRCH') throw error;}}
}
async function acquireLock() {
  const file = path.join(state, 'start.lock');
  try {lock = await fs.open(file, 'wx', 0o600);}
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (!(await fs.lstat(file)).isFile()) fail('启动锁不是普通文件，拒绝读取。');
    const previous = JSON.parse(await fs.readFile(file, 'utf8'));
    if (previous.owner !== identity || !Number.isInteger(previous.pid)) fail('启动锁归属不明，拒绝修改。');
    try {process.kill(previous.pid, 0); fail('此目录已有启动进程。请先在原终端按 Ctrl+C。');}
    catch (error) {if (error.code !== 'ESRCH') throw error;}
    await fs.unlink(file); lock = await fs.open(file, 'wx', 0o600);
  }
  await lock.writeFile(JSON.stringify({owner: identity, pid: process.pid}));
}
async function releaseLock() {if (lock) {await lock.close(); lock = undefined; await fs.unlink(path.join(state, 'start.lock')).catch(() => {});}}
async function serve() {
  await noEnvironmentFiles();
  console.log(`\n完整系统独立验收首页：http://127.0.0.1:${appPort}/\n请在本机浏览器打开。首次进入先创建演示管理员；不要输入真实服务商密钥。按 Ctrl+C 结束应用。\n`);
  await new Promise((resolve, reject) => {
    foreground = spawn(process.execPath, [path.join(root, 'node_modules/next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', String(appPort)], {cwd: root, env: environment(), stdio: 'inherit', windowsHide: true});
    foreground.once('error', reject); foreground.once('close', code => {foreground = undefined; if (!interrupted && code !== 0) reject(new Error(`Next 退出：${code}`)); else resolve();});
    if (interrupted) foreground.kill('SIGTERM');
  });
}

export async function main(args = process.argv.slice(2)) {
try {
  const options = parseArguments(args);
  ({action, offlineInstall, publicNpmCache} = options);
  if (action === 'help') {console.log(usage); return;}
  nodeCheck();
  if (action === 'health') {await health(options); return;}
  if (action !== 'stop') await sourceCheck();
  if (['check', 'install', 'start'].includes(action)) await historyCheck();
  if (action === 'install') {await prepareState(); await installDependencies(); console.log('锁定依赖安装完成；未启动数据库或应用。'); return;}
  dockerEndpoint = await localDockerEndpoint();
  // check is read-only and uses a fresh temporary Docker config, never a user config.
  if (action === 'check') {
    const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'taproom-preview-check-'));
    try {
      const env = environment(); env.DOCKER_CONFIG = temporary;
      await new Promise((resolve, reject) => {const child = spawn('docker', ['version', '--format', '{{.Server.Os}}'], {cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true}); let output = ''; child.stdout.on('data', data => {output += data;}); child.once('error', () => reject(new Error('未找到 Docker，请先安装并启动 Docker Desktop。'))); child.once('close', code => code === 0 && output.trim() === 'linux' ? resolve() : reject(new Error('本机 Docker 未就绪，或尚未切换到 Linux containers。')));});
      await portFree(appPort);
      await portFree(mongoPort);
      console.log(`检查通过：完整源码与反馈历史、本机 Docker Linux 容器、无实际 .env。\n完整系统首页仅绑定127.0.0.1:${appPort}/，Mongo仅映射127.0.0.1:${mongoPort}。\n专属容器：${container}\n专属卷：${volume}\n隔离缓存：${path.relative(root, path.join(state, 'npm-cache'))}\nstart 才会安装依赖、建隔离索引并构建；端口冲突拒绝停止其他程序。\n开发构建环境明确标记test，真实腾讯调用保持关闭。`);
      await optionalCapabilities();
    } finally {await fs.rm(temporary, {recursive: true, force: true});}
  } else {
    await prepareState(); await dockerCheck();
    if (action === 'stop') await stopMongo();
    else if (action === 'tests') {
      const plan = await validationPlan();
      const found = await inspectContainer(); if (!found?.running || !await inspectVolume() || !await isPrimary()) fail('请先运行 start 并保持该终端运行，再在第二个终端运行 tests。');
      if (!await exists(path.join(root, 'node_modules/tsx'))) fail('依赖尚未安装，请先运行 start。');
      console.log(`开始完整回归：Makefile test 的 ${plan.basic.length} 个 npm 入口；随后 test-db 的 ${plan.database.length} 个 npm 入口。基础 npm 脚本原样；数据库测试仅以固定隔离环境代替 --env-file=.env.local。`);
      const onSignal = () => {interrupted = true; cancelOwned(activeChild, true);};
      process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal);
      try {
        for (const name of plan.basic) {if (interrupted) fail('已取消测试。'); await npm(['run', name]);}
        for (const item of plan.database) {
          console.log(`\n> ${item.name}（原样测试源码与断言；隔离 Mongo 环境）`);
          for (const args of item.commands) {if (interrupted) fail('已取消测试。'); await noEnvironmentFiles(); await run(process.execPath, args);}
        }
      } finally {process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal);}
      console.log('完整基础与数据库回归已完成，包含导航整合、资料一致性、上下枪、员工权限和反馈；测试库由各测试随机创建并清理。没有调用真实付费服务，不代表本机浏览器、麦克风或语音图片识别已通过。');
    } else {
      await acquireLock();
      const onSignal = () => {interrupted = true; cancelOwned(activeChild, true); cancelOwned(foreground);};
      process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal);
      try {
        await portFree(appPort); await ensureMongo(); if (interrupted) fail('已取消启动。');
        await installDependencies(); if (interrupted) fail('已取消启动。');
        await noEnvironmentFiles();
        await run(process.execPath, ['--input-type=module', '--eval', 'const m=await import("./scripts/mongo.mjs");try{await m.createIndexes(await m.getDb());}finally{await(await m.getClient()).close();}']);
        await npm(['run', 'build']); if (interrupted) fail('已取消启动。'); await serve();
      } finally {
        process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal);
        await stopMongo().catch(() => console.error('未能自动停止专属 Mongo；请稍后运行 stop。'));
        await releaseLock();
      }
    }
  }
} catch (error) {console.error(`开发流程未完成：${error.message}`); process.exitCode = interrupted ? 130 : action === 'health' ? 2 : 1;}
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
