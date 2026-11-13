import {networkInterfaces} from 'node:os';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const addresses = [...new Set(Object.values(networkInterfaces()).flatMap(rows => rows || [])
  .filter(row => row.family === 'IPv4' && !row.internal &&
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(row.address))
  .map(row => row.address))];

function run(args, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {stdio: 'inherit', env});
    const forward = signal => child.kill(signal);
    const interrupt = () => forward('SIGINT');
    const terminate = () => forward('SIGTERM');
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', terminate);
    const cleanup = () => {
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', terminate);
    };
    child.once('error', error => { cleanup(); reject(error); });
    child.once('exit', (code, signal) => {
      cleanup();
      if (code === 0) resolve();
      else reject(new Error(`运行结束：${signal || code}`));
    });
  });
}

try {
  if (!existsSync('.env.local') || !existsSync('node_modules/next/dist/bin/next')) {
    throw new Error('请先双击“首次安装.command”完成安装。');
  }
  const ip = process.env.LAN_IP || (addresses.length === 1 ? addresses[0] : undefined);
  if (!ip || !addresses.includes(ip)) {
    throw new Error(addresses.length
      ? `检测到多个内网地址，请指定所用网络：LAN_IP=${addresses[0]} npm run internal:lan\n可选地址：${addresses.join('、')}`
      : '未找到内网 IPv4 地址，请先连接门店 Wi-Fi 或有线网络。');
  }
  // Refuse to rebuild while another service owns the application port.
  await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', () => reject(new Error('3000 端口已被占用，请先在原启动窗口按 Control+C 停止服务，再启动局域网入口。')));
    probe.listen(3000, '0.0.0.0', () => probe.close(resolve));
  });
  const origin = `http://${ip}:3000`;
  const env = {...process.env, APP_LISTEN_HOST: '0.0.0.0', APP_LAN_ORIGIN: origin, APP_SECURE_COOKIES: 'false'};
  console.log(`局域网访问地址：${origin}/\n所有终端使用此地址；保持本机开机并连接同一局域网。\n正在构建，请稍候……`);
  await run(['node_modules/next/dist/bin/next', 'build', '--webpack'], env);
  await run(['--env-file=.env.local', 'scripts/launch.mjs'], env);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
