# Store listing

Text and answers for the Chrome Web Store and Microsoft Edge Add-ons
submissions. Upload `release/plainshot-<version>.zip` (from `npm run zip`) and
the images in `store/images/` (from `npm run store-images`).

- Name: from the package (`Plainshot — Full Page Screenshot`)
- Category: Productivity (Chrome: Workflow & Planning / Tools; Edge: Productivity)
- Language: English (also ships a Japanese UI)
- Homepage / support URL: https://github.com/moriyama-dev/plainshot
- Chrome Web Store page: https://chromewebstore.google.com/detail/idjcmfoaljpgdbcjmnempbddhlokilhf
- Privacy policy URL: https://github.com/moriyama-dev/plainshot/blob/main/PRIVACY.md

## Short description (≤ 132 characters)

Comes from `extDescription` in `public/_locales/*/messages.json`.

English (123 characters):

> Capture a full web page as one image in one click, or follow its links and save a whole site as a ZIP. Nothing is uploaded.

Japanese (73 characters):

> ウェブページ全体をワンクリックで1枚の画像に。リンク先もたどって、サイト全体を ZIP 1つにまとめて保存できます。アップロードは一切ありません。

## Detailed description — English

```text
Plainshot saves the whole web page — not just what fits on your screen — as one PNG image, with a single click. It can also follow the links on a page and save a whole site as one ZIP file.

One page
• One click, or Alt+Shift+P
• Seamless: the page is rendered in a single pass, so there are no stitching lines and sticky headers appear once
• Handles very long pages by scrolling and stitching automatically
• Loads lazy images before capturing, so pictures further down the page are not blank
• Saves straight to Downloads/plainshot/, named after the site and the time

A whole site
• Right-click the toolbar button and choose "Capture this site…"
• Follows links from the page you start on, to the depth and page limit you set
• You decide which links count: the same site, its subdomains, or any site; optionally only pages under the start page's folder
• Every page is saved as one full image and as screen-sized pieces that stay readable, together with its text and links
• Everything goes into one ZIP file with a README that lists every page, shows how the pages link to each other, and says what was left out and why
• The ZIP file explains itself, so you can hand it to an AI assistant and ask about the site's structure and design
• Careful by default: links that sign out or delete something are never opened, files are not downloaded, robots.txt is respected, and pages are opened one at a time

Private by design
• No account, no upload, no cloud
• No analytics and no tracking; Plainshot sends nothing to anyone
• A one-page capture only touches the tab you click it on. A site capture opens the pages in a tab of its own, in your browser, and closes it when it is done
• Everything stays in your downloads folder

While capturing, the browser shows a "started debugging this browser" notice. That is the browser telling you Plainshot is using its built-in renderer to draw the full page. It closes as soon as the capture is saved; cancelling it stops a site capture and keeps the pages saved so far.

Open source (MIT): https://github.com/moriyama-dev/plainshot
Report a problem or request a feature: https://github.com/moriyama-dev/plainshot/issues
You can also right-click the toolbar button for "Report a problem" and "Request a feature".
```

## Detailed description — Japanese

```text
Plainshot は、ウェブページ全体（画面に見えていない下の部分まで）を、ワンクリックで1枚の PNG 画像として保存します。ページにあるリンクをたどって、サイト全体を ZIP ファイル1つにまとめることもできます。

1ページを保存
• ワンクリック、または Alt+Shift+P
• 継ぎ目なし：ページを1回で描画するので、つなぎ目の線が出ず、固定ヘッダーも1回だけ写ります
• とても長いページは、自動でスクロールしながら撮ってつなぎます
• 撮る前に、遅れて読み込まれる画像を読み込むので、下の方の画像が空白になりません
• ダウンロード/plainshot/ に、サイト名と日時の名前で直接保存します

サイトをまとめて保存
• ツールバーのボタンを右クリックして「サイトをまとめてキャプチャ…」を選びます
• 最初のページからリンクをたどり、決めた深さとページ数まで保存します
• たどるリンクは選べます：同じサイトだけ、サブドメインまで、すべてのサイト。最初のページと同じフォルダーより下だけ、にもできます
• 各ページを、全体の画像1枚と、読みやすい1画面ずつの画像で保存し、文章とリンクも一緒に書き出します
• 全部を ZIP ファイル1つにまとめます。中の README に、全ページの一覧、ページどうしのつながり、保存しなかったものとその理由が入ります
• ZIP ファイルだけで中身が分かるので、そのまま AI アシスタントに渡して、サイトの構成やデザインについて聞けます
• 最初から慎重です：ログアウトや削除につながるリンクは開かず、ファイルはダウンロードせず、robots.txt に従い、ページは1つずつ開きます

プライバシー
• アカウント不要、アップロードなし、クラウドなし
• 分析も追跡もありません。Plainshot は、どこにも何も送りません
• 1ページの保存で触るのは、クリックしたタブだけです。サイトをまとめて保存するときは、このブラウザーの専用のタブでページを開き、終わったら閉じます
• 保存したものは、すべてダウンロードフォルダーに残ります

キャプチャ中、ブラウザに「デバッグを開始しました」という通知が出ます。ページ全体を描画するためにブラウザ内蔵の仕組みを使っていることを、ブラウザが知らせているものです。保存が終わると消えます。サイトをまとめて保存している途中でこの通知をキャンセルすると、そこで止まり、そこまでのページが保存されます。

オープンソース（MIT）：https://github.com/moriyama-dev/plainshot
問題の報告・要望：https://github.com/moriyama-dev/plainshot/issues
ツールバーのボタンを右クリックしても「問題を報告」「要望を伝える」を開けます。
```

## Single purpose (Chrome)

> Plainshot captures web pages in full, top to bottom, and saves them as image files: the current page with one click, or a page and the pages it links to as one ZIP file.

## Permission justifications

| Permission     | Justification                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `activeTab`    | Gives temporary access to the one tab the user clicked the button (or pressed the shortcut) on. Used instead of host permissions so the extension never has standing access to any site. For a site capture it supplies the address of that tab as the start page.                                                                                                                                                                                                                                                                                           |
| `scripting`    | Injects small functions into that tab only when the user starts a capture, to measure the page height, scroll through it so lazily loaded images appear, and restore the scroll position afterwards.                                                                                                                                                                                                                                                                                                                                                         |
| `debugger`     | Calls the DevTools protocol command `Page.captureScreenshot` with `captureBeyondViewport`, which renders the entire page in one pass with no seams. For a site capture, the user starts it from a settings page; the extension then opens one tab of its own and uses the protocol on that tab only, to load each page (`Page.navigate`), read its title, headings, visible text and links (`Runtime.evaluate`) and take its images. The debugger is attached only for the duration of a capture and detached immediately afterwards, and the tab is closed. |
| `downloads`    | Saves the finished image or ZIP file to the user's Downloads folder.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `contextMenus` | Adds "Capture this site…", "Report a problem", "Request a feature" and "GitHub" to the toolbar button's right-click menu.                                                                                                                                                                                                                                                                                                                                                                                                                                    |

- Host permissions: none.
- Remote code: **No**, I am not using remote code. All JavaScript is in the package.

## Data usage (Chrome privacy practices tab)

The Chrome Web Store counts data as handled even if it never leaves the user's
computer, and its
[FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)
names taking screenshots as an example. So do not leave everything blank.

- Tick **Website content** (the images; for a site capture also the text and
  links of each page) and **Web history** (the site's name and the time in the
  file name; for a site capture also the addresses of the pages, written into
  the ZIP file). Leave the rest blank.
- Certify all three: not sold to third parties; not used for unrelated
  purposes; not used for creditworthiness or lending.

These answers, `PRIVACY.md` and what the extension does have to agree. Change
them together.

## Edge Add-ons

- Same zip, description, privacy policy URL and images.
- Privacy page: tick the same data types and the same three statements as for
  Chrome, and give the privacy policy URL. If it asks whether the extension
  accesses, collects or transmits personal information, answer **Yes**: nothing
  is transmitted, but a captured page can show personal information.
- Notes for certification:

```text
No account or test credentials are needed.

One page: open any web page, click the Plainshot toolbar button (or press Alt+Shift+P), and a PNG of the full page is saved to Downloads/plainshot/.

A whole site: right-click the toolbar button, choose "Capture this site…", and click "Start capture" on the page that opens. The extension opens one background tab, loads the start page and the pages it links to (30 pages at most with the default settings), and saves one ZIP file to Downloads/plainshot/.

The "debugger" permission is used for Page.captureScreenshot with captureBeyondViewport, and during a site capture to load pages and read their text and links in the one tab the extension opened. It is detached when the capture ends. Nothing is sent anywhere. Source code: https://github.com/moriyama-dev/plainshot
```

## Before each submission

1. Bump `version` in `package.json` (the build copies it into the manifest).
2. Run the macOS test workflow on GitHub and wait for it to pass.
3. `npm run build && npm run zip`, then upload the zip.
4. When the store shows the new version, update the version table under
   "Install" in `README.md` and `README.ja.md`.
