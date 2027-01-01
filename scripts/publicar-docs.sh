#!/bin/sh
# Copia frontend/ a docs/, que es la carpeta que publica GitHub Pages.
# Usalo después de cada cambio en frontend/.
set -e
cd "$(dirname "$0")/.."
mkdir -p docs
for x in index.html tienda.html logo-mitreinta.jpg logo-mini.jpg js img; do
  rm -rf "docs/$x"
  cp -R "frontend/$x" "docs/$x"
done
touch docs/.nojekyll
echo "docs/ actualizado"
