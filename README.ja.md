<!-- Modified for the Krypton fork, October 2026: application identity and runtime namespace. -->
<!-- Modified for the Krypton fork, October 2026: Mobile app section. -->
<!-- Modified for the Krypton fork, October 2026: README restructured around Krypton Cloud, comparison and features. -->
<!-- Modified for the Krypton fork, November 2026: community and support links, product screenshots. -->
<!-- Modified for the Krypton fork, November 2026: new header, intro and the self-learning section. -->
<!-- Modified for the Krypton fork, November 2026: Apps section, official apps are Krypton Cloud only. -->
<p align="center">
  <a href="https://krypton.bot"><img src="./apps/www/public/brand/krypton-mark.png" width="96" height="96" alt="Krypton Bot ロゴ"></a>
</p>

<h1 align="center">Krypton Bot：自分のコンピューターを持つ、オープンソースの自己学習型 AI エージェントチーム</h1>

<p align="center"><strong>本物のコンピューターで働き、あなたのビジネスを学び、タスクのたびに賢くなるボット。無料でセルフホストするか、Krypton Cloud で数秒で始められます。</strong></p>

<p align="center">
  <a href="https://discord.gg/x455QKke2M"><img src="https://img.shields.io/badge/Discord-%E3%82%B3%E3%83%9F%E3%83%A5%E3%83%8B%E3%83%86%E3%82%A3%E3%81%AB%E5%8F%82%E5%8A%A0-5865F2?logo=discord&logoColor=white" alt="Krypton Bot の Discord コミュニティに参加"></a>
  <a href="https://krypton.bot/support"><img src="https://img.shields.io/badge/%E3%82%B5%E3%83%9D%E3%83%BC%E3%83%88-krypton.bot%2Fsupport-0F172A" alt="Krypton Bot のサポート"></a>
  <a href="https://krypton.bot"><img src="https://img.shields.io/badge/Web%E3%82%B5%E3%82%A4%E3%83%88-krypton.bot-2563EB" alt="krypton.bot の Web サイト"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/%E3%83%A9%E3%82%A4%E3%82%BB%E3%83%B3%E3%82%B9-Apache--2.0-16A34A" alt="Apache-2.0 ライセンス"></a>
</p>

<p align="center">
  <a href="https://krypton.bot/sign-up"><strong>Krypton Cloud を無料で試す</strong></a> &nbsp;·&nbsp; <a href="./docs/self-host.md">数分でセルフホスト</a><br>
  <a href="./README.md">English</a> | <a href="./README.zh-CN.md">简体中文</a> | <a href="./README.ja.md">日本語</a>
</p>

<p align="center"><sub>SPONSORED BY</sub></p>

<table align="center">
  <tr>
    <td align="center" width="50%">
      <a href="https://mailbux.com"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/sponsors/mailbux-white.png"><img src="./docs/sponsors/mailbux.png" height="44" alt="Mailbux"></picture></a><br>
      <sub><strong><a href="https://mailbux.com">Mailbux.com</a></strong><br>Business email hosting on your own domain, free to start</sub>
    </td>
    <td align="center" width="50%">
      <a href="https://cloudwish.com"><picture><source media="(prefers-color-scheme: dark)" srcset="./docs/sponsors/cloudwish-white.png"><img src="./docs/sponsors/cloudwish.png" height="30" alt="CloudWish"></picture></a><br>
      <sub><strong><a href="https://cloudwish.com">CloudWish.com</a></strong><br>Email, web hosting and FullSpeed servers for your business</sub>
    </td>
  </tr>
</table>

**Krypton Bot は、すべての AI エージェントに本物のコンピューターとチームでの席を用意します。**

- **ボットごとに本物のコンピューター。** Chromium ブラウザー、ターミナル、ファイルを備えた専用の Linux デスクトップ。
- **人と同じように働く。** ツールにサインインし、クリックや入力をして、結果を持ち帰ります。
- **タスクのたびに学ぶ。** 教えたことを覚え、うまくいった手順をスキルにするので、時間とともに上達します。
- **チーム全体が見える。** 多数のボットを並行して動かし、どの画面もライブで見て、いつでも操作を引き継げます。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/readme-hero-dark.png">
  <img src="./docs/readme-hero.png" width="1440" alt="Krypton Bot のダッシュボード：ボット一覧、Scout ボットが競合の価格を表にまとめて毎週のルーティンを設定するチャット、ボットのライブコンピューター画面とルーティン">
</picture>

<table>
  <tr>
    <td align="center" width="33%"><img src="./docs/images/mobile-home.png" width="240" alt="Krypton Bot のスマホアプリ：役割と最新メッセージ付きのボット一覧（市場調査の Scout、メール整理の Inbox など）"></td>
    <td align="center" width="33%"><img src="./docs/images/mobile-chat.png" width="240" alt="Krypton Bot のスマホアプリ：Scout ボットが 4 つのプロジェクトツールを比較して 1 つを勧めるチャット"></td>
    <td align="center" width="33%"><img src="./docs/images/mobile-computer.png" width="240" alt="Krypton Bot のスマホアプリ：予算スプレッドシートを表示したチームコンピューターのライブ画面と「Take control」ボタン"></td>
  </tr>
  <tr>
    <td align="center"><sub>iPhone と Android でボットを</sub></td>
    <td align="center"><sub>どのボットともチャット</sub></td>
    <td align="center"><sub>コンピューターを見る、または操作を引き継ぐ</sub></td>
  </tr>
</table>

> このドキュメントは[英語版 README](./README.md) の日本語訳です。リンク先のドキュメントは現在英語のみです。

## 学び、進化するボット

一度教えれば、ボットは覚えます。実際のタスクでうまくいったやり方は、チーム全員が再利用できるスキルになります。
ボットはタスクのたびに少しずつ上達します。

- **働きながら学ぶ。** 新しく入った人に伝えるように、チャットで教えたり訂正したりするだけ。ボットは自分でその事実をメモリに保存し、
  その後のチャットやルーティンで思い出します。
- **自分でスキルを書き、磨く。** 既定のチームルールでは、手順が実際のタスクで（できれば 2 回）うまくいったら、マネージャーボットが
  再利用できるスキルとして保存し、学ぶたびに更新します。ほかのボットはスキルのアイデアをマネージャーに提案します。
- **あなたを見て学ぶ。** **Teach a task** を選び、録画中にボットのコンピューターで自分で作業すると、ボットがその録画を
  スキルの下書きにします。内容を確認して保存するだけです。
- **学んだことを共有する。** スキルはワークスペースのすべてのボットが使えます。メッセージ欄に `/` と入力すると、意図して実行できます。
- **あなたのビジネスを覚える。** 各ボットは自分の `MEMORY.md` を持ち、さらにあなたのマシン上で動く組み込みの Supermemory サーバーで
  意味から思い出します。メモリを **Shared** に切り替えると、ボットは 1 つのチームメモリに保存し、そこから思い出します。
  [組み込みメモリ](#組み込みメモリ)を参照してください。
- **スケジュールで上達する。** ルーティンは、朝の受信トレイ整理のような定期的な仕事を、ボットがそれまでに学んだすべてを使って実行し直します。
- **主導権はあなたに。** メモリは **Settings → Memory** で確認、編集、削除でき、スキルは **Skills** で編集や削除ができます。
  チームルールは変更できるプレーンテキストです。

> **あなた：**「Acme の週次レポートはシートではなく PDF で」<br>
> **メモリ：** `Acme: weekly report as PDF` → **スキル：** 2 回の実際のタスクでうまくいった後に `/weekly-client-report` →
> **チーム：** すべてのボットが使えます。

## Krypton Cloud：セットアップ不要

**[krypton.bot でサインアップ](https://krypton.bot/sign-up)** すれば、数秒でワークスペースが使えます。サーバーも Docker もインストールも不要です。

- **セットアップ不要。** サインアップしてワークスペースを開けば、すぐにボットへタスクを渡せます。
- **アプリ込み。** ワンクリックのアプリカタログが組み込まれており、ボットはすぐにツールへ接続できます。自分の MCP サーバーも追加でき、どのプランでも数に制限はありません。
- **デスクトップアプリとモバイルアプリ。** Web、Windows / macOS / Linux のデスクトップアプリ、iPhone と Android アプリを 1 つのアカウントで使えます。
- **いつでも出入り自由。** ワークスペースをエクスポートして後でオープンソース版にインポートしたり、オープンソース版から Cloud へ移したりできます。
  エクスポートとインポートは双方向に対応しています。[エクスポートとインポート](#エクスポートとインポート)を参照してください。
- **データは暗号化され、あなただけのもの。** ワークスペースの内容は保存時に暗号化されます。**Pro** と **Max** では、ボットは
  **24 時間稼働の、あなただけが使う分離されたプライベートクラウドコンピューター**で動きます。

<table>
  <tr>
    <td align="center" width="50%"><img src="./docs/images/cloud-providers.png" width="420" alt="Krypton Cloud のプロバイダー設定：先頭に Krypton AI のクレジット、続いて ChatGPT と Claude のサブスクリプション、DeepSeek の API キー。それぞれに使用量メーター"></td>
    <td align="center" width="50%"><img src="./docs/images/cloud-app-catalog.png" width="420" alt="Krypton Cloud のアプリカタログ：Linear、Asana、Gmail、SendGrid などカテゴリ別の連携と「Connect」ボタン"></td>
  </tr>
  <tr>
    <td align="center"><sub>Krypton Cloud：フォールバック順のモデルプロバイダーと Krypton クレジット</sub></td>
    <td align="center"><sub>Krypton Cloud：ワンクリックのアプリカタログ</sub></td>
  </tr>
</table>

**[Krypton Cloud を無料で始める →](https://krypton.bot/sign-up)**

## Krypton Cloud とセルフホストの比較

同じアプリを 2 通りの方法で動かせます。セルフホストは何もロックされていない完全な製品です。

|  | セルフホスト（このリポジトリ） | [Krypton Cloud](https://krypton.bot/sign-up) |
| --- | --- | --- |
| 価格 | 無料、Apache-2.0 | プラン：Free、MCP、Pro、Max |
| ボット、チャット、ルーティン | ✓ | ✓ |
| ボット用コンピューター | 自分のハードウェア | Pro と Max（Free プランにはクラウドコンピューターなし） |
| スキルカタログ（無料、制限なし） | ✓ | ✓ |
| ボットマーケットプレイスと、チーム編成を担う Chief | ✓ | ✓ |
| 保存時のコンテンツ暗号化 | ✓（デフォルトで有効） | ✓ |
| ワークスペースのエクスポートとインポート | ✓ | ✓（双方向） |
| 自分の MCP サーバーと OpenAPI ツール | ✓ 無制限 | ✓ どのプランでも無制限 |
| Web、デスクトップ（Windows、macOS、Linux）、モバイルアプリ | Web アプリ。デスクトップとモバイルは自分でビルド | ✓ 公式アプリ |
| メールと Discord のサポート | ✓ | ✓ |
| 運用するサーバー、Docker、VM | 自分で運用 | 不要（ホスト型） |
| 24 時間稼働の分離されたプライベートクラウドコンピューター | 自分のハードウェア | ✓ Pro と Max、あなただけが使用 |
| ワークスペースごとの組み込み Supermemory | 自分のサーバーで稼働 | ✓ マネージド |
| ワンクリックのアプリカタログ | サーバーを自分で追加 | ✓ 含まれる（Free：オープンソースのアプリ、カタログ呼び出し月 500 回） |
| モデル利用の Krypton クレジット | 自分のモデルキーを使用 | ✓ Free・Pro・Max に月間クレジット付き。いつでも追加可能 |
| プラン、使用量メーター、課金 | – | ✓ |
| アップデート | 自分でマージしてデプロイ | 自動 |

## 機能

**エージェントとコンピューター**
- **コンピューター操作型エージェント。** 各ボットは Chromium、ターミナル、ファイルシステムを備えた完全な Linux デスクトップで動作し、Web の閲覧、フォーム入力、コマンド実行、ドキュメント編集ができます。
- **見守る、または引き継ぐ。** ボットのライブ画面を開いて様子を確認し、介入したいときはマウスとキーボードを引き継げます。
- **専用または共有のコンピューター。** ボットに分離された専用コンピューターを与えることも、複数のボットでチームコンピューターを共有することもできます。
- **並行作業。** 多数のボットが同時に動き、他のボットに仕事を任せ、副次的なタスクのために短期のサブエージェントを起動します。

**続くチームメイト**
- **常駐型のチームメイト。** ボットはそれぞれ会話、メモリ、ルーティン、履歴を保持するので、仕事が翌日以降に引き継がれます。
- **ルーティン。** 朝の受信トレイ整理や毎時のレポートなど、定期的なジョブをスケジュールできます。
- **組み込みメモリ。** Krypton の隣で動く専用の Supermemory サーバーによる意味ベースの想起で、メモリがサーバーの外に出ることはありません。[組み込みメモリ](#組み込みメモリ)を参照してください。
- **ボットマーケットプレイス。** リサーチャー、受信トレイアシスタント、開発者などの既製ボットから始められます。最初に来るのが Chief で、残りのチームを作って運用するマネージャーボットです。
- **スキルカタログ。** ボットが使える無料のスキルカタログで、制限はありません。

**接続とカスタマイズ**
- **自分のモデルを利用。** OpenAI や Claude でサインインするか、他のプロバイダーを接続できます。Krypton Cloud では代わりに Krypton クレジットも使えます。
- **連携。** Composio または Pipedream Connect でアプリを接続するか、任意のリモート MCP サーバーや OpenAPI ツールを追加できます。
- **音声。** ボットと話す、音声入力する、または ElevenLabs、OpenAI、Cartesia、Fish Audio、あるいは Mac サーバーにインストールされた音声で返信を読み上げられます。

**アプリと安全性**
- **Web、デスクトップ、モバイル。** Web アプリ、Electron デスクトップアプリ（Windows、macOS、Linux）、Expo モバイルアプリ（iPhone と Android）を 1 つのアカウントで使えます。Web の UI は 9 言語に対応しています。
- **保存時の暗号化。** メッセージ、メモリ、ファイルはデータベースやディスクに届く前に暗号化されます。[コンテンツの暗号化](./docs/content-encryption.md)を参照してください。
- **エクスポートとインポート。** ワークスペースを持ち運べます。[エクスポートとインポート](#エクスポートとインポート)を参照してください。

## 仕組み

1. **ボットを作成**するか、ボットマーケットプレイスから選び、「受信トレイをゼロに保つ」「このリードを調査する」のように仕事を説明します。
2. **タスクを渡します。** チャットでもスケジュールでも構いません。ボットは作業を計画し、自分のコンピューターで実行します。
3. **結果を確認します。** ボットが報告し、判断が必要なときは質問し、学んだことを次回のために覚えておきます。

## エクスポートとインポート

**設定 → Export & import** では、Krypton のデータを持ち運べる 1 つのアーカイブとしてダウンロードし、同じサーバーまたは別のサーバーに取り込めます。
オープンソース版と Krypton Cloud の間を双方向（セルフホストから Cloud、Cloud からセルフホスト）で移行でき、2 つの Cloud アカウント間でも使えます。

- アカウント全体、選択したワークスペース、選択したボットを、フルまたは増分でエクスポートできます。
- インポートは最初にプレビューを表示し、その後バックグラウンドで進捗を表示しながら実行され、修正が必要な項目の一覧から再試行できます。
- シークレットは一切含まれません。MCP サーバーは無効の状態でインポートされ、キーを再入力すると使えます。課金、プラン、セッション、デバイスは一切エクスポートされません。セルフホストへ移すときは Cloud 専用の項目は含まれません。

詳細は[エクスポートとインポートの仕様](./docs/export-import-spec.md)を参照してください。

## 組み込みメモリ

すべてのボットは、読み書きできる `MEMORY.md` を持っています。それに加えて、Krypton は [Supermemory](https://supermemory.ai) を通じて過去の事実を意味で思い出します。

- **デフォルトでプライベート。** セルフホストの Krypton サーバーはいずれも、同じマシン内で Supermemory のセルフホストサーバーを動かします。メモリはそのサーバーに留まり、モデルや API キーは不要で、ボットごとのメモリは分離されます。
- **最初から接続済み。** インストールすると通常のメモリ設定を通じて接続されるため、**設定 → メモリ** には初日から Local モードの Supermemory が各ボットの `MEMORY.md` と並んで表示されます。そこから Supermemory Cloud や Serenity に切り替えることもできます。
- **どこからでも同じメモリ。** 同じメモリを Claude、Cursor、任意の MCP クライアントから `/memory/mcp` で、任意の Supermemory SDK から `/memory` で利用でき、サーバーのキーで保護されます。
- **固定と検証。** サーバーイメージは他のイメージと同様にチェックサムで検証され固定されます。[セルフホストガイド](./docs/self-host.md#built-in-memory-supermemory)を参照してください。

組み込みサーバーは Supermemory の無料セルフホスト版（クローズドソース、サーバーあたり最大 10,000 ドキュメント）です。Krypton Cloud ではメモリはマネージドで、ワークスペースごとに 1 つの Supermemory スペースが用意されます。

## セルフホストのクイックスタート

Krypton は Docker のある Linux サーバーで動作し、専用の KVM 仮想マシン内で動かすのが理想です。Compose プラグイン付きの Docker Engine 26 以降、curl、OpenSSL、
そしてモデル（プロバイダーのキー、アプリ内で追加した接続、自分で動かすモデルサーバー）が必要です。

```bash
mkdir -p krypton && cd krypton &&
# Use a download base pinned to a reviewed commit of this repository.
export KRYPTON_DOWNLOAD_BASE=https://raw.githubusercontent.com/kryptonbothq/kryptonbot/<reviewed-fork-commit>/infra/compose
curl -fsSLO "$KRYPTON_DOWNLOAD_BASE/install-images.sh" &&
bash install-images.sh
```

インストーラーはランダムなシークレットを含む `.env` を作成し、イメージを取得して起動します。[セルフホストガイド](./docs/self-host.md)では、オーナーアカウント、モデルとコンピューターのプロバイダー、メモリ、バックアップ、アップデートを説明しています。
サーバーの運用、アップデート、アプリの接続はご自身で行います。

サーバーを運用したくありませんか？[Krypton Cloud](https://krypton.bot/sign-up) は同じアプリで、数秒で使えます。

## アプリ

| 公式アプリ（Krypton Cloud） | セルフホスト |
| --- | --- |
| **iPhone：** [App Store](https://apps.apple.com/us/app/krypton-bot-ai-agents/id6828054375) | **Web：** 自分のサーバーで動くフル機能の Web アプリ。スマホのブラウザーでも使えます |
| **Android：** Google Play（近日公開） | **デスクトップ：** `apps/desktop` のオープンソース版をビルドし、自分のサーバーを指定します。[デスクトップガイド](./docs/desktop-app.md)を参照してください。 |
| **デスクトップ**（Windows、macOS、Linux）：[krypton.bot/download](https://krypton.bot/download) | **モバイル：** `apps/mobile` のセルフホスト版をビルドし、自分のサーバーを指定して、自分のプッシュ用キー（Expo、Firebase、Apple）を用意します。[モバイルガイド](./docs/mobile.md)を参照してください。 |
| サインインするだけ。プッシュ通知や、デスクトップアプリから自分のコンピューターでコマンドを実行する機能が、すぐに使えます。 | |

公式アプリは krypton.bot にのみ接続します。**いつでも Cloud に移行できます：** 自分のサーバーの **Settings → Export & import** で
データをエクスポートし、Krypton Cloud にインポートします。[エクスポートとインポート](#エクスポートとインポート)を参照してください。

## Krypton の新機能

- **強化された分離。** 専用の KVM 仮想マシン内で動かす前提で、ネットワークを厳しく制限しています。ボットのコンピューターはインターネットに出られますが、プライベートネットワーク、ホスト、クラウドのメタデータサービスには届きません。
- **オーナー専用のアクセス。** インストール時にオーナーアカウントを 1 つ作成し、公開サインアップは閉じたままで、セッションには Secure と HttpOnly の Cookie を使います。
- **信頼性の修正。** 分離されたコンピューターでのデスクトップ操作が、誰かが画面を開くまでタイムアウトすることなく、すぐに動作します。
- **固定され、レビュー済みのビルド。** デプロイはダイジェストで固定されたアプリとコンピューターのイメージを使い、移動するタグは使いません。
- **測定されたパフォーマンス。** 組み込みの受け入れツールが、各ロールアウトの前にデスクトップの起動時間、入力レイテンシ、複数コンピューターの負荷を測定します。
- **組み込みメモリ。** すべてのインストールに専用の Supermemory サーバーが付属し、標準のメモリ設定で接続され、Claude や任意の MCP クライアントから利用できます。
- **サーバー運用。** 任意で使える監査付きの SSH ゲートにより、標準の MCP 設定を通じてボットがあなたの管理するサーバーで作業できます。鍵がボットのコンピューターに入ることはありません。
- **常に最新。** 文書化された名称変更とマージの手順で、最新のアップストリームリリースを取り込んでいます。

## 技術スタック

TypeScript、React 19、Vite、Tailwind CSS、Hono、oRPC、PostgreSQL、Prisma、Better Auth、Graphile Worker、Pi エージェントランタイム、Docker、KVM、Electron、Expo。

## FAQ

**コンピューター操作型エージェントとは？**
人間と同じようにコンピューターを操作する AI エージェントです。画面を読み、マウスを動かし、入力し、API に限定されず通常のアプリやサイトを使います。

**Krypton はオープンソースですか？**
はい。Krypton は Apache-2.0 でライセンスされており、アップストリームの著作権表示と帰属は [NOTICE](./NOTICE) に保持されています。

**セルフホスト版には制限がありますか？**
いいえ。このリポジトリは Krypton Cloud を動かしているものと同じアプリです。Cloud が加えるのはホスティングとマネージドサービス（24 時間稼働の、あなただけが使う分離されたプライベートクラウドコンピューター、マネージドメモリ、アプリカタログ、プラン、サポート）であり、セルフホスト向けに機能を出し惜しみしているわけではありません。

**Cloud とセルフホストの間を移行できますか？**
はい。**設定 → Export & import** を使います。双方向に対応しています。[エクスポートとインポート](#エクスポートとインポート)を参照してください。

**サポートはどこで受けられますか？**
[Discord コミュニティ](https://discord.gg/x455QKke2M)に参加するか、[krypton.bot/support](https://krypton.bot/support) を開くか、アプリのプロフィールメニューの **Support** を使ってください。バグや機能のリクエストは GitHub の issue でお寄せください。

## ドキュメント

- [セルフホスト](./docs/self-host.md)
- [エクスポートとインポート](./docs/export-import-spec.md)
- [デスクトップアプリ](./docs/desktop-app.md)
- [モバイルアプリ（セルフホスト）](./docs/mobile.md)
- [セルフホストの設定](./docs/self-host-configuration.md)
- [セルフホストのシークレット](./docs/self-host-secrets.md)
- [サインインとアカウント](./docs/self-host-accounts.md)
- [モデル](./docs/self-host-models.md)
- [ツールと連携](./docs/self-host-integrations.md)
- [コンピューターのプロバイダー](./docs/self-host-sandbox-providers.md)
- [Docker コンピューター](./docs/self-host-docker-computers.md)
- [ストレージと暗号化](./docs/self-host-storage.md)
- [本番デプロイ](./docs/self-host-production.md)
- [バックアップと復元](./docs/self-host-backups.md)
- [アップグレード](./docs/self-host-upgrading.md)
- [ログと監視](./docs/self-host-observability.md)
- [アプリとクライアント](./docs/self-host-clients.md)
- [課金](./docs/self-host-billing.md)
- [コンピューターランタイムと分離](./docs/computer-runtime.md)
- [保存時のコンテンツ暗号化](./docs/content-encryption.md)
- [アップストリームのメンテナンス](./docs/upstream-maintenance.md)
- [公開リポジトリとクラウドリポジトリ](./docs/cloud-repo.md)
- [コントリビュート](./CONTRIBUTING.md)

## コミュニティとサポート

[Krypton Bot の Discord コミュニティ](https://discord.gg/x455QKke2M)に参加するか、[krypton.bot/support](https://krypton.bot/support) を開くか、support@krypton.bot にメールしてください。バグや機能のリクエストは GitHub の issue でお寄せください。脆弱性は公開の issue ではなく、[SECURITY.md](./SECURITY.md) の手順で報告してください。

## ライセンス

Krypton は [Apache License 2.0](./LICENSE) でライセンスされています。アップストリームの著作権表示と帰属は [NOTICE](./NOTICE) に保持され、フォークでの変更はすべて [docs/fork-modifications.json](./docs/fork-modifications.json) に記載されています。

## スポンサー：Mailbux.com

[**Mailbux.com**](https://mailbux.com)：ビジネスメールホスティング。
