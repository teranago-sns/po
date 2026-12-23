# Antigravity 向けバックエンド構築指示書：安否確認（気象庁地震連動）の所属営業所・都道府県単位フィルター実装

- **作成日 (JST)**: 2026年12月21日
- **対応フロントエンドバージョン**: `v2026.12.21 #1 (JST)`
- **対象モジュール（本番 Synology NAS 側）**: `routes/safety.js`（必要に応じて `dbo.SafetyEvents` の既存カラム確認のみ・新規テーブル不要）
- **目的**:
  現状、`routes/safety.js` の気象庁連動自動発動処理は「日本全国の最大震度 (`quake.earthquake.maxScale`) >= 設定震度」のみで判定しており、北海道など自社営業所が存在しない地域の地震でも全社へ安否確認が自動発報されてしまっていた。
  これを **「拠点マスター（`dbo.OfficeMaster` / `offices.json`）に登録された各営業所の住所（`location`）の都道府県」** を基準に、P2P地震情報 API の観測点別実測震度（`quake.points[]`）と照合し、**自社営業所の所在都道府県で基準震度以上が実測された場合のみ自動発動**するよう改修する。

---

## 1. 全体要件（必達事項）

1. **拠点マスターの住所から監視対象都道府県を動的に取得する（二重永続化・フォールバック維持）**
   - 毎回の地震評価時（または設定読み込み時）に `dbo.OfficeMaster`（フォールバック：`dbo.Offices` および `/data/offices.json`）から全拠点の `id`, `code`, `name`, `location` を取得する。
   - 各拠点の `location`（所在地・住所）から 47都道府県名を抽出する（フロントエンド `/src/utils/prefectureUtils.ts` と同一ロジック）。
   - 拠点マスターから 1 件も都道府県を抽出できない場合の非常用フォールバックとしてのみ、`memoryAutoSettings.monitoredPrefectures`（フロントエンドが設定保存時に送信する配列）を参照する。どちらも空の場合は誤発報防止のため**自動発動をスキップ**し、理由ログを残す。

2. **P2P地震情報 API の観測点配列（`quake.points[]`）で実測震度を判定する**
   - 対象 API: `https://api.p2pquake.net/v2/history?codes=551&limit=10`
   - 判定手順:
     1. まず全国最大震度 `maxScale = quake.earthquake?.maxScale || quake.maxScale || 0` が `threshold` 未満なら即スキップ（ログ不要）。
     2. `quake.points` が配列かつ 1 件以上存在するか確認する。
        - **重要**: 震源速報のみで `points` が空の場合は、全国最大震度だけで誤発報せずスキップし、後続の震度速報・各地の震度情報（`points` 付き電文）で判定する。
     3. `quake.points` から、以下をすべて満たす観測点を抽出する：
        - `extractPrefectureFromAddress(pt.pref)` が監視対象都道府県のいずれかに一致する
        - `Number(pt.scale || 0) >= threshold`
     4. 一致した都道府県ごとに `maxScale` と該当する自社拠点（`matchedOffices`: `{ id, code, name, prefecture }`）を集計する。
     5. **`matchedOffices.length === 0` の場合（例：北海道地震で愛知・静岡・東京・大阪等が基準未満）**：
        - **自動発動しない（スキップ）**。
        - 同じ `quakeId` で毎分ログが重複追加されないよう、`evaluatedQuakeIds`（直近 30 件）で重複管理し、初回スキップ時のみ `logs` へ記録して `saveAutoSettings()` で永続化する：
          ```json
          {
            "id": "log_...",
            "time": "2026-12-21T00:00:00.000Z",
            "quakeId": "...",
            "epicenter": "釧路沖",
            "maxScaleText": "震度5強",
            "status": "skipped_area",
            "reason": "自社営業所所在地（愛知県・静岡県・東京都・大阪府 等）で震度5弱以上が観測されなかったため自動発報をスキップしました。",
            "isSimulated": false
          }
          ```
     6. **`matchedOffices.length >= 1` の場合**：
        - 自動発動へ進む。

3. **配信対象範囲（`targetScope`）の厳格な反映（マスターID主軸）**
   - **`targetScope === 'affected_offices'`（デフォルト推奨）**:
     - `matchedOffices` のいずれかに所属する社員のみを配信対象とする。
     - 社員との照合は **マスターID／コード主軸＋名称後方互換**（`AGENTS.md` ルール⑧準拠）：
       - `u.officeId === off.id` または `u.officeCode === off.code` または 正規化した `u.office` / `u.department` が `off.name` と一致。
     - `dbo.SafetyEvents` への保存内容：
       - `targetOffice`: `matchedOffices.map(o => o.name).join('・')`（例: `本社・名古屋支店`）
       - `targetOfficeIds` / `targetOffices` カラム（または JSON 保存領域）がある場合は `matchedOffices.map(o => o.id)` / `matchedOffices.map(o => o.name)` も保存する。
       - 通知対象社員（メール・Web Push）もこの `targetUsers` のみに限定する。
   - **`targetScope === 'all'`**:
     - いずれかの自社営業所所在地（都道府県）で基準震度以上を観測したことをトリガーとして、全社員へ一斉配信する。
     - `targetOffice`: `'全社'`
   - **イベント本文（`message`）への観測詳細の追記**:
     - 発動時のメッセージに、該当した都道府県と実測震度および対象拠点を明記する：
       例：`該当エリア観測状況: 愛知県（最大震度5強 / 対象拠点: 本社・名古屋支店）`

4. **24時間連送抑制（クールダウン）の拠点別判定**
   - `targetScope === 'affected_offices'` の場合、クールダウン判定を「全社一律」ではなく **`matchedOffices` ごと** に評価する（例：東京で発動済みでも、直後に大阪で別地震が起きた場合は大阪拠点のみ対象として正常発動させる）。
   - `matchedOffices` の全拠点が24時間以内に発動済みの場合のみ `status: 'skipped_cooldown'` でスキップする。
   - `targetScope === 'all'` の場合は従来通り `'全社'` 単位で24時間クールダウン判定を行う。

5. **JST（UTC+9）厳格準拠 & ポーリング取りこぼし・再起動時再発報の防止**
   - **JST パース義務（`AGENTS.md` ルール⑥）**:
     - P2P地震情報 API の `time` は `"2026/12/20 12:34:56.789"` のようにタイムゾーン無しの日本時間文字列で返る。
     - サーバー環境が UTC の場合、`new Date(quakeTimeStr)` だと 9時間ズレて10分以内判定が壊れるため、必ず JST（`+09:00`）を補完してパースするヘルパーを実装すること：
       ```js
       function parseP2PQuakeTimeJst(raw) {
         if (!raw) return 0;
         const s = String(raw).trim();
         if (/[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) {
           const t = new Date(s).getTime();
           return Number.isNaN(t) ? 0 : t;
         }
         // "YYYY/MM/DD HH:mm:ss(.sss)" -> "YYYY-MM-DDTHH:mm:ss+09:00"
         const m = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/);
         if (m) {
           const [, y, mo, d, h, mi, sec = '00'] = m;
           const iso = `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}T${h.padStart(2, '0')}:${mi}:${sec}+09:00`;
           const t = new Date(iso).getTime();
           return Number.isNaN(t) ? 0 : t;
         }
         const fallback = new Date(s).getTime();
         return Number.isNaN(fallback) ? 0 : fallback;
       }
       ```
   - **複数電文スキャン**:
     - `quakes[0]` のみではなく、直近 10分以内の `quakes` を古い順または新しい順にチェックし、`evaluatedQuakeIds` / `triggeredQuakeIds`（直近30件を保持）に含まれない地震を漏れなく評価する（直後に震度1の余震が来て `quakes[0]` が置き換わっても本震を取りこぼさないようにする）。
   - **設定・履歴の永続化漏れ修正**:
     - 自動発動完了時およびエリア外スキップ記録時に、必ず `saveAutoSettings(memoryAutoSettings)` を呼び出して JSON + `dbo.SystemSettings` へ永続化すること（コンテナ再起動時の二重発報防止）。

---

## 2. 都道府県抽出ロジック（フロントエンドと完全一致）

`/src/utils/prefectureUtils.ts` と同一ルールを `routes/safety.js` 内に実装すること。

- **47都道府県一覧**: `北海道`, `青森県`, ..., `沖縄県`
- **抽出順序**:
  1. 住所文字列（郵便番号・全角スペース正規化後）に 47都道府県の正規名称が含まれるか判定。
  2. 含まれない場合、郵便番号除去後の先頭が「県・府・都を除いた都道府県名（2文字以上）」で始まるか判定。
  3. それでも一致しない場合、政令指定都市・主要都市・東京23区（`名古屋市`→`愛知県`, `浜松市`/`静岡市`→`静岡県`, `大阪市`→`大阪府`, `千代田区`〜`江戸川区`→`東京都` 等）から補完。
  4. いずれにも該当しない場合は `null`。

---

## 3. API 契約（フロントエンドとの整合仕様）

### ① `GET /api/safety/auto-trigger-settings`（既存パス配列維持）
- レスポンスに以下を含める（既存フィールドはすべて維持）：
  - `areaFilterMode`: `'office_prefectures'`（デフォルト）
  - `targetScope`: `'affected_offices' | 'all'`（新規デフォルトは `'affected_offices'`。既存保存値がある場合は尊重）
  - `monitoredPrefectures`: 現在の拠点マスター住所から算出した都道府県一覧（例: `['愛知県', '静岡県', '東京都', '大阪府']`）
  - `logs`: 発動ログおよび `skipped_area` / `skipped_cooldown` ログ配列（直近 20〜30 件）

### ② `POST /api/safety/auto-trigger-settings`（既存パス配列維持）
- **権限チェック（セキュリティ必須）**: ログイン済みかつ管理者または安否確認権限ユーザーのみ更新許可（未認証 `401`、権限不足 `403`）。
- 受け付けるフィールド：
  - `enabled`, `minIntensity`, `cooldownHours`, `areaFilterMode`（`'office_prefectures'` に正規化）, `targetScope`（`'affected_offices' | 'all'`）, `monitoredPrefectures`, `targetOffices`, `targetOfficeIds`, `notifyWebPush`, `notifyCompanyEmail`, `notifyPersonalEmail`, `isDrillMode`

### ③ `POST /api/safety/test-jma-trigger`（既存パス配列維持）
- **権限チェック（セキュリティ必須）**: 管理者または安否確認権限ユーザーのみ実行許可（`401` / `403`）。
- フロントエンドからのリクエストボディ：
  ```json
  {
    "epicenter": "釧路沖",
    "prefecture": "北海道",
    "scale": 50,
    "magnitude": 6.2,
    "points": [
      { "pref": "北海道", "addr": "釧路沖", "scale": 50 }
    ],
    "respectAreaFilter": true,
    "force": false,
    "bypassCooldown": false
  }
  ```
- 動作仕様：
  - `points` が渡された場合はそれをそのまま `mockQuake.points` にセットする（未指定かつ `prefecture` 指定時は `[{ pref: prefecture, addr: epicenter, scale }]` を生成）。
  - `respectAreaFilter !== false`（デフォルト `true`）の場合、本番とまったく同じ「営業所所在地・都道府県フィルター」および震度閾値チェックを通す。
    - 対象外（例：`北海道`）でスキップされた場合：
      - HTTP `200` で以下を返す：
        ```json
        {
          "success": true,
          "message": "疑似地震（釧路沖 / 北海道 / 最大震度5強）は自社営業所所在地外のため自動発報をスキップしました。",
          "result": {
            "triggered": false,
            "skipped": true,
            "status": "skipped_area",
            "reason": "自社営業所所在地（愛知県・静岡県・...）で震度5弱以上が観測されなかったためスキップしました。"
          }
        }
        ```
      - 履歴 `logs` にも `isSimulated: true, status: 'skipped_area'` として記録し永続化する。
    - 対象内（例：`愛知県`）で一致した場合：
      - `isDrill: true`（テスト扱い）で起票・通知し、`result` に `triggered: true, eventId, matchedPrefectures, matchedOffices, targetsCount` を返す。
  - `respectAreaFilter === false` の場合は地域フィルターをバイパスして強制テスト発動する。

---

## 4. 既存機能・耐障害性の保持チェック（厳守）

- `routes/safety.js` 内の既存の以下処理は一切削らないこと：
  - MS SQL Server とローカル JSON（`/data/safety_*.json`）の二重永続化・フォールバック
  - 個人メールの AES-256-GCM 復号処理 (`decryptText`)
  - Web Push 通知配信処理（`notifyWebPush` が有効な場合はメールだけでなく Web Push 配信も対象者へ送信すること）
  - 既存ルーターの複数パス配列（`/safety/auto-trigger-settings`, `/safety-auto-trigger-settings`, `/safety/auto-settings` 等）

---

## 5. 実装後検証チェックリスト（Antigravity 実施項目）

1. **拠点マスター住所の読み込み確認**
   - `GET /api/safety/auto-trigger-settings` を叩き、自社営業所の所在地から抽出された `monitoredPrefectures` が正しく返ること。
2. **対象外エリア（北海道）のスキップ確認**
   - `POST /api/safety/test-jma-trigger` に `prefecture: "北海道", epicenter: "釧路沖", scale: 50, respectAreaFilter: true` を送信し、イベントが起票されず `result.skipped === true` (`status: 'skipped_area'`) で返り、メール／Web Push が1通も送られないこと。
   - 履歴ログにスキップ記録が残り、再起動後も維持されること。
3. **対象エリア（例：愛知県）の正常発動＆拠点絞り込み確認**
   - `targetScope: 'affected_offices'` の状態で `prefecture: "愛知県", scale: 50, respectAreaFilter: true` を送信し、愛知県の営業所所属社員のみが対象（`targetsCount`）になり、`dbo.SafetyEvents.targetOffice` に該当拠点名が保存されること。
   - `targetScope: 'all'` に切り替えて再テストし、全社員対象になること。
4. **JST タイムスタンプ判定確認**
   - Docker コンテナが UTC 環境であっても、`parseP2PQuakeTimeJst("2026/12/21 09:45:00")` が正しく JST（`+09:00`）として評価され、直近10分判定が9時間ズレないこと。
5. **コンテナ再ビルド・再起動・疎通確認**
   - Synology NAS 上で再ビルド・再起動後、フロントエンドの「安否確認 → 気象庁連動」タブから設定保存・リアルタイムフィード・北海道スキップテスト・対象拠点発動テストが一連で正常動作することを確認する。
