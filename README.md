# AIマンガ制作の3アプリ（自分専用版をつくる）

AI（ChatGPT・Claude など）といっしょにマンガを作るための、3つのアプリです。
下のボタンを押すと、**あなた専用のアプリ**が、あなたの Cloudflare アカウントの中にできます。
ほかの人と共有するアプリではありません。作品やキャラは、あなたの端末の中にだけ保存されます。

| アプリ | 何をするか | ホーム画面の名前 |
|---|---|---|
| **CHARACTER BASE** | オリジナルキャラの設定・画像・関係をまとめる | CHARACTER BASE |
| **MANGA MASTER BASE** | 話ごと・ページごとに、ストーリー・ネーム・完成原稿と「どのAIの案を採用したか」を管理する母艦 | M.M.BASE |
| **MANGA BLOCKING** | 画像生成AIに渡す「画像ネーム」（コマ割り・人型・吹き出し）を作る | M.BLOCKING |

マンガづくりの流れは、キャラ（CHARACTER BASE）→ ストーリー・テキストネーム（MANGA MASTER BASE）→ 画像ネーム（MANGA BLOCKING）→ 作画（外の画像生成AI）→ 採用（MANGA MASTER BASE）の5段です。

---

## 必要なもの（どれも無料）

- **GitHub のアカウント**（アプリの中身の置き場。ボタンを押すと、あなたのアカウントに写しが作られます）
- **Cloudflare のアカウント**（アプリを動かす場所。無料プランのまま使えます）
- iPhone の Safari、または PC・Mac のブラウザ

## 1. 3つのアプリをつくる（この順がおすすめ）

### ① CHARACTER BASE

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/tadao3086/character-base-app)

### ② MANGA MASTER BASE

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/tadao3086/manga-master-base-app)

### ③ MANGA BLOCKING

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/tadao3086/manga-blocking-app)

**ボタンを押したあと（3つとも同じ）**

1. Cloudflare にログインする（アカウントがなければ、その場で無料で作れます）
2. GitHub とつなぐ画面が出たら、つなぐ
3. 準備の画面で「Deploy（作成してデプロイ）」を押して、数分待つ
4. できあがると、あなたのアプリの住所（`https://〇〇.あなたの名前.workers.dev` の形）が出ます。メモしておいてください

**MANGA MASTER BASE だけ、準備の画面でもう1つ決めます**

- **APP_PASSWORD**：MANGA MASTER BASE に入るための**パスワード**を、自分で決めて入力します。8文字以上で、ほかのサービスと同じものは使わないでください
- データベース（受け渡し箱などの置き場）は、ボタンを押したときに自動で作られます。自分で準備する作業はありません

## 2. iPhone のホーム画面に入れる

3つとも、Safari で自分のアプリの住所を開き、共有ボタン →「ホーム画面に追加」。

> **大切**：作品・キャラは、その端末（そのブラウザ）の中にだけ保存されます。
> **ホーム画面のアイコンを消すと、その中の作品も消えます。** 各アプリの「設定」で、ときどきバックアップ（ZIP）を保存してください。

## 3. 3つをつなぐ（最初の1回だけ・端末ごと）

つなぐと、ファイルを保存しなくても、アプリどうしで受け渡しができます。
受け渡しは、あなたの MANGA MASTER BASE の「受け渡し箱」（一時置き場）を通ります。受け取ったら消え、受け取らなくても7日で自動で消えます。

**MANGA BLOCKING とつなぐ**

1. MANGA MASTER BASE の「設定」→「MANGA BLOCKINGとの連携を開く」→「連携コードを作る」→ コピー
2. MANGA BLOCKING のホームのいちばん下「MANGA MASTER BASE とつなぐ」に貼って「つなぐ」

**CHARACTER BASE とつなぐ**

1. MANGA MASTER BASE の「設定」→「CHARACTER BASEとの連携」→「CHARACTER BASE用の連携コードを作る」→ コピー
2. CHARACTER BASE の「設定」→「ほかの端末へ送る・受け取る」に貼って「つなぐ」

つなぐと、こんなことができます。

- MANGA MASTER BASE の画像ネームの下書きを MANGA BLOCKING へ送り、仕上がりを送り返す
- MANGA BLOCKING・CHARACTER BASE も、iPhone ⇄ PC の間で「送る・受け取る」ができる
- キャラの設定は、CHARACTER BASE でコピーして、MANGA MASTER BASE・MANGA BLOCKING に貼る

連携コードは鍵の代わりです。人に見せないでください。いらなくなったら、MANGA MASTER BASE の設定からいつでも取り消せます。

## 安全に使うために

- MANGA MASTER BASE は、パスワードがないと開けない作りです（安全側）
- 同じ場所からパスワードを5回まちがえると、15分ロックされます（当てずっぽう対策）
- サーバーに置かれるのは、受け渡し箱の中身（一時置き場）と、AIとの直接連携に使うものだけです
- **Cloudflare は無料プランのままにしてください。** 無料プランは、使える量を超えると止まるだけで、お金はかかりません

### MANGA MASTER BASE のパスワードを変えたいとき・決め忘れたとき

Cloudflare の画面で、MANGA MASTER BASE（Worker）を開き →「設定（Settings）」→「変数とシークレット（Variables and Secrets）」で、
名前「APP_PASSWORD」の **Secret**（秘密の値）を作り直します。変えると、すべての端末でログインし直しになります（作品は消えません）。

## 更新について

ボタンで作ったアプリは、あなたのものとして独立しています。配布元で不具合を直したり機能を足したりしても、**自動では届きません**。
更新のお知らせと、更新のしかたは、このページでお知らせします。

---

このリポジトリは、MANGA MASTER BASE を自分専用に用意するための配布版です。
