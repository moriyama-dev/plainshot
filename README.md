# Plainshot

English | [日本語](README.ja.md)

Capture an entire web page as a single image in one click — or follow its links
and save a whole site as one ZIP file.

Found a problem, or want something added?
[Open an issue](https://github.com/moriyama-dev/plainshot/issues).

Plainshot takes the whole page — not just what fits on screen — and saves it
straight to your downloads folder. It can also start from a page, follow the
links on it, and put every page it finds into one ZIP file as images and text,
together with an index that shows how the pages connect. The ZIP file is laid
out so that you can hand it to an AI assistant and ask about the site's
structure and design.

Nothing is uploaded and nothing is tracked. Everything Plainshot makes stays on
your computer.

Works in Microsoft Edge and Google Chrome (version 116 or newer) on Windows,
macOS and Linux.

## Install

There are two ways to install Plainshot. Both work on Windows, macOS and Ubuntu.

|                                               | Chrome Web Store | GitHub            |
| --------------------------------------------- | ---------------- | ----------------- |
| Version                                       | 0.1.0            | the latest, 0.2.0 |
| Capture one page                              | Yes              | Yes               |
| [Capture a whole site](#capture-a-whole-site) | Not yet          | Yes               |
| Updates                                       | by itself        | run one command   |

### From the Chrome Web Store (easiest, updates by itself)

Open [Plainshot in the Chrome Web Store](https://chromewebstore.google.com/detail/idjcmfoaljpgdbcjmnempbddhlokilhf)
and click **Add to Chrome**.

Microsoft Edge can install it from the same page: click **Get**, choose
**Allow** if Edge asks about extensions from other stores, then **Add
extension**. Plainshot is not in Edge Add-ons yet.

### From GitHub (the latest version)

1. Download `plainshot.zip` from the
   [latest release](https://github.com/moriyama-dev/plainshot/releases/latest).
2. Unzip it into a folder that you will keep, for example `plainshot` in your
   home folder.
   - **Windows:** right-click the file → **Extract All...**
   - **macOS:** double-click the file in Finder.
   - **Ubuntu:** right-click the file in Files → **Extract**.
3. Open `edge://extensions` (Edge) or `chrome://extensions` (Chrome).
4. Turn on **Developer mode**, click **Load unpacked** and choose the folder.
5. Pin the Plainshot button to the toolbar from the extensions (puzzle piece)
   menu.

Leave the folder where it is: the browser loads Plainshot from it every time it
starts.

### Install or update with one command

These commands download the latest release into the `plainshot` folder in your
home folder. Run the same command again to update, then click **Reload** on
the Plainshot card in `edge://extensions` or `chrome://extensions`. The folder
stays the same, so your keyboard shortcut is kept.

macOS and Ubuntu (Terminal):

```sh
curl -fsSL -o /tmp/plainshot.zip https://github.com/moriyama-dev/plainshot/releases/latest/download/plainshot.zip && rm -rf ~/plainshot && mkdir ~/plainshot && unzip -q /tmp/plainshot.zip -d ~/plainshot
```

On Ubuntu, install `unzip` first if the command is missing:
`sudo apt install unzip`.

Windows (PowerShell):

```powershell
Invoke-WebRequest https://github.com/moriyama-dev/plainshot/releases/latest/download/plainshot.zip -OutFile "$env:TEMP\plainshot.zip"; Remove-Item "$HOME\plainshot" -Recurse -Force -ErrorAction SilentlyContinue; Expand-Archive "$env:TEMP\plainshot.zip" "$HOME\plainshot"
```

The first time, load the folder with **Load unpacked** as in step 4 above.

To hear about new versions, click **Watch → Custom → Releases** on this
repository. Each release also has the file under a versioned name,
`plainshot-<version>.zip`.

## Capture one page

Click the toolbar button, or press <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>.
The image is written to `Downloads/plainshot/` as a PNG named after the site
and the time, for example `example.com-20261106-142530.png`.

The badge on the button shows progress: `...` while capturing, `OK` when the
file is saved, and `!` if the page cannot be captured. Browser pages such as
`chrome://` and `edge://` and the extension stores do not allow capture.

To change the shortcut, open `edge://extensions/shortcuts` or
`chrome://extensions/shortcuts`.

## Capture a whole site

1. Open the page you want to start from.
2. Right-click the Plainshot toolbar button and choose **Capture this site…**
3. A settings page opens with the address already filled in. Choose how far to
   go and click **Start capture**.
4. Plainshot opens the pages one after another in a tab of its own, in the
   background, so you can keep using the browser. When it is done, one ZIP file
   is saved to `Downloads/plainshot/`, named after the site and the time, for
   example `example.com-20261225-142530.zip`.

**Stop and save what is done** ends the capture early and still gives you the
ZIP file with the pages captured so far. You can give **Capture this site** a
keyboard shortcut of its own in `edge://extensions/shortcuts` or
`chrome://extensions/shortcuts`.

### Settings

| Setting                                              | Default        | What it does                                                                                                  |
| ---------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------- |
| Depth                                                | 1              | 0 saves the start page only. 1 adds the pages it links to, 2 adds the pages those link to (up to 10).         |
| Page limit                                           | 30             | The capture stops once this many pages are saved (1 to 500).                                                  |
| Which links to follow                                | This site only | The same host as the start page (`www.` counts as the same site), the site and its subdomains, or any site.   |
| Only pages under the start page's folder             | Off            | Starting from `/docs/intro.html`, only pages under `/docs/` are followed.                                     |
| Leave out pages that the site's robots.txt disallows | On             | The page you start from is always captured.                                                                   |
| Page width                                           | 1280 px        | Also 1440 and 1920 px, 768 px (tablet) and 390 px (phone).                                                    |
| Wait after each page loads                           | 0.5 seconds    | Raise it when pages are captured before they finish drawing.                                                  |
| Images to save                                       | Both           | The whole page as one PNG, and the page cut into screen-sized JPEG pieces.                                    |
| Never open links that contain                        | A safety list  | A link whose address contains one of these words is never opened: `logout`, `delete`, `unsubscribe` and more. |

Pages are captured nearest first: every page one click from the start page
before any page two clicks away. A page limit therefore cuts off the deepest
pages, not a random part of the site.

### What is in the ZIP file

```text
example.com-20261225-142530/
├── README.md         start here: every page, how they link, what was left out and why
├── site.json         the same information for programs
└── pages/
    ├── 001-home/
    │   ├── page.md   the page's title, outline, visible text and links
    │   ├── full.png  the whole page as one image
    │   └── screens/  the same page cut into screen-sized pieces
    │       ├── 01.jpg
    │       └── 02.jpg
    └── 002-about/
        └── …
```

The archive explains itself, so that someone who has never seen the site can
find their way around it:

- `README.md` lists every page with its title and address, shows which page
  links to which, and names every address that was found but not captured,
  with the reason.
- Each `page.md` holds the page's text, so the site can be read and searched
  without opening an image. It also says which image piece shows which heading.
- `screens/` exists because a full-page image can be many thousands of pixels
  tall. Most viewers and tools shrink such an image until the text is
  unreadable; a piece of about one screen stays sharp. Each piece repeats the
  last 64 px of the one before, so nothing is cut in two.

### Give the ZIP file to an AI assistant

Because the archive explains itself, an AI assistant can take in a whole site
from it: how the pages connect, what each page says and what it looks like.

- **An assistant that works with files on your computer:** unzip the file and
  point the assistant at the folder. Ask it to start with `README.md`.
- **A chat where you upload files:** upload the ZIP file if the assistant
  accepts ZIP files. If it does not, upload `README.md` together with the
  `page.md` files and the images of the pages you want to talk about.
- **Have it look at `screens/`, not `full.png`.** Like most tools, an assistant
  shrinks a very tall image until the text is unreadable. `page.md` says which
  piece shows which heading.
- **If the ZIP file is too large to upload,** capture again with a lower page
  limit, or untick the whole-page PNG under **Images to save** and keep only
  the pieces.

Pages you were signed in to were captured signed in. Look through the ZIP file
before you give it to an online service, the same as before you give it to a
person.

### What a site capture does, and what it does not do

- **Pages open in your browser as you.** A site you are signed in to is
  captured signed in. Look through the ZIP file before you share it.
- **It opens addresses and scrolls, nothing else.** It never clicks a button,
  types into a field or submits a form. A link is opened the same way a click
  would open it, though, so links that sign you out or delete something must
  not be followed. That is what the **Never open links that contain** list is
  for. On pages where links change things, such as an admin screen, check that
  list before you start.
- **What you typed is not written down.** `page.md` records a form field by its
  label, never by its content. The images show the page as it was drawn.
- **Files are not downloaded.** Links to PDFs, archives, media and other files,
  and links marked as downloads, are listed in the ZIP file but never opened.
- **It is polite.** One page at a time, and `robots.txt` is respected unless you
  turn that off. Capture only sites that you are allowed to copy.
- **The browser shows a "started debugging this browser" notice the whole
  time.** Cancelling the notice stops the capture; the pages captured so far
  are still saved.

Limits: a page taller than 32,000 px is cut there in the images (its text is
still complete), the text of one page is cut at 60,000 characters, and a
capture ends when the ZIP file reaches about 1.5 GB. Content that only appears
after a click is not captured. A capture keeps going while the browser window
is minimized, but it is slower.

## How it works

Plainshot captures in one pass through the browser's own rendering pipeline, so
there are no stitching seams and fixed headers appear exactly once. While it
does this, the browser shows a short "started debugging this browser" notice;
that is the browser being transparent about the single-pass capture, and it
goes away as soon as the image is taken.

On pages taller than 16,384 pixels, or when DevTools is open on the tab, it
falls back to scrolling and stitching automatically. In that mode elements
fixed to the screen can appear more than once.

Before capturing, it walks the page once so that lazily loaded images have a
chance to appear in the result.

A site capture drives one tab of its own through the same browser interface.
For each page it loads the address, waits for the network to go quiet, scrolls
through the page once, reads the title, headings, visible text and links, and
takes the images at the width you chose. The tab is closed when the capture
ends.

## Feedback

Right-click the toolbar button:

- **Report a problem** opens a new GitHub issue with the Plainshot version,
  browser, OS and language already filled in. The address of the page you were
  on is never included. Nothing is sent until you submit the form yourself.
- **Request a feature** opens the same form with headings for what you would
  like and what it would make easier.
- **GitHub** opens this repository.

The same three links are at the bottom of the site capture page.

## Privacy

Plainshot sends nothing to its author or to anyone else: no analytics, no
server, no account. To make a screenshot it has to read the page you capture;
the result goes only into the image or ZIP file on your computer. A site
capture loads the pages you asked for in your own browser, the same way opening
them yourself would. See [PRIVACY.md](PRIVACY.md).

## Permissions

| Permission     | Why it is needed                                                                                    |
| -------------- | --------------------------------------------------------------------------------------------------- |
| `activeTab`    | Read the tab you invoked Plainshot on, and nothing else                                             |
| `scripting`    | Measure and scroll the page while capturing                                                         |
| `debugger`     | Render the full page in a single pass; for a site capture, load and capture pages in its own tab    |
| `downloads`    | Save the finished image or ZIP file                                                                 |
| `contextMenus` | Add "Capture this site…", "Report a problem", "Request a feature" and "GitHub" to the button's menu |

There are no host permissions. Plainshot acts only when you start a capture: on
the tab you clicked, or, for a site capture, on a tab that it opens for that
purpose and closes afterwards.

## Building from source

Requires Node.js 22.18 or newer.

```bash
npm ci
npm run build
```

The unpacked extension is written to `dist/`. To load it, open `edge://extensions`
(or `chrome://extensions`), turn on developer mode, and choose **Load unpacked**.

```bash
npm run typecheck   # TypeScript, strict mode
npm run lint        # ESLint
npm test            # unit tests
npm run zip         # release/plainshot-<version>.zip, ready for the stores
```

### End-to-end test

`npm run e2e` loads `dist/` into a real Chrome and does two things. It clicks
the toolbar button on a local test page and checks that a full-height PNG is
saved, once through the single-pass path and once through the scrolling
fallback. Then it captures a small local site twice and opens the ZIP files:
the right pages are in them, every address that was left out has the expected
reason, pages that must not be opened were never requested, and the images
show the right pixels. It needs
[Chrome for Testing](https://googlechromelabs.github.io/chrome-for-testing/):

```bash
npx @puppeteer/browsers install chrome@stable --path .cache/browsers
CHROME_PATH=/path/printed/above npm run e2e
```

On Ubuntu 23.10 and newer, AppArmor blocks Chrome's sandbox; set
`E2E_NO_SANDBOX=1` to run the test there. The test only opens pages served
from `127.0.0.1`.

Two more switches help when looking into a failure: `E2E_HEADFUL=1` runs Chrome
with a window (on a machine without a display, under `xvfb-run -a`), and
`E2E_KEEP=<folder>` keeps a copy of the ZIP files.

The same test runs on macOS in GitHub Actions
([macos-test.yml](.github/workflows/macos-test.yml)) before each release.

### Testing in the real Edge and Chrome

Chrome for Testing is not quite the browser people have installed.
`test/browsers/browsers.sh` runs the same end-to-end test in the real Microsoft
Edge and Google Chrome for Linux, each with a window on a virtual display,
inside a Docker container. Nothing opens on your own desktop.

```bash
npm run build
test/browsers/browsers.sh build                    # once: builds the image (about 3 GB)
test/browsers/browsers.sh test                     # Edge, then Chrome
test/browsers/browsers.sh test edge --minimized    # with the browser window minimized
test/browsers/browsers.sh test chrome --out /tmp/plainshot-run
test/browsers/browsers.sh clean                    # removes the image again
```

`--out` keeps the ZIP files and a picture of the screen every two seconds, to
see what a person at the desk would have seen. The container has no network
access and gets the project read-only. It needs Docker on an x86-64 machine.

## License

MIT
