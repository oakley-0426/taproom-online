#!/bin/bash
# Fresh Ubuntu 22.04 x86_64 test host only. Does not expose application ports.
set -euo pipefail
[[ $(uname -m) == x86_64 ]]
. /etc/os-release
[[ $ID == ubuntu && $VERSION_ID == 22.04 ]]
sudo apt-get update
sudo apt-get install -y ca-certificates curl gnupg make xz-utils
work=$(mktemp -d)
cd "$work"
version=v22.22.3
archive="node-$version-linux-x64.tar.xz"
curl -fSLO --retry 3 "https://nodejs.org/dist/$version/$archive"
curl -fSLO --retry 3 "https://nodejs.org/dist/$version/SHASUMS256.txt"
awk -v name="$archive" '$2 == name' SHASUMS256.txt > selected.sha256
[[ -s selected.sha256 ]]
sha256sum -c selected.sha256
sudo mkdir -p /opt/taproom-node
sudo tar -xJf "$archive" --strip-components=1 -C /opt/taproom-node
sudo ln -sfn /opt/taproom-node/bin/node /usr/local/bin/node
sudo ln -sfn /opt/taproom-node/bin/npm /usr/local/bin/npm
curl -fsSL --retry 3 https://www.mongodb.org/static/pgp/server-8.0.asc -o mongo.asc
gpg --batch --dearmor -o mongo.gpg mongo.asc
sudo install -m 644 mongo.gpg /usr/share/keyrings/mongodb-server-8.0.gpg
echo 'deb [ arch=amd64 signed-by=/usr/share/keyrings/mongodb-server-8.0.gpg ] https://repo.mongodb.org/apt/ubuntu jammy/mongodb-org/8.0 multiverse' | sudo tee /etc/apt/sources.list.d/mongodb-org-8.0.list >/dev/null
sudo apt-get update
sudo apt-get install -y mongodb-org
node --version
mongod --version | head -n 1
