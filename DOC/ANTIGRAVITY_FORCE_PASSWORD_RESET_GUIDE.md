# Antigravity 向けバックエンド構築指示書：初期パスワード（`test`）ログイン時の強制パスワード再設定＆サーバー側保護

- **作成日 (JST)**: 2026年12月17日
- **対応フロントエンドバージョン**: `v2026.12.17 #2 (JST)`
- **対象環境**: Synology NAS 本番 API サーバー（Express + MS SQL Server `mssql` + ローカル JSON フォールバック）
- **対象モジュール（本番環境側）**: `routes/users.js`, `routes/passwords.js`, `routes/authSession.js`

---

## 1. 背景と目的

これまで DB の `dbo.Users.mustChangePassword` が `0` / `NULL` の既存ユーザーは、パスワードが初期パスワード（`test`）のままであってもログイン時に強制パスワード変更画面へ誘導されず、そのまま利用開始できてしまう状態でした。

フロントエンド側（`LoginScreen.tsx`）ではすでに `mustChangePassword` / `isPasswordDefault` / `test` 入力ログインのすべてで強制パスワード再設定モーダルへ遷移し、新しいパスワードに `test` を設定できないよう修正済みです。
バックエンド側でも多層防御（API直接叩き・リロード回避・IDOR防止）を徹底するため、以下を実装してください。

---

## 2. 実装要件

### 2.1 `routes/users.js` の改修

1. **ログイン認証 API（`POST /api/auth/login` 等）での `test` 強制検知**
   - `verifyPassword(String(password).trim(), matchedUser.password)` が成功した後、入力されたパスワードが初期パスワード（`String(password).trim().toLowerCase() === 'test'`）だった場合、DB の `mustChangePassword` が `0` / `NULL` であっても以下を強制設定して返却すること：
     - `matchedUser.mustChangePassword = true`
     - `matchedUser.isPasswordDefault = true`
   - 可能であれば同時に `dbo.Users.mustChangePassword = 1` および `user_preferences.json` の `mustChangePassword = true` も更新しておくこと。
2. **`sanitizeUserForResponse(user)` の初期PW判定の統一**
   - 現在 `!rawPw || user.mustChangePassword === true || user.isPasswordDefault === true` のみ判定しているが、ハッシュ化済みの `test` や平文 `'test'` の場合も `isPasswordDefault: true` と判定するよう統一すること：
     ```js
     const isTestPw = !rawPw || rawPw === 'test' || verifyPassword('test', rawPw).isValid;
     const isPasswordDefault = isTestPw || user.mustChangePassword === true || user.isPasswordDefault === true;
     ```
   - ※一覧取得（`GET /api/users`）で全ユーザーに `scryptSync` を毎回走らせると重くなる場合は、**ログイン時（1ユーザーのみ）に必ず `verifyPassword('test', ...)` または入力値判定を実行**し、DB の `mustChangePassword = 1` へ永続化する運用が高速かつ安全です。
3. **ユーザー作成・更新 API（`POST /api/users`, `PUT /api/users/:id`）**
   - 管理者がパスワード欄に `'test'`（大文字小文字無視）を明示設定して保存した場合は、`mustChangePassword = true` を自動設定すること。

### 2.2 `routes/passwords.js` の改修

1. **新しいパスワードに `test` を禁止（`POST /api/passwords/force-change` および `POST /api/passwords/reset`）**
   - `String(newPassword || '').trim().toLowerCase() === 'test'` の場合は `HTTP 400` で拒否すること：
     ```json
     { "error": "初期パスワード（test）と同じパスワードは設定できません。別のパスワードを入力してください。" }
     ```
2. **IDOR 防止（`POST /api/passwords/force-change`）**
   - `req.authUser` が存在しない場合は `401 Unauthorized`。
   - `req.authUser.isAdmin !== true` かつ `String(req.authUser.id) !== String(userId)` の場合は `403 Forbidden`（他人のパスワードを勝手に変更できないようにする）。
3. **完了レスポンスの整合性（`POST /api/passwords/force-change`）**
   - パスワード更新完了後、DB（`mustChangePassword = 0`）・`users.json`・`user_preferences.json` をすべて `mustChangePassword = false` へ更新。
   - レスポンスの `user` から `password` / `passwordHash` を除外し、`mustChangePassword: false`, `isPasswordDefault: false` を返却すること。
   - あわせてセッションストア側（`routes/authSession.js`）の `mustChangePassword` フラグも `false` へ解除すること（2.3 参照）。

### 2.3 `routes/authSession.js` の改修（未変更状態でのAPI利用ブロック）

1. **`issueSessionToken(user)`**
   - `sessionRecord` に `mustChangePassword: Boolean(user.mustChangePassword)` を保持すること。
2. **`requireApiAuth` ミドルウェア**
   - 検証済みセッションの `session.mustChangePassword === true` の間は、以下のエンドポイント**以外**へのアクセスを `HTTP 403`（`{ error: '初期パスワードの変更が必要です。', code: 'PASSWORD_CHANGE_REQUIRED' }`）で拒否すること：
     - `POST /api/passwords/force-change`（およびそのエイリアスパス）
     - `POST /api/auth/logout`（および `/api/logout`）
3. **`clearSessionMustChangePassword(userId)` ヘルパー追加**
   - `/passwords/force-change` 成功時に該当ユーザーのセッションレコードの `mustChangePassword` を `false` に更新し、`data/sessions.json` へ永続化すること。

---

## 3. 既存DBデータの確認・一括補正（任意・推奨）

必要に応じて SSMS 等で `dbo.Users` を確認し、平文のまま `'test'` で残っているレコードがあれば `mustChangePassword = 1` に揃えてください（既に `scrypt` ハッシュ化済みのユーザーも、上記 2.1 の実装により次回 `test` でログインした瞬間に強制変更画面へ遷移します）。

```sql
IF COL_LENGTH('dbo.Users', 'mustChangePassword') IS NOT NULL
BEGIN
  UPDATE dbo.Users
  SET mustChangePassword = 1
  WHERE password = N'test' OR password IS NULL OR LTRIM(RTRIM(password)) = N'';
END;
```

---

## 4. 検証チェックリスト（Antigravity 完了報告用）

- [ ] `mustChangePassword = 0`（または `NULL`）かつパスワードが `test` のユーザーで `POST /api/auth/login` を呼ぶと、レスポンスの `user.mustChangePassword === true` かつ `user.isPasswordDefault === true` が返ること。
- [ ] そのトークンでパスワード変更前に一般 API（例：`GET /api/posts` 等）を呼ぶと `403 PASSWORD_CHANGE_REQUIRED` で拒否されること。
- [ ] `POST /api/passwords/force-change` に `newPassword: "test"` を送ると `400` で拒否されること。
- [ ] 一般ユーザーのトークンで別の `userId` に対して `POST /api/passwords/force-change` を送ると `403` で拒否されること。
- [ ] 適切な新しいパスワードで `POST /api/passwords/force-change` を実行すると、DB・JSON・セッションのすべてで `mustChangePassword` が `false` になり、以降の通常 API が正常に通り、次回以降は新パスワードで通常ログインできること。
