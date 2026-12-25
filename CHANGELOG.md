# Changelog

## 0.2.0 — 2026-12-25

- Capture a whole site: start from a page, follow its links to a depth you
  choose, and save every page as images and text in one ZIP file. Open it with
  "Capture this site…" in the toolbar button's right-click menu.
- Choose which links are followed: the same host, its subdomains or any site,
  optionally only under the start page's folder, with a page limit.
  `robots.txt` is respected unless you turn that off.
- Links that sign out or delete something, links to files and download links
  are never opened.
- The ZIP file starts with a `README.md` that lists every page, shows how the
  pages link to each other and names what was left out and why. Each page has
  a `page.md` with its text, the whole page as one image, and the same page in
  screen-sized pieces that stay readable where one very tall image does not.
  The ZIP file explains itself, so it can be handed to an AI assistant as it
  is.
- "Request a feature" in the toolbar button's right-click menu.

## 0.1.0 — 2026-11-06

- Capture the full page in one pass, with an automatic scroll-and-stitch
  fallback for pages taller than 16,384 px or tabs with DevTools open.
- Load lazy images before capturing.
- Save to `Downloads/plainshot/` with <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>P</kbd>
  or the toolbar button.
- "Report a problem" and "GitHub" in the toolbar button's right-click menu.
- English and Japanese interface.
