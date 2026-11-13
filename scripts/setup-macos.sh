#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Official, pinned distributions; no Homebrew or administrator privileges required.
NODE_VERSION=22.14.0
MONGO_VERSION=8.0.32
fail() { echo "安装未完成：$*" >&2; exit 1; }
[[ "$(uname -s)" == Darwin ]] || fail '此安装入口用于 Mac。'
OS_VERSION=$(sw_vers -productVersion)
[[ "${OS_VERSION%%.*}" -ge 14 ]] || fail "当前系统 $OS_VERSION；本版需要 macOS 14 或更新版本。Catalina 10.15 请先升级系统或换用支持的电脑。"
case "$(uname -m)" in
 arm64) NODE_ARCH=arm64; MONGO_ARCH=arm64 ;;
 x86_64) NODE_ARCH=x64; MONGO_ARCH=x86_64 ;;
 *) fail '不支持此处理器架构。' ;;
esac
for tool in curl tar shasum; do command -v "$tool" >/dev/null || fail "缺少工具 $tool"; done
if [[ "${1:-}" == --check ]]; then
 echo "环境检查通过：macOS ${OS_VERSION}，$(uname -m)。将安装 Node ${NODE_VERSION}、MongoDB ${MONGO_VERSION}。"
 exit 0
fi
umask 077
mkdir -p .runtime/node .runtime/mongodb/data .runtime/mongodb/logs
TEMP_DIR=$(mktemp -d "${TMPDIR:-/tmp}/taproom-install.XXXXXX")
trap 'rm -rf "$TEMP_DIR"' EXIT
fetch() { curl --fail --location --retry 3 --connect-timeout 15 --max-time 600 "$1" -o "$2"; }
verify() {
 local expected actual
 expected=$(awk -v file="$2" '$2==file || $2=="*"file {print $1}' "$3")
 # MongoDB publishes a standalone .sha256 file.
 if [[ -z "$expected" ]]; then expected=$(awk 'NR==1 {print $1}' "$3"); fi
 [[ "$expected" =~ ^[[:xdigit:]]{64}$ ]] || fail '下载校验清单无效。'
 actual=$(shasum -a 256 "$1" | awk '{print $1}')
 [[ "$actual" == "$expected" ]] || fail '文件校验失败，请重试。'
}
NODE_DIR="node-v$NODE_VERSION-darwin-$NODE_ARCH"
if [[ ! -x ".runtime/node/$NODE_DIR/bin/node" ]]; then
 echo '正在下载 Node.js，首次安装需要联网……'
 NODE_FILE="$NODE_DIR.tar.gz"
 fetch "https://nodejs.org/dist/v$NODE_VERSION/$NODE_FILE" "$TEMP_DIR/$NODE_FILE"
 fetch "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt" "$TEMP_DIR/node.sha256"
 verify "$TEMP_DIR/$NODE_FILE" "$NODE_FILE" "$TEMP_DIR/node.sha256"
 tar -xzf "$TEMP_DIR/$NODE_FILE" -C .runtime/node
fi
export PATH="$PWD/.runtime/node/$NODE_DIR/bin:$PATH"
MONGO_DIR="mongodb-macos-$MONGO_ARCH-$MONGO_VERSION"
if [[ ! -x ".runtime/mongodb/$MONGO_DIR/bin/mongod" ]]; then
 echo '正在下载 MongoDB……'
 MONGO_FILE="$MONGO_DIR.tgz"
 fetch "https://fastdl.mongodb.org/osx/$MONGO_FILE" "$TEMP_DIR/$MONGO_FILE"
 case "$MONGO_ARCH" in
  arm64) MONGO_SHA=f81cb258434d548dca7244d599c82eb339043d8dedd0b1b807870c9d263117f2 ;;
  x86_64) MONGO_SHA=4073d96f1a83ecae289997cb1f9ace5258a740fdb9b8b06ee00098ec342d1bce ;;
 esac
 # SHA256 from MongoDB official downloads.mongodb.org/current.json.
 printf "%s  %s\n" "$MONGO_SHA" "$MONGO_FILE" > "$TEMP_DIR/mongo.sha256"
 verify "$TEMP_DIR/$MONGO_FILE" "$MONGO_FILE" "$TEMP_DIR/mongo.sha256"
 mkdir -p ".runtime/mongodb/$MONGO_DIR"
 tar -xzf "$TEMP_DIR/$MONGO_FILE" --strip-components=1 -C ".runtime/mongodb/$MONGO_DIR"
fi
[[ -x ".runtime/mongodb/$MONGO_DIR/bin/mongod" ]] || fail 'MongoDB 安装目录不符合预期。'
if [[ ! -f .env.local ]]; then
 printf '%s\n' 'MONGODB_URI=mongodb://127.0.0.1:27018/?replicaSet=taproom-rs' 'MONGODB_DB=taproom_internal' > .env.local
fi
[[ -f package-lock.json ]] || fail '缺少 package-lock.json，请获取完整代码。'
echo '正在安装应用依赖并构建，请保持窗口开启……'
npm ci
npm run build
echo '安装完成。浏览器打开 http://localhost:3000/ 创建管理员；以后双击“启动内测.command”。'
APP_LISTEN_HOST=127.0.0.1 APP_LAN_ORIGIN='' node --env-file=.env.local scripts/launch.mjs
