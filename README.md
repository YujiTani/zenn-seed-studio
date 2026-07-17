# Zenn Seed Studio（デスクトップ版）

貯めておいた「記事のタネ」を眺めて、Zenn 記事のドラフトに育てるためのデスクトップアプリです。
指定フォルダ内の `zenn-seeds` / `zenn-drafts` の `.md` ファイルを直接読み書きします（Deno の `deno desktop` でビルド）。
Markdown ファイルが置いてあればよいので、Obsidian は必須ではありません（Obsidian vault をそのまま指定して併用することもできます）。

## 必要環境

- **Deno 2.9 以上**（`deno desktop` は 2.9 の実験的機能です）

```sh
# 未インストールの場合
curl -fsSL https://deno.land/install.sh | sh

# インストール済みの場合はアップデート
deno upgrade
```

## データフォルダの準備

任意の場所にフォルダを用意し、直下に次の 2 フォルダを作ります（名前はこの通りにしてください）:

```
your-data-folder/           # 好きな場所でOK（Obsidian vault でも可）
├── zenn-seeds/     # 記事のタネ（.md）
└── zenn-drafts/    # Zenn記事のドラフト（.md）
```

### seed ファイルの形式

`zenn-seeds/` の `.md` は、YAML frontmatter + `##` セクションで書きます。すべて任意項目で、無いものは単に表示されないだけです。

```markdown
---
title: 記事タイトル案
date: 2026-07-17
project: プロジェクト名
tags: [deno, obsidian]
related: [他のseedファイル名]
---

## 一言でいうと
- 要点を1行で

## Before理解
- 最初はこう思っていた

## 腹落ちの決め手
- これで理解が変わった

## 検証したこと・結果
- 実際に試した内容（このセクションがあると「検証あり」バッジが付きます）
```

本文中の `TODO` の数がカードにバッジ表示され、「記事化しやすい順」ソートに使われます。
`zenn-drafts/` の `.md` は通常の Zenn 記事形式（frontmatter に `title` / `emoji` / `type` / `topics` / `published`）です。

## セットアップ

```sh
git clone https://github.com/YujiTani/zenn-seed-studio.git
cd zenn-seed-studio
```

### データフォルダのパス指定

優先順に 3 通りあります:

1. **CLI 引数**: `deno task dev /path/to/your-data-folder`
2. **環境変数**: `VAULT_PATH=/path/to/your-data-folder deno task desktop`
3. **デフォルト**: `~/code/my-obsidian-vault`（自分の環境に合わせて `main.ts` の `DEFAULT_VAULT` を書き換えてください）

ビルドした `.app` をダブルクリックで使う場合は引数も環境変数も渡せないため、**デフォルトパス（main.ts）を自分のフォルダに合わせておくのが確実**です。

## 起動

```sh
# デスクトップウィンドウで起動
deno task desktop

# ブラウザ開発モード（http://localhost:5555 を開く）
deno task dev
```

サーバーはポート **5555** 固定です（変更する場合は `main.ts` の `Deno.serve({ port: 5555 }` を編集）。

## 配布用バイナリのビルド

```sh
deno task build
# 実体: deno desktop --allow-read --allow-write --allow-net --allow-env --output 'Zenn Seed Studio.app' main.ts
```

- **権限フラグ（`--allow-read` 等）は必須です。** コンパイル済みアプリは実行時に権限プロンプトを出せないため、ビルド時に焼き込みます（無いと seed/draft が空のままになります）
- `index.html` は `import ... with { type: "text" }` で静的に取り込むため自動同梱されます。ビルドログの Embedded Files に `index.html` が出ていれば正常です
- `--output` の拡張子で出力形式が変わります: `.app` / `.dmg`（macOS）、`.msi`（Windows）、`.AppImage`（Linux）
- デフォルトは OS 標準 WebView（軽量）。レンダリング一貫性が必要なら `--backend cef`

## トラブルシューティング

**seed/draft が読み込めない**
Seeds 画面に「🔍 診断情報」が自動表示されます。`vaultStat` が `ERROR: No such file...` ならパス違い、`readPermission` が `granted` 以外ならビルド時の権限フラグ漏れです。

**再ビルドしたのに画面が変わらない**
古いプロセスがポート 5555 を握ったまま残っています:

```sh
pkill -f "Zenn Seed Studio"; lsof -ti :5555 | xargs kill 2>/dev/null
```

画面上部の `[起動: 日時]` 表示で、どのビルドが動いているか確認できます。

## 機能

- 保存ボタン / Cmd+S でデータフォルダの `.md` に直接書き込み
- seed / draft はディレクトリを動的スキャン（サブフォルダ対応）— ファイルを追加すれば再読み込みで反映
- seed 一覧は 18 件ごとのページャー付き。ソート（新しい順 / 記事化しやすい順 / 検証あり優先）対応
- Drafts 画面はエディター左のファイルツリーで切り替え（🌲ボタンで開閉、フォルダは折りたたみ可）・Zenn 風プレビュー付き
- seed カード / 詳細の「📝 ドラフト作成」ボタンで、claude CLI の `/draft-article` を実行してドラフトを自動生成

### AIドラフト生成（/draft-article）について

- [Claude Code](https://code.claude.com/docs) がインストール済みで、`/draft-article` スキル（カスタムスラッシュコマンド）が `~/.claude` またはデータフォルダ内に定義されている必要があります
- `draft-artcle` が参照するseedの作成にもスキル（カスタムスラッシュコマンド）が必要です。skillsディレクトリに配置してあるので、使用してみて自身の書きやすいフォーマットに調整してみてください。
- アプリは裏で `claude -p "/draft-article <seedパス>"` をデータフォルダを作業ディレクトリとして実行します
- `claude` が標準的な場所（`~/.claude/local`、`/opt/homebrew/bin` 等）に無い場合は、環境変数 `CLAUDE_BIN` でフルパスを指定してください
- 生成には数分かかることがあります。完了するとドラフト一覧が自動更新されます

## 注意

- Markdown レンダリング（marked）とフォントは CDN 読み込みのため、初回はネット接続が必要です
- `deno desktop` は実験的機能のため、API 変更の可能性があります
