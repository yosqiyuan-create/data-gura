# データ蔵 by Urushihara

せどりの売買実績と相場データを1か所に蓄積し、自動で相場表を作る iPhone 向け PWA。

- 静的ファイルのみ（index.html / app.js / style.css / sw.js / manifest.webmanifest）。サーバー・課金なし。
- データは端末内（localStorage）。「書き出し」した JSON（formatName: "datagura"）が共通フォーマット。

## 新しいバージョンを出す手順
1. `app.js` の `APP_VERSION`、`sw.js` の `VERSION`、`version.json` の `version` を同じ値に上げる
2. 公開先（GitHub Pages）に push
3. iPhone のアプリで「更新」を押す
