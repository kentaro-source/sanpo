# HANDOVER.md — せかいさんぽ 開発引継ぎ

最終更新: 2026-08-01（第14セッション継続。記載の数値・挙動はすべてコード読解または実機/devでの実測で確認済み。推測は「疑い」と明記）

## ★ 2026-12-08: サハラを大回りする緑の線 → 遠回り判定を追加（未コミット）

**症状**: 現在地 km 104,559（モーリタニア、ヌアクショット手前）で地図を引くと、アルジェリア→ニジェール→マリを回る巨大な緑の輪が出る（ユーザーのスクショ）。**ルート（ゲーム内km）自体は海岸沿いで正しい — 描画だけの問題**。
**原因（dev で Directions を直接叩いて確定）**: ビル・ガンドゥス→ヌアディブー（直線 71 km、西サハラ↔モーリタニア国境）を WALKING で引くと、Google は徒歩で国境を越えられず **9,422 km の遠回り（最南 13.5°N・最東 7.2°E）を OK で返す**。それをそのまま描いていた。実機の `sanpo-directions-cache-v2` にも 9,414 km のこのエントリが残っていた（2026-11-28 保存）。
**修正（`src/services/directions.ts`）**: `isDetour()` — 道路長が「経由地を直線で結んだ距離の3倍超 かつ +200 km 超」なら失敗扱い（直線で描く）。適用先: (1) 新規の応答（status `DETOUR`、恒久失敗として負キャッシュ）(2) 端末キャッシュ（起動時に負エントリへ置換）(3) 事前生成データ（無視し、ライブ取得もしない）。閾値は同梱 232 エントリの実測から: 正常な道は最大 2.9 倍、遠回りは OM-YE 8.5 倍・ER-DJ 3.1 倍。`npx tsx scripts/_detourcheck.mts` で同梱データの倍率を一覧できる。
**検証**: dev（空キャッシュ、km 104,559）で描画線のうちサハラ内陸（18〜30°N・8°W〜12°E）の点: 修正前 28,630 → 修正後 0。実機には APK を install・起動済み（2026-12-08 15:56 ビルド）だが、直後に USB が切れて**実機での確認は未了**。

---

## ★ 2026-11-25〜28: 地図にルート線が出ない → 修正・実機確認済み（未コミット）

**症状（実機CDPで確認）**: 現在地 km 99,547（アルジェリア、`TN-DZ`）で、背景地図は出るがルート線なし・自動センタリングなし・マーカーが道路から外れる。請求/APIキーは正常。

**原因1（ルート線が出ない）**: `MapView.tsx` が表示区間を `segmentClassifications[currentSquare.segmentIndex]` と**添字で**引いていた。segmentIndex は `capitals.ts` のルート順、配列は `segmentMeta.ts` の記述順（アフリカが末尾）で、**EG→LY（km 95,493）以降の 145/192 区間で並びが食い違う**。実機はアルジェリアにいるのにロシア・欧州の区間（`ST-RU, RU-FI, …`）を読み込んでいた。
→ 修正: モジュール先頭で `segsInRouteOrder`（capitals の隣接ペアを `findSegmentClassification` で引いた配列）を作り、`segmentsAround()` 経由で引く。ルート線と都市マーカーの2箇所。**今後 segmentClassifications を添字で引かないこと**（必ず from/to ペアで引く）。

**原因2（起動時に現在地へ移動しない＝§4 未解決1の正体）**: マーカー描画 effect が、ルートがまだ現在地まで読み込まれていない時点（道路上の位置が求まらず直線補間の仮位置）で `panTo` し、`initialCenterDoneRef` を立てていた。0.4秒後にマーカーは道路上の位置へ移るが、印が立っているので画面は追従しない（dev で `panTo` を差し替えて記録し確定）。
→ 修正: マーカー effect の2箇所とも、`targetIdx >= 0`（道路上に置けた時）だけ pan して印を立てる。

**検証**: dev（km 99,546 に設定）で読み込み区間が `AZ-EG→EG-LY→LY-TN→TN-DZ→DZ-MA…` になり、起動時の pan 先がマーカー位置と一致。実機（OnePlus、2026-11-28 13:55 install）で画面表示中に再読み込み → 1.5秒で pan 先＝マーカー位置（36.87374, 8.40308）、ルート線は道路追従、歩いた区間=緑/これから=青を確認。
- 補足: **画面ロック中に起動した場合**（adb で起動した時に発生）は、解除後もマーカーが画面外のままだった。通常の起動（ロック解除状態でアプリを開く）では再現しない。原因未調査。
- 未実施: PWA への反映（commit/push 待ち。`d589a08` も未 push）

---

## 0. 2026-07-30 に起きたこと（最初に読む）

**Google Cloud の無料トライアル（$300/90日）が終了して請求が無効になり、地図が全く出なくなった。** ユーザーが有料アカウントを有効化して復旧。その後、課金対策と実機検証を一気に行った。

- **料金体系（公式ページで確認）**: Maps Platform は請求先が有効な限り**期限なしで毎月**リセットされる無料枠がある。Dynamic Maps 10,000回/月・Directions 10,000回/月・Geocoding 10,000回/月。超過分は $7 / $5 per 1,000
- **課金の実害の正体**: このアプリは**1回の起動で経路検索を約42回**呼んでいた（実測: Directions 541回 ÷ Maps JS 13回）。原因は下記「Directions キャッシュ全消しバグ」。1日15回起動で月18,000回=無料枠超過（約$45/月）だった
- **上限設定（ユーザーが実施済み）**: Cloud Console → Google Maps Platform → 割り当て → 対象APIを選択 → 「Requests per day」の⋮ →「割り当てを編集」。**Directions を 300回/日に設定済み**（300×31=9,300 < 10,000 なので構造的に課金不能）。Geocoding は v3/v4 に分かれており未設定の可能性あり（現在61回なので実害なし）。Maps JavaScript も未設定（13回）
- **重要**: 予算アラートは通知のみで支払いを止めない（公式明記）。止まるのは割り当て上限のみ
- **上限が実際に機能することを実証済み（2026-07-30〜31）**: 事前生成の大量呼び出し中に生成器が `quotaHit: true` で安全停止 → 以後は継続的に拒否 → 日付が変わって `OK` に回復。数秒で戻る短期レート制限とは異なる挙動。**注意**: 短期レート制限も同じ `OVER_QUERY_LIMIT` を返すため、1回の観測で「日次上限に達した」と断定してはいけない（一度誤診した）。判別は「時間を空けても拒否が持続するか」
- **事前生成の完了により、上限に達してもアプリの地図は正常に描ける**（実機で確認）
- **APIキーは1本を PWA と APK で共用**しており、referrer に localhost を許可しているため実質的に誰でも使える状態（§5 レビュー指摘1）

**実機（OnePlus CPH2719）は 2026-06-30 版のまま1ヶ月放置されていた**ため、今日までの修正が全て未反映だった。本日 APK を再ビルドして導入し、保留3件を実機で確認済み（下記）。

---

## 1. プロジェクトの目的

**「せかいさんぽ」** — スマホの歩数計と連動し、実際に歩いた歩数で地図上を進んで東京駅から世界一周するシミュレーションゲーム。**個人プロジェクト（作者自身専用、Play Store 非公開）**。

- 1歩 = 1m。193 の UN 加盟国首都 + 香港/マカオ/台湾（独立国扱い）= **196カ国** を一筆書きで巡り、東京へ帰還する
- 素の歩行では数十年かかるため、歩数で貯めた「チップ」を **Sic Bo（大小、カジノの3ダイス賭け）** に賭け、勝てば ×3〜×180 の速度倍率（30分）、負ければ減速（大/小等は ×0.5）
- 国ごとに首都到達で「入国審査」（カード引きゲーム）が発生
- 進捗は X（@sekai_sanpo_）で実況（2026-05-07 Day 1 開始）
- 本番: PWA https://kentaro-source.github.io/sanpo/ ＋ Android APK（sideload）。リポジトリ: https://github.com/kentaro-source/sanpo (public)

---

## 2. 技術構成

### 言語・フレームワーク
| 項目 | 内容 |
|---|---|
| フロントエンド | React 19 + TypeScript ~6.0 + Vite 8（`package.json` で確認） |
| 状態管理 | React Context + useReducer（`src/contexts/GameContext.tsx`）。**DB なし、永続化は localStorage のみ** |
| 地図 | **Google Maps JavaScript API を直接使用**（`MapView.tsx` が script タグを動的ロード）。`package.json` にある leaflet / react-leaflet / @react-google-maps/api は **どこからも import されていない残骸**（grep で確認） |
| モバイル | Capacitor 8（Android のみ）。プラグイン: `@capacitor/app`・`browser`・`local-notifications`・`preferences`・`@capgo/capacitor-health` |
| PWA | `public/sw.js`（ビルド時に `__BUILD_ID__` 注入 → controllerchange で自動リロード）＋ `manifest.json` |
| 音 | Web Audio API 合成音 + mp3 サンプル（`public/sounds/`） |

### ビルド・デプロイ
- `npm run dev` — dev サーバ（`.claude/launch.json` の "dev" = port **5174**、URL は `http://localhost:5174/sanpo/`）
- `npx tsc -b --noEmit` — 型チェック
- `npm run build` — PWA ビルド（base=`/sanpo/`）。**main へ push すると GitHub Actions（`.github/workflows/deploy.yml`）が GitHub Pages へ自動デプロイ**
- `npm run cap:sync` — APK 用 web ビルド（`CAP=1` で base=`./`）+ `cap sync android`
- APK: `JAVA_HOME="C:\Program Files\Android\Android Studio\jbr"`（**JDK 21 必須**）、`ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk` を通して `android\gradlew.bat assembleDebug` → `adb install -r android\app\build\outputs\apk\debug\app-debug.apk` → **`am force-stop` → 再起動**（SW キャッシュ stale 対策。それでも古ければアプリ内 ⟳）
- Android 設定: appId `com.kentarosource.sanpo`、X OAuth 用 deep link `com.kentarosource.sanpo://oauth-callback`（AndroidManifest の intent-filter）、権限は INTERNET + POST_NOTIFICATIONS

### 外部サービスと API キー
| サービス | 用途 | 設定場所 |
|---|---|---|
| Google Maps JS API（Map/DirectionsService/Geocoder） | 地図描画・実道路ポリライン・逆ジオコーディング | `.env.local` の `VITE_GOOGLE_MAPS_API_KEY`（gitignored。キー値自体は CLAUDE.md に記載あり、referrer 制限付き）。本番は GitHub Actions Secret 同名 |
| Health Connect（`@capgo/capacitor-health`） | **歩数の主ソース（Android 実機）**。前景 4s / 背景 30s ポーリング + 起動burst 2/5/10/20s（`useHealthConnect.ts`） | 追加設定不要（端末の Health Connect 権限） |
| DeviceMotion ペドメーター | 前景の歩数ソース（PWA 含む）。閾値 13 m/s²・cooldown 380ms（`pedometer.ts`） | なし |
| Google Fit REST + GIS OAuth | **UI 非表示の残存コード**（`App.tsx` のコメントで意図的に無効化と明記）。Cloudflare Worker (`/exchange`,`/refresh`) 経由トークン | `VITE_FIT_WORKER_URL`（Actions Secret） |
| X API v2（OAuth2 PKCE + POST /2/tweets） | 進捗投稿。**Free tier は 402 で直接投稿不可** → intent URL（`𝕏 画面で開く`）で運用 | `VITE_X_CLIENT_ID`（未設定なら OAuth UI 非表示） |

### localStorage / Preferences キー（全て grep で確認）
- `sanpo-game-state`（GameState 全体、**version 9** = `storage.ts` の `CURRENT_VERSION`）
- `sanpo-progress-watchdog`（version 非依存の進行バックアップ。schema bump で state が drop されても distanceKm/visited/チップ等を復旧。**新フィールド追加時はここにも入れること**）
- `sanpo-directions-cache-v2`（Directions 結果 30日 / 失敗 7日の負キャッシュ）
- `sanpo-geocode-cache-v2`、`sanpo-sound-muted`、`sanpo-pedometer-enabled`、`sanpo-notif-permission-requested`、`sanpo-google-fit-token`・`sanpo-google-fit-ever-consented`・`sanpo-fit-user-key`
- 一回限りマイグレーションフラグ: `sanpo-yuncheng-warp-undo-v1`（コード中に現存）。実機にはさらに過去の `sanpo-state-cleanup-v3..v7`・`sanpo-distance-restore-v1` 等が残存（コードからは削除済みの旧 cleanup の痕跡。**再利用禁止**）
- Capacitor Preferences: `sanpo-x-token-v1`、`sanpo-x-pkce-v1`

### ルートデータ（2026-07-07 に `scripts/_routestats.mts` で実測）
| 項目 | 値 |
|---|---|
| 首都（capitals.ts、ルート順） | **193** |
| 都市（cities.ts） | **1,126**（うち 1,010 が route 上に km 解決。2026-12-08 時点） |
| セグメント | 193（segmentMeta.ts で分類済み **192** + 最終首都→東京の wrap） |
| 総距離 | **338,900 km**（2026-12-08 アフリカ組み替え後。great-circle×1.4 の raw スケール。ルート変更のたび変動） |
| squares | 16,952（~20km 間隔。`positionAtKm` の補間精度を決める。2026-12-08 時点） |

主要データファイル（すべて `src/data/`）:
- `segmentMeta.ts` — 各セグメントの routeType（land/sea/mixed/fantasy）・waypointCityIds・**seaSegments（直線で描く leg の [i,i+1] ペア）**
- `generateRoute.ts` — routeData 生成（km は **raw = great-circle×1.4**）、`positionAtKm`
- `manualLegPaths.ts` — **Google が経路を返さない香港/マカオ越境の手描きポリライン**（深圳湾大橋・港珠澳大橋・拱北口岸。実機 DirectionsService で ZERO_RESULTS を確認済み）。`MapView` の sea-leg 分岐が参照
- `realLifeVisited.ts` — 作者が実生活で訪問済みの都市/首都（思い出ボーナス倍加対象）
- `segmentDistances.ts` — **空**（precompute スクリプト未実行。road factor 1.4 で代用中）

---

## 3. 実装済み機能の一覧

### コアループ
- **歩数→距離**: 1歩 = `KM_PER_STEP` 0.001km × 有効倍率。二重計上は `attributedTodaySteps`/`attributedDayStart` で防止（全ソース合算管理）
- **チップ生成**: `stepsPerDie` **500歩=1チップ**、`maxDice` **100**（ボーナス超過は ×1.5 = 150 まで）。ログインボーナス **+5/日**。マイルストーン 1万/10万/100万/1000万/1億歩 → +1/+2/+3/+5/+5
- **Sic Bo**（`utils/sicbo.ts`・`SicBoModal.tsx`）: 大/小/単/双 ×3、合計4〜17 ×60〜×6、any-triple ×30、triple-N ×180 の24ベット。勝ち = payout×チップ数の倍率ブースト（**30分固定・乗算スタック**）。負け = **ベット種別ごとの負け倍率ブースト30分・負けベット1件につき1つ**（`loseMultiplierFor`: 大/小/単/双 ×0.5、triple系 ×0.85、合計N ×(1−勝率)。チップ数は負け倍率に影響しない）。有効倍率 floor **0.25** / cap **1000**。ゾロ目時は大小単双・合計N すべて負け（**第13で `!triple` 修正済み・決定的テスト済み**）。LAST 5 履歴、mp3 ダイス音、結果からの X 共有
- **首都/都市ボーナス**: 通過 +5 / 立寄 +3。実生活訪問なら 思い出ボーナス +5/+3 を追加（計 +10/+6）
- **国境 = per-capital 入国審査**（`BorderModal.tsx`）: 各国首都到達で1回、審査官とのカード勝負（バカラ絞り: drag squeeze 演出、標準トランプ PNG 52枚 `public/img/cards/`）。審査料ランダム 1〜5チップ。負けても再挑戦可（チップ消費は「国境は金とられがち」の意図的な揶揄 — 無料化しないこと）。**香港/マカオ/台北は border-city 方式で「国」扱い**（`BORDER_CITY_COUNTRIES`）→ 国数 **196** = `capitals.length + 3`
- **歩行停止は国境 pending 中のみ**（clamp）。後方回収は「現在いる国の首都1つだけ・mission-only（歩行は止めない）」

### 地図（`MapView.tsx`）
- 近傍9セグメント（後3/前5）だけを1本のパスに構築。Directions は **≤25 stops のチャンク**呼び、失敗時は **1 leg ずつ再試行**（1つの不通 leg が batch 全体を直線化しないため）
- seaSegments の leg は直線。ただし `manualLegPaths.ts` に手動ポリラインがあればそれを描画（HK/マカオ実装済み）
- RDP 簡略化 10m 許容。歩行済み=緑/未来=青（白 halo 付き）
- **プレイヤーマーカー = `markerOnBuiltPath`**: 全ストップ（首都+waypoint都市）を raw km でアンカーし、実道路パスに弧長マッピング。フォールバックは `projectOntoPath`（連続エッジ投影）。小移動 350ms glide、ブースト大ジャンプは snap
- 都市/首都マーカーは zoom 連動表示、クリックで InfoWindow（説明+IRL★）

### 位置系統（重要設計）
- **判定 km は raw 完全統一**（`playerPath.ts` の `getCapitalKm`/`getCityKm` は常に routeData の raw km を返す。MapView が push する snap override は書かれるが**読まれない** — 再有効化禁止）
- `snappedPositionAtKm`（ShareToX 等の共有位置）は **`markerPositionAtKm`（マーカーと同一の全ストップ弧長方式）を最優先**に第14で修正 → セグメントキャッシュ → 旧 windowPath の順

### 歩数ソース
- `PedometerStatus`（不可視コンポーネント）が DeviceMotion ペドメーター + Health Connect ポーリングを駆動。Google Fit ボタンは**意図的に非レンダリング**（`App.tsx` コメント）

### X 投稿（`ShareToX.tsx`）
- daily / sicbo の2モード。全文編集可能な textarea、X weighted 280字カウント（CJK=2）
- 現在地/出発地は `snappedPositionAtKm` → 逆ジオコーディング（キャッシュ付き）。🏛 行は「次の街 + 次の国」（border-city 対応済み）
- `DAY_OFFSET = 1`（作者がハワイで日付変更線を東向きに越えたための恒久 +1 補正）
- 冒頭に `🎮 アプリで仮想世界一周中`（X の偽装ラベル対策）

### 通知（`useCrossingNotifications.ts`）
- `source: 'walk'` の通過/思い出ボーナスと国境到達のみ OS 通知（Sic Bo・入国審査・ログインボーナス由来は出さない）。Android 13+ の POST_NOTIFICATIONS を初回要求

### UI その他
- Header（カ国数・チップ）、HamburgerMenu（𝕏投稿 / 📊日別記録60日 / 🔧現在地を補正(±100/10/1km) / ⟳強制更新=SW+Cache削除のみ）、ProgressInfo（速度 emoji・ブーストスタック・停車地4件 tap 展開）、BonusToast（sicbo/border source は skip）
- 日別記録は `dailyHistory`（60日上限、日跨ぎ rollup）

### Reducer アクション（GameContext、12種すべて確認）
`ADD_STEPS` / `SYNC_FROM_GOOGLE_FIT`（HC からもこれ経由） / `ROLL_SICBO` / `UPDATE_CONFIG` / `CLAIM_LOGIN_BONUS` / `ROLL_BORDER` / `RECHECK_CROSSINGS` / `RETRY_LAST_MISSED_BORDER`（**handler 残置・未使用、復活させない**） / `CHECK_SCHEDULED_RESET`（2026-05-07 リセット、発火済み） / `FORCE_LAUNCH_RESET` / `SET_DISTANCE_KM`（fill+trim の手動補正） / `RESET_GAME`

---

## 4. 既知のバグ・未解決の問題

### ✅ 2026-07-30 に実機で解決を確認した項目（旧「未解決」から移動）

すべて OnePlus CPH2719 に本日の APK を導入して CDP で実測。

1. **X投稿の位置化け — 解決**。share 文面が「🇮🇩 インドネシア Klungkung Regency → Kabupaten Karangasem」（バリ島東部）で、地図マーカー・停車地リスト（次=マタラム）と一致。以前の「マーカーは中国なのに表示はフィリピン」の乖離は再現しない
2. **香港/マカオ/台湾の入国審査 — 発火済み**。`borderRollsWon` に HK・MO・TW が入り **11/196**（首都8＋独立3）
3. **島伝いルート — 稼働中**。停車地に マタラム→スンバワブサール→ビマ→ラブアンバジョ が出る
4. **Directions キャッシュ全消しバグ — 解決**。旧ビルドの残骸（負キャッシュ103件＋未簡略化2.25MBの巨大エントリ）を一度だけ掃除する処理を入れ、実機で **2.25MB→18.6KB / 負103件→0件** を確認
5. **実行時の Directions 呼び出し — ゼロ化を確認**。キャッシュを空にしてコールドスタートしても `liveCacheEntries: 0` のまま地図が正常描画（事前生成データが効いている）。**42回/起動 → 0回**

### ❌ 未解決（2026-07-30 時点）

1. ~~**コールドスタート直後の自動センタリングが発火しない**~~ — **2026-11-28 解決（上の★節「原因2」）**。以下は当時の記録。地図が外洋のまま。📍ボタンを押すと正しくプレイヤー位置（バリ）に移動する。原因未特定。
   - 本日 2つの原因を潰した: (a) 初期センタリング2箇所が `player.distanceKm`（全体km）を窓内弧長 `cumKm`（0起点）と比較する二重スケールだった (b) マーカー・色分け・センタリングの3箇所に複製されていた `projectOntoPath` フォールバックが、部分パスに投影して**別大陸（マニラ）にスナップ**していた → `playerOnBuiltPath()` に集約し許容距離を検証
   - ただし発火しない症状自体は修正前から同じで、まだ残っている。**次にやるなら実機で `google.maps.Map.prototype.panTo` を差し替えて呼び出し座標とスタックを直接観測する**（推測で追うと時間を無駄にする）
2. ~~事前生成のカバー率~~ — **2026-07-31 に完了**。道路チャンクを持つ全151セグメントを生成（2.1MB、`public/route-geometry/`）。機械検証 `npx tsx scripts/_covcheck.mts` で `missing: []` を確認済み。残り38セグメントは全 leg が海路（島嶼間・大洋横断）で Directions 不要。**プレイヤーが世界一周のどこにいても経路検索APIを呼ばない**
   - ⚠️ この全量入りAPKは**まだ実機に未インストール**（ビルド成功後にUSBが切断された）。次回接続時に `npm run cap:sync` → gradle → `adb install -r` → force-stop → 起動、そのあとキャッシュを空にしてコールドスタートし呼び出しゼロを再確認すること
3. （旧項目）**X投稿の位置化け**の記述は上記「解決」に移動
   - 症状の確証: 2026-06-25 実機 CDP で share 文面が「🇵🇭 フィリピン Davao City」、マーカー/🏛行は中国広東で正しい（乖離を直接観測）
   - 原因（確定）: 実機の Directions キャッシュがほぼ空 → windowPath が直線退化 → 旧 `snapFromWindowPath` が「パスの弧長 cumKm」を km 軸に使うため位置が化ける。マーカーは stop 実座標アンカーなので無事
   - 修正: `markerPositionAtKm`（マーカーと同一の全ストップ弧長方式）を `snappedPositionAtKm` の最優先に — **コミット済み（`b7e7855`）・修正入り APK は 2026-06-25 に端末へインストール済み（install Success 確認済み）**
   - **未実施: 修正後の実機確認**（確認直前で中断）。2026-07-07 現在プレイヤーの実位置がフィリピンのため「PH と表示される」だけでは正誤判定できない — **地図マーカーの地点と share の現在地行が同一地点（同じ市/州）か**で確認すること
2. **陸路/海路の直線描画 — 区間ごとに状態が異なる**
   - ✅ **香港/マカオ越境（深圳→香港→マカオ→珠海）: 解決・実機確認済み**。Google は SAR 越境を全て ZERO_RESULTS（実機 DirectionsService で確認）→ 手動橋ポリライン（深圳湾大橋/港珠澳大橋/拱北）で実ルート描画（`581e3e3`+`b7e7855`）。2026-06-25 実機スクショで橋・道路を辿る描画を目視確認
   - 🟡 **高雄→マニラ→ボルネオ→ジャカルタの島伝い: コミット済み・実機未確認**。旧 890km 直線をバスコ/アパリ経由ルソン陸路に、PH→BN をサバ上陸（タワウ/コタキナバル）経由に、BN→ID をサラワク陸路に分割（`581e3e3`）。全陸路 leg が Google でルート可能なことは実機 DirectionsService で確認済み、stop 配線・道路追従は dev で確認済み。**ただしこの変更を含む APK は端末に未インストールの可能性が高い**（3回目ビルドは成功したが install の実行記録がセッションログに無い — 当時の「インストール完了」報告は誤りだった）。端末の PH 区間 stop リストにバスコ/アパリが出るかで新旧を判別できる
   - 🟡 **実機の Directions キャッシュがほぼ蓄積されない問題（一般陸路の直線化）: 根本原因特定・修正コミット済み（2026-07-07）・実機未確認**
     - 原因3つ（dev 実測で確証）: (1) WALKING 結果を**無簡略化**でキャッシュ — 東京発の1チャンクだけで **13.8万点/5.55M 字** = Android WebView の localStorage quota(~5MB) を単独で超過 (2) quota 超過時に `saveCache` の catch が**キャッシュ全削除** → 書込のたび全消しで「端末に1件だけ」の観測と完全一致（desktop Chrome は quota が大きく再現せず = dev/実機差の正体）(3) 一時的失敗（`OVER_QUERY_LIMIT` 等）も恒久失敗と同じく**7日負キャッシュ** → 起動時バーストで正常な陸路が1週間直線化
     - 修正（`src/services/directions.ts`）: 書込前に RDP 10m 簡略化 + 座標5桁丸め（同一チャンク 5.55M→**615k字 = 1/9**、東京窓全体 1.93M字）／quota 時は**最古エントリから退避して再試行**（全消し廃止）／負キャッシュは恒久失敗（ZERO_RESULTS 等）のみ、一時的失敗は次回再試行／旧ビルドの死キー `sanpo-snapped-path-v1`（端末で ~1.5M字、現行コード無参照）を初回ロードで削除
     - 検証済み: 簡略化・死キー削除・恒久負キャッシュ（韓国区間9件）は dev 実アプリで実測。退避ループは Node 同型テストで確認（最古のみ退避・全消しなし・quota 極小でも無限ループなし）
     - **未検証**: 実 quota での end-to-end 挙動（preview ブラウザが unlimited-storage のため再現不可・実機未接続）と `OVER_QUERY_LIMIT` の実発生時挙動（意図的に発生させる手段がない、コード読解レベル）→ **次回実機で、起動→歩行後に `sanpo-directions-cache-v2` のエントリ数が蓄積していくことを確認**。チャンク上限縮小案（~8 legs）はこの修正で不要になった見込みだが、実機観測後に判断
   - 🟡 **バリ→ディリ / ディリ→シンガポール: コミット済み（2026-07-07 `2a851f8`）・実機未確認**。ヌサトゥンガラ島伝い（マタラム〜アタンブア8都市、seaSegments 不要 — 島間フェリー・ID→TL 国境含め全 leg が Google でルート可能なことを dev DirectionsService で確認）+ ディリ→マカッサル→パレパレ→バタム→SG（海3区間は実航路の直線）。stop 配線は dev で確認済み。次回 APK に含めて実機確認
3. **韓国・北朝鮮内は Google が routing 拒否**（韓国の地図輸出規制・北朝鮮データ無し）→ 恒久的に直線。回避不能（既知の制約）
4. **X 直接投稿は 402**（Free tier が POST /2/tweets を課金必須化）。OAuth/token 部分は動作。intent URL 運用が現状の正
5. **アプリを task から swipe away すると歩数取得も通知も停止**（WebView 死亡）。WorkManager での常駐 polling は未実装（大改修）
6. **未使用コード/依存**: `GoogleFitButton.tsx`（意図的非表示）、`DiceResult.tsx`（import ゼロの死コード）、`RETRY_LAST_MISSED_BORDER`（未呼出）、package.json の leaflet / react-leaflet / @react-google-maps/api / @types/leaflet（import ゼロ）
7. **`segmentDistances.ts` が空**: 実道路距離 precompute は API キーの referrer 制限で実行不可のまま（サーバ用キーが必要）。全 land/mixed は great-circle×1.4 の概算
8. **第10〜14セッションの変更は 2026-07-07 に7コミットへ整理して main にコミット・push 済み**（sicbo / route / map / state / ui / steps / scripts。GitHub Pages デプロイ success）。**リポジトリ直下の `救護室*.pdf` ×2・`c418d23f-*.jpg`・`_devshot.png` は作者の個人ファイル/スクショでプロジェクト無関係 — 意図的に未コミットで残置。今後もコミットに含めないこと**

### 実機のゲーム状態
- **2026-07-30 実測（CDP）**: `distanceKm` ≈ 29,508（バリ島東部）。`visitedCapitals` に PH/BN/ID 追加、`borderRollsWon` に HK/MO/TW 追加で **11/196**。旧「フィリピンのまま」は解消し、東南アジア〜インドネシアを順調に前進中
- **2026-08-01 ユーザー申告 + データ照合**: 現在地は**km 45,146（ビャイ手前、ミャンマー）** — MM-PYAY の cityDistances と一致。マレー半島（マラッカ/セレンバン/クアラルンプール）を経て、ミャンマー入りしネピドー/ヤンゴン/ヒンターダを通過済み。端末には本日のルート順序修正 APK は**未反映**（§5 task 1）

---

## 5. 残タスクと次に着手すべきこと（優先順）

1. **本日(2026-08-01)の修正入りAPKのインストール（最優先）**: ルート順序修正17区間 + 事前生成ジオメトリ再生成分が未反映。`npm run cap:sync` → gradle → `adb install -r` → `am force-stop` → 起動 → キャッシュ空でコールドスタートし `liveCacheEntries: 0` と マラッカ→セレンバン→クアラルンプールの順序を再確認
2. ~~ShareToX 位置化け修正の実機確認~~ / ~~香港/マカオ/台湾の入国審査確認~~ / ~~島伝いルート~~ — **すべて解決・実機確認済み（§4「✅ 2026-07-30 に実機で解決を確認した項目」参照）**
3. **ミャンマー→バングラデシュ、インド北東部経由への変更は見送り**（2026-08-01検討）: シットウェー→ダッカのベンガル湾越え(直線)は、実測ではネピドー→カレー→インパール→アガルタラ→ダッカの陸路(全区間1.3〜1.85倍、現実的)の方が地理的に自然。ただし**現在地(km45,146、ビャイ手前)が既にこの区間の途中**(ネピドー/ヤンゴン/ヒンターダ通過済み)のため、「通過済みルートに手を出さない」原則により変更を見送った。プレイヤーがこの区間を過ぎて未来の再検討時に持ち出せるよう記録。ヤンゴンは `visitedInRealLife: true`(思い出ボーナス+6の対象)である点も判断材料
4. **重複参照都市による順序逆転の残り1件**: CN-MN(km8,486〜10,457、大同/フフホト/二連浩特/サインシャンドがMN-PHと重複)は**既に通過済みのため意図的に未修正**。他46都市中42都市は2026-08-01に修正済み(`0ac841d`)。プレイヤーが将来ラップして再訪する場合を除き対応不要
5. **WorkManager で完全 kill 時の background polling**（大改修・継続）
6. **X 偽装ラベル状況の追跡**（継続観察）
7. （任意）Directions チャンク縮小 / leaflet 系未使用依存の削除 / `DiceResult.tsx` 削除

### コードレビュー指摘（2026-07-07 実施、重要度順 — 修正は未着手）

セキュリティ（キー/個人情報/公開リポ）と設計（壊れやすさ/技術的負債）の全体レビュー結果。各項目は grep・コード読解・実測で確認済みの事実。

1. **[セキュリティ・高] Google Maps API キーの防御が referrer の localhost 許可で実質崩れている**: キー全文が public リポの CLAUDE.md（3箇所）・git 履歴・PWA バンドルに存在し、かつ referrer 制限に `https://localhost/*` / `http://localhost/*`（Capacitor APK 用）を追加済みのため、**誰でも手元の localhost ページから同キーで Maps/Directions を叩ける**。「referrer 制限があるので実害なし」という当初の受容判断は APK 対応の時点で弱体化している。対処案: キーを2本に分離（APK 用 = Android アプリ制限付きキー / Web 用 = referrer から localhost を除去）+ Cloud Console で予算アラートと quota 上限を設定。悪用時はローテーション（git 履歴からは消せないため、ローテーションが唯一の根治）
2. ~~**[設計・高] 進行データのバックアップ手段がない**~~ — **2026-07-31 実装済み**。☰メニューに「💾 バックアップ」を追加（`exportSaveText`/`importSaveText` in `utils/storage.ts`）。ワンタップでクリップボードへコピー、貼り付けで復元。**壊れた入力では既存セーブを一切書き換えない**（dev検証: 破壊→復元で29,508km完全復旧、不正入力3種を拒否しセーブ無傷）。⚠️ 実機での動作確認は未実施
3. **[設計・高] ルートデータとセーブデータの意味的結合**: `distanceKm` は「その時点の routeData の km 軸上の位置」でしかなく、ルート編集（都市追加等）で既存セーブの位置が黙って再解釈される（歴代ワープ事故の根。現在は「プレイヤー前方しか編集しない」運用でしのいでいる）。raw×1.4 と実道路 snap の二重スケールも残存（書かれるが読まれない snap override コードが罠として死蔵）。対処案: routeData に version を持たせ、セーブに routeVersion を記録して不一致時の扱いを明示する（大改修につき計画的に）
4. **[設計・高] 通過/ボーナス判定ロジックが GameContext 内に3重複製**: `ADD_STEPS` / `SYNC_FROM_GOOGLE_FIT` / `RECHECK_CROSSINGS` に首都+5/都市+3/IRL 追加のほぼ同一コードが3箇所（L156〜/L1141〜/L1296〜）。修正漏れが構造的に発生する（過去バグの温床）。GameContext 1,577行のモノリス化も同根。対処案: 通過検知+ボーナス付与を単一関数に抽出
5. ~~**[設計・中] waypoint 参照エラーの黙殺**~~ — **一部対応済み（2026-08-01）**。`scripts/_ordercheck.mts` を追加し、(a) 同一都市が複数セグメントで waypoint 参照される（km 後勝ち上書きで順序破壊）(b) seaSegments の添字が範囲外/短距離すぎる、の2種を機械検出できるようになった。ルート編集時は `npx tsx scripts/_ordercheck.mts` を実行すること。ただし typo による waypoint 未解決（cityDistances 丸ごと欠落）自体の検出は `_routestats.mts` の `cityDistancesResolved` を都市総数と突き合わせる形でまだ未実装
6. **[セキュリティ・中] 実生活の渡航歴・行動情報が public リポに恒久公開**: `realLifeVisited.ts`（実渡航都市の全リスト）、CLAUDE.md（訪問国×回数・故郷・ハワイ渡航等の行動記録）、HANDOVER.md（日々の位置/歩行状況）。ゲーム設計上の意図的公開だが、アカウント名と紐づく生活パターンの公開蓄積である点は認識しておくこと。対処案: 現状維持なら対応不要。避けるなら private 化（GitHub Pages は無料 private リポで使えないため有料化 or Cloudflare Pages 移行が必要）
7. **[設計・中] マーカー位置計算の重複実装**: MapView の `markerOnBuiltPath`/`projectOntoPath` と playerPath の同型コピー（第14の位置化け修正で意図的に複製）。将来片方だけ修正すると地図と share がまた乖離する。対処案: 共有モジュールへ統合
8. **[設計・中] テストが皆無**（src に *.test.* ゼロ）: ゾロ目判定バグや負け倍率のような純粋関数のバグはユニットテストで防げた類。対処案: `sicbo.ts`・`generateRoute` の km 計算・storage migration の3点だけでも vitest 導入
9. **[セキュリティ・低] Android 周りの小粒な点**: `allowBackup="true"`（端末バックアップ経由の state 吸出し — 自分用途では実害小）／X OAuth のカスタムスキーム `com.kentarosource.sanpo://` は他アプリが名乗れる（PKCE で緩和済み）／debug APK は WebView を誰でも inspect 可（sideload 運用なら許容）。健全な点も確認済み: worker/ の client_secret は wrangler secret 管理でコード非含有、`.env.local` は `*.local` で ignore、`android/local.properties` は未追跡（CLAUDE.md の「commit 済」記載は誤りで、実際は追跡されていない = 良い方向のドキュメント乖離）
10. **[設計・低] 死コード・未使用依存・巨大手編集ファイルの堆積**: `DiceResult.tsx`（import ゼロ）／Fit 系一式（GoogleFitButton・googleFit.ts・useGoogleFitConnection・worker/ — UI 無効のまま残置、「将来復活用」の判断記録あり）／`RETRY_LAST_MISSED_BORDER` handler（未呼出）／PlayerState の deprecated フィールド（currentSquareIndex/currentMultiplier/multiplierUntil/diceHistory）／package.json の leaflet・react-leaflet・@react-google-maps/api・@types/leaflet（import ゼロ）。cities.ts 11,378行・segmentMeta.ts 2,913行は手編集の単一巨大ファイルで座標の妥当性検証なし。対処案: 消せるものから順次削除（Fit 系を消すなら CLAUDE.md の該当記述も更新）。補足: `.claude/` が gitignore のため dev サーバ定義（launch.json）はクローンに含まれず、別PC では CLAUDE.md の記載から再作成が必要

### 絶対に破ってはいけない設計ルール（過去の重大事故から確定）
- **distanceKm を起動時に自動で動かすロジックを書かない**（forward/backward とも。過去 cleanup v1〜v7 が全て事故化）
- **km 判定は raw 統一**。snap override（`setStopKm` の値）を読む実装に戻さない
- **通過済みルート・通過済み目的地に手を出さない**（再クレジット/再審査は「恥ずかしい」事案）
- **信頼源は `dailyHistory[].km` + `todayKm` のみ**（visitedCapitals/borderRollsWon から距離を逆算しない）
- **実機バグは必ず実機（CDP）で確認してから結論**（dev で再現しないバグが多発。dev だけ見て「直った/問題ない」と言った回は全て誤診だった）
- 国境ハズレ時のチップ消費は仕様（揶揄）。親切設計に書き換えない
- ユーザーへは常に丁寧語、かつ端的に。既に伝えられたことを聞き直さない

### 事前生成ジオメトリの運用（2026-07-31 完成）

- **データ**: `public/route-geometry/<FROM>-<TO>.json`（151ファイル/2.1MB）。中身は「Directionsキャッシュキー → encoded polyline」。APK では同梱されるのでオフラインでも効く
- **なぜ壊れないか**: キーに全stop座標が入るため、ルートを変更するとキーが変わって自動的にミス→ライブ取得にフォールバックする。**古いデータで誤った地図を描く事故が構造的に起きない**
- **ルートを変更したら**: そのセグメントのファイルを削除して生成器を再実行する（消さなくても実害はないが、ライブ取得が走る）
- **生成手順**: dev サーバ起動 → ページで
  ```js
  eval(await (await fetch('/__route-geometry-script')).text());
  window.genRouteGeometry({ maxCalls: 200 });
  ```
  既存ファイルはスキップするので**中断・再開可能**。`OVER_QUERY_LIMIT` で安全停止（部分ファイルを書かない）
- **カバー率の確認**: `npx tsx scripts/_covcheck.mts` → `missing: []` なら完全
- **既知の不便**: 生成中に**ソースファイルを編集すると Vite の HMR でページがリロードし生成器が死ぬ**。`server.watch.ignored` に `public/route-geometry` を入れたが Windows では効いていない様子で、書き込み自体でもリロードが起きる（毎回15〜80セグメントで中断）。再実行すれば続きから走るので実害は小さい

### 実機検証（CDP over adb）チートシート
```powershell
$adb = "$env:LOCALAPPDATA/Android/Sdk/platform-tools/adb.exe"
& $adb shell monkey -p com.kentarosource.sanpo -c android.intent.category.LAUNCHER 1   # 起動
$pid_ = "$(& $adb shell pidof com.kentarosource.sanpo)".Trim()
& $adb forward tcp:9333 localabstract:webview_devtools_remote_$pid_
Invoke-RestMethod http://localhost:9333/json/list   # title「せかいさんぽ」の type=page の webSocketDebuggerUrl を取得
node scripts/_cdp.mjs "<wsUrl>" scripts/_cdpexpr.js  # _cdpexpr.js に評価したい式を書く（awaitPromise/returnByValue 対応）
```
- share 文面の読み方: `_cdpexpr.js` で `button.header-menu` click → 「𝕏 投稿」ボタン click → 4.5s 待って `textarea` の value を返す（第13/14 で使用済みのコードが git 履歴/このファイル群にある）
- **localStorage を書き換えたら sleep ~3s → `am force-stop` → 再起動**（reload だと旧 React state が再保存して上書きする）
- 端末はすぐロック/ドーズする: `svc power stayon true` + `input keyevent KEYCODE_WAKEUP`。secure lock はユーザーに解除依頼。screencap はロック中 0 byte
- ポート 9222 はローカル Edge が占有しがち → 9333 等を使う
- 補助スクリプト（`scripts/`、コミット済み）: `_cdp.mjs`（CDP eval）、`_cdpexpr.js`（使い捨て式置き場）、`_cdppinch.mjs`（ピンチズーム注入）、`_recenter.js`（📍ボタン click）、`_genmanual.mjs`+`_polys.json`（manualLegPaths.ts の生成元）、`_routestats.mts`（ルート実数値の実測）

### dev での位置シミュレーション
dev（port 5174）の localStorage `sanpo-game-state` の `player.distanceKm` を書き換えて reload すると任意地点の描画・停車地リストを確認できる（第14で 21,000km=ルソン、23,500km=ボルネオを検証済み）。**ただし dev は Directions キャッシュが効くため実機の直線化バグは再現しない** — 実機確認の代わりにはならない。

## ★ 2026-12-08: アフリカの首都順を組み替え → 実機に導入済み（未コミット）

**理由**: ユーザー指摘「セネガル・ガンビア・ギニアビサウを通りながら東へ行く方が合理的」。旧順はヌアクショット→マリ→…→東アフリカ→南部→中部→西アフリカ沿岸→サントメ→(大西洋・欧州上空)→モスクワで、西アフリカを最後に回っていた。
**新順（ユーザー承認済み、首都間・経由地レベルとも交差 0）**:
MR CV SN GM GW GN SL LR CI ML BF NE GH TG BJ NG TD CF CM GQ ST GA CG CD AO NA BW ZA LS SZ MZ ZW ZM MW MG MU SC KM TZ BI RW SS UG KE SO ET DJ ER SD RU
（西アフリカ沿岸を南下 → 内陸を東へ → ニジェールからベナン/トーゴ内陸を南下してアクラ → 沿岸を東へ → チャド・中央アフリカ → ギニア湾の島 → 中部・南部 → マダガスカル・インド洋 → 東アフリカを北上 → スーダン → モスクワ）

**変更内容**
- `capitals.ts`: MR より後の 48 首都を並べ替え。**ビサウの座標が約 45km 東（11.80,-15.18）にずれていたので実座標 11.8636,-15.5977 に修正。**
- `segmentMeta.ts`: アフリカの MR 以降 49 区間を作り直し（旧区間を逆向きに使ったもの 26、新規 21、同じ 2）。旧 ST→RU（大西洋・欧州上空の直行）を削除し、SD→RU（ナイル沿いにワディ・ハルファまで歩き、そこから中東・欧州上空）に置き換え。
- `cities.ts`: 経由地として 92 都市を追加（1,034→1,126）。
- 交差を消すための経由順の調整: ナミビアはスワコプムント/ウォルビスベイ寄り道を AO→NA 側へ移し、NA→BW はウィットフライ→ゴバビスの順に。ソマリアは KE→SO をキスマヨ・バラウェ経由、SO→ET をベレドウェイン→オガデン→ハラール→アワッシュ経由、ET→DJ を北回り（デブレ・ブルハン→コンボルチャ→ミレ→セメラ）に。
- **DJ→ER はジブチ→アッサブ→ティオ→マッサワを直線**（seaSegments [[0,1],[1,2],[2,3]]）。国境閉鎖・ダナキル沿岸に Google の道が無く、道路で引くとエチオピア経由の 1,500〜2,000km の大回りになるため。道路はマッサワ→アスマラのみ。
- 道路データ: dev で `genRouteGeometry` を回し、新しい 41 区間の `public/route-geometry/*.json` を生成（Directions 約 100 コール）。旧順の 39 ファイルは削除。`_covcheck` で全区間カバー、`_detourcheck` で新区間に 3 倍超の遠回りなし。

**確認したこと**
- ヌアクショットまでの km は不変（104,775.9km）。tsc 通過、`_ordercheck` でアフリカに重複・逆順なし（出る 4 件は通過済みの CN-MN/MN-PH の既存分）。
- 実機: 導入前の現在地 104,560km（ヌアクショット手前）を CDP で確認 → APK install → 再起動後も 104,560km のまま。停車地がヌアクショット→エスパルゴス→サル・レイ→プライアと出て、地図に海路でカーボベルデ→ダカール→ガンビア→ギニアビサウ方面の線が出ることをスクショで確認。
- **未確認**: カーボベルデより先の区間の実機描画（dev の道路データ生成結果のみ）。実機の APK には削除前の旧ファイル 39 個が同梱されたまま（未使用なので害はない。次のビルドで消える）。
- 総距離は 338,900km、squares 16,952（ルート上で km が決まる都市 1,010）。
