set -e
npx esbuild src/app.js --bundle --minify --target=safari16 --outfile=dist/app.js --log-level=warning
cp src/index.html src/style.css src/sw.js src/manifest.webmanifest dist/
E=node_modules/stockfish; cp $E/bin/stockfish-19-lite-single.* dist/; cp $E/Copying.txt dist/LICENSE.txt
B=node_modules/@fontsource; cp $B/barlow/files/barlow-latin-400-normal.woff2 dist/barlow-400.woff2; cp $B/barlow/files/barlow-latin-600-normal.woff2 dist/barlow-600.woff2; cp $B/barlow-condensed/files/barlow-condensed-latin-600-normal.woff2 dist/barlow-c600.woff2
