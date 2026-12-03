#!/bin/zsh
set -e
cd -- ${0:A:h}
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then
  print 'Для установщика нужен Node.js. На этом Mac он должен быть доступен из Terminal.'
  read -r '?Нажмите Enter, чтобы закрыть окно.'
  exit 1
fi
node ./start.mjs "$@"
